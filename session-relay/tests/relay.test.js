import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { Config, apply } from '../src/index.js'
import { mountRelay } from '../src/host.js'
import { createStore } from '../src/store.js'
import { countReplies, createContext, summarize } from '../src/summary.js'

const sample = {
  goal: '完成部署', completed: ['提交补丁'], decisions: ['保留回滚入口'],
  open_tasks: ['验收'], next_steps: ['运行测试'], files_touched: ['README.md'],
  constraints: ['先验收'], hard_state: { balance: 10, expires_at: '12:00', commit: 'a1b2c3' }, notes: '',
}

const event = (type, seq, data = {}) => ({ type, seq, data })
const reply = seq => event('assistant/message', seq, {
  message: { content: [{ type: 'text', text: '已提交 a1b2c3' }] },
})

async function fixture(t) {
  const root = await mkdtemp(join(process.cwd(), '.relay-test-'))
  const workspace = join(root, 'workspace')
  const data = join(root, 'data')
  await mkdir(workspace)
  t.after(() => rm(root, { recursive: true, force: true }))
  return { workspace, data }
}

async function current(data) {
  const [key] = await readdir(data)
  return JSON.parse(await readFile(join(data, key, 'latest.context.json'), 'utf8'))
}

test('declares the settings defaults and disables listener registration when switched off', () => {
  assert.deepEqual(Config({}), { enabled: true, threshold: 90, autoInject: true, retention: 5 })
  assert.throws(() => Config({ threshold: 0 }))
  assert.throws(() => Config({ retention: 1.5 }))
  apply({ inject: () => assert.fail('Disabled plugin registered listeners') }, { enabled: false })
})

test('counts successful model replies, including tool continuations, after the inherited prefix', () => {
  const events = [
    reply(0), event('turn/start', 1), reply(2), event('tool/result', 3), reply(4),
    event('assistant/attempt', 5), event('assistant/message', 6, { interrupted: true }), event('turn/end', 7),
  ]
  assert.equal(countReplies(events), 3)
  assert.equal(countReplies(events, 1), 2)
})

test('context has exactly the required fields and preserves verified hard-state values', () => {
  const meta = { generation: 2, sessionId: 's1', workspace: '/repo', turnCount: 90, createdAt: '2026-12-04T00:00:00Z' }
  const context = createContext(meta, { ...sample, generation: 9000, extra: true })
  assert.deepEqual(Object.keys(context), [
    'version', 'generation', 'session_id', 'workspace', 'created_at', 'turn_count', 'goal', 'completed',
    'decisions', 'open_tasks', 'next_steps', 'files_touched', 'constraints', 'hard_state', 'notes',
  ])
  assert.deepEqual(context.hard_state, sample.hard_state)
  assert.equal(context.generation, 2)
  assert.throws(() => createContext(meta, { ...sample, hard_state: ['invalid'] }))
  assert.throws(() => createContext(meta, { ...sample, completed: [5] }))
})

test('rotates five generations, isolates workspaces and remembers pruned source sessions', async t => {
  const { workspace, data } = await fixture(t)
  const store = createStore(data, 5)
  for (let id = 1; id <= 7; id++) await store.commit(workspace, `s${id}`, 90, sample)
  const [key] = await readdir(data)
  const files = await readdir(join(data, key))
  assert.deepEqual(files.filter(file => /^generation-.*\.context\.json$/.test(file)),
    [3, 4, 5, 6, 7].map(gen => `generation-${gen}.context.json`))
  assert.equal(files.filter(file => /^generation-.*\.summary\.md$/.test(file)).length, 5)
  const latest = await current(data)
  assert.equal(latest.generation, 7)
  assert.match(await readFile(join(data, key, 'latest.summary.md'), 'utf8'), /第 7 代/)
  const restarted = createStore(data, 5)
  assert.equal(await restarted.hasSource(workspace, 's1'), true)
  await restarted.commit(workspace, 's1', 100, sample)
  assert.equal((await current(data)).generation, 7)
  assert.equal(await restarted.hasSource(workspace + '-other', 's1'), false)
})

test('reconciles a delivered claim after an uncertain flush without duplicating the injection', async t => {
  const { workspace, data } = await fixture(t)
  const store = createStore(data, 5)
  await store.commit(workspace, 'old', 90, sample)
  let recorded
  await assert.rejects(store.consume(workspace, 'new', {
    hasReceipt: async () => false,
    async deliver(receipt, md, json) {
      recorded = receipt
      assert.match(md, /开场说明/)
      assert.equal(JSON.parse(json).session_id, 'old')
      throw new Error('checkpoint acknowledgement lost')
    },
  }))
  const restarted = createStore(data, 5)
  await restarted.consume(workspace, 'later', {
    hasReceipt: async receipt => receipt.messageId === recorded.messageId,
    deliver: async () => assert.fail('Already delivered'),
  })
  assert.equal((await current(data)).session_id, 'old')
})

function mockHost() {
  const listeners = new Map()
  const agents = new Map()
  const logs = new Map()
  const delivered = []
  const requests = []
  const warnings = []
  const llm = {
    async prepareCall(config) {
      return {
        config, context: { contextWindow: 32768 },
        async *stream(options) {
          requests.push(options)
          yield { type: 'block-end', index: 0, block: { type: 'text', text: JSON.stringify(sample) } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  const ctx = {
    on: (name, fn) => listeners.set(name, fn),
    effect: () => {},
    logger: { warn: message => warnings.push(message) },
    agents: { get: id => agents.get(id) },
    sessions: {
      get: id => agents.get(id)?.session,
      flush: async () => true,
    },
    sessionPersistence: {
      stat: async id => logs.has(id),
      async open(id, access) {
        assert.equal(access, 'read')
        return {
          read: async (start, length) => ({ events: logs.get(id).slice(start, length) }),
          close: async () => {},
        }
      },
    },
  }

  function agent(id, cwd, { initial = [], isSeeded = false } = {}) {
    const session = { id, header: { cwd, isSeeded }, inheritedEventCount: 0 }
    const log = [...initial]
    logs.set(id, log)
    const entry = {
      session, ctx: { llm },
      model: { current: () => ({ provider: 'xingchi', model: 'ds' }) },
      inject(message) {
        delivered.push({ id, message })
        log.push(event('agent/inbox/spliced', log.length, { inserted: [message] }))
      },
    }
    agents.set(id, entry)
    return {
      reply() {
        const next = reply(log.length)
        log.push(next)
        listeners.get('session/event')?.(session, next)
      },
      open: source => listeners.get('agent/created')?.({ agent: entry, source }),
    }
  }
  return { ctx, agent, delivered, requests, warnings }
}

async function waitFor(check) {
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    const result = await check().catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (result) return result
    await sleep(10)
  }
  assert.fail('Timed out waiting for relay operation')
}

test('threshold runs once across bursts and reload, then injects once into the first eligible session', async t => {
  const { workspace, data } = await fixture(t)
  const host = mockHost()
  const settings = { threshold: 2, retention: 5, autoInject: true }
  mountRelay(host.ctx, settings, data)
  const source = host.agent('source', workspace)
  source.reply()
  source.reply()
  source.reply()
  await waitFor(() => current(data))
  assert.equal((await current(data)).turn_count, 2)
  assert.equal(host.requests.length, 1)
  assert.equal(host.requests[0].provider, 'xingchi')
  assert.equal('sessionId' in host.requests[0], false)

  const restarted = mockHost()
  mountRelay(restarted.ctx, settings, data)
  const recovered = restarted.agent('source', workspace, { initial: [reply(0), reply(1), reply(2)] })
  recovered.reply()
  await recovered.open('resume')
  await restarted.agent('fork', workspace, { isSeeded: true }).open('startup')
  await restarted.agent('other', workspace + '-other').open('startup')
  const first = restarted.agent('first', workspace)
  const second = restarted.agent('second', workspace)
  await Promise.all([first.open('startup'), second.open('startup')])
  assert.equal(restarted.delivered.length, 1)
  assert.match(restarted.delivered[0].message.content[0].text, /"session_id": "source"/)
  assert.equal(restarted.requests.length, 0)
  assert.deepEqual(restarted.warnings, [])
})

test('an existing session above the threshold triggers on its next reply', async t => {
  const { workspace, data } = await fixture(t)
  const host = mockHost()
  mountRelay(host.ctx, { threshold: 2, retention: 5, autoInject: false }, data)
  const source = host.agent('old', workspace, { initial: [reply(0), reply(1), reply(2)] })
  assert.equal(host.requests.length, 0)
  source.reply()
  await waitFor(() => current(data))
  assert.equal((await current(data)).turn_count, 4)
  await host.agent('fresh', workspace).open('startup')
  assert.deepEqual(host.delivered, [])
})

test('rejects truncated model output', async () => {
  const llm = {
    async prepareCall(config) {
      return { config, async *stream() { yield { type: 'finish', reason: { kind: 'max-tokens' } } } }
    },
  }
  await assert.rejects(summarize(llm, { provider: 'p', model: 'm' }, [], new AbortController().signal),
    /did not finish successfully/)
})
