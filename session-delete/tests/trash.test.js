import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../src/index.js'
import { hostServices } from '../src/host-services.js'
import { createTrash } from '../src/trash.js'

const id = 'session-11111111-2222-3333-4444-555555555555'
const peerId = 'session-11111111-2222-3333-4444-555555555556'
const absent = file => assert.rejects(fs.lstat(file), { code: 'ENOENT' })

async function fixture(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'session-trash-test-'))
  t.after(() => fs.rm(temp, { recursive: true, force: true }))
  const home = await fs.realpath(temp)
  const original = path.join(home, 'sessions', 'project', id)
  const metadata = path.join(home, 'session-trash', id, 'metadata.json')
  const payload = path.join(home, 'session-trash', id, 'session')
  const ledger = path.join(home, 'fixture-workspace.json')
  const log = 'fixture event\n'
  await fs.mkdir(original, { recursive: true })
  await fs.writeFile(path.join(original, 'log.jsonl'), log)
  const records = new Map([['work', { title: '项目', path: '/work', sessionIds: [id, peerId] }]])
  let state = { archivedSessionIds: [], pinnedSessionIds: [id] }
  const checkpoints = new Map([[id, { rows: { title: { val: '测试会话' } } }]])
  const persist = () => fs.writeFile(ledger, JSON.stringify({ ...state, workspaces: Object.fromEntries(records) }))
  await persist()
  const workspace = {
    table: () => ({
      entries: () => records.entries(),
      get: key => records.get(key),
      async put(key, value) {
        records.set(key, value)
        await persist()
      },
    }),
    global: {
      get: () => state,
      async set(value) {
        state = value
        await persist()
      },
    },
  }
  const storageDomain = { get: name => ({ workspace, session_projcache: { table: () => checkpoints } })[name] }
  const handles = []
  const persistence = {
    async stat(key) {
      if (key !== id) return undefined
      try {
        await fs.stat(original)
      } catch (error) {
        if (error.code === 'ENOENT') return undefined
        throw error
      }
      return { header: { id, cwd: '/work' }, location: { kind: 'jsonl', path: path.join(original, 'log.jsonl') } }
    },
    async open(key, access) {
      assert.equal(key, id)
      assert.equal(access, 'write')
      const handle = { closed: false, close() { this.closed = true } }
      handles.push(handle)
      return handle
    },
  }
  const values = { storageDomain, sessionPersistence: persistence }
  const ctx = { get: name => values[name] }
  return {
    home, original, metadata, payload, ledger, log, checkpoints, values, handles, records,
    trash: createTrash(hostServices(ctx), home),
    readLedger: async () => JSON.parse(await fs.readFile(ledger, 'utf8')),
  }
}

test('假 DSH_HOME：移入 → 恢复 → 再次移入 → 彻底删除', async t => {
  const f = await fixture(t)
  let row = await f.trash.move(id)
  assert.equal(row.title, '测试会话')
  assert.equal(row.workspace, '项目')
  assert.equal(row.bytes, Buffer.byteLength(f.log))
  assert.equal(JSON.parse(await fs.readFile(f.metadata, 'utf8')).originalPath, f.original)
  assert.deepEqual(await f.trash.list(), [row])
  await absent(f.original)
  assert.equal(await fs.readFile(path.join(f.payload, 'log.jsonl'), 'utf8'), f.log)
  assert.equal(f.checkpoints.has(id), false)
  assert.deepEqual((await f.readLedger()).workspaces.work.sessionIds, [peerId])
  assert.deepEqual((await f.readLedger()).pinnedSessionIds, [])
  assert.ok(f.handles[0].closed)

  await f.trash.restore(id)
  assert.equal(await fs.readFile(path.join(f.original, 'log.jsonl'), 'utf8'), f.log)
  assert.deepEqual((await f.readLedger()).workspaces.work.sessionIds, [id, peerId])
  assert.deepEqual((await f.readLedger()).pinnedSessionIds, [id])
  assert.deepEqual(await f.trash.list(), [])
  await assert.rejects(f.trash.purge(id), /回收站记录缺失/)
  await fs.stat(f.original)

  row = await f.trash.move(id)
  assert.equal(row.phase, 'ready')
  await f.trash.purge(id)
  await absent(f.payload)
  await absent(f.original)
  assert.deepEqual(await f.trash.list(), [])
})

test('拒绝路径穿越 ID 和指向目录外的符号链接', async t => {
  const f = await fixture(t)
  for (const action of ['move', 'restore', 'purge']) {
    await assert.rejects(f.trash[action]('../project'), /会话 ID 格式无效/)
  }
  const external = path.join(f.home, 'outside')
  await fs.mkdir(external)
  await fs.writeFile(path.join(external, 'untouched'), 'safe')
  await fs.rm(f.original, { recursive: true })
  await fs.symlink(external, f.original, 'dir')
  await assert.rejects(f.trash.move(id), /目录缺失或不安全/)
  assert.equal(await fs.readFile(path.join(external, 'untouched'), 'utf8'), 'safe')
})

test('按官方 Agent 作用域效果停止、等待并关闭写入方', async t => {
  const f = await fixture(t)
  const events = []
  const effect = Symbol.for('cordis.effect')
  const scopeDispose = () => {}
  scopeDispose[effect] = { label: 'ctx.plugin()' }
  const stop = () => {
    events.push('dispose')
    f.values.agents = undefined
    f.values.sessions = undefined
  }
  stop[effect] = { label: `agentLoop.scope(${id})`, children: [scopeDispose[effect]] }
  const agent = {
    status: 'running',
    cancel() { events.push('cancel'); this.status = 'idle' },
    async whenIdle() { events.push('idle') },
    ctx: { fiber: { dispose: scopeDispose, parent: { fiber: { _disposables: [stop] } } } },
  }
  f.values.agents = { get: key => key === id ? agent : undefined }
  f.values.sessions = f.values.agents
  await f.trash.move(id)
  assert.deepEqual(events, ['cancel', 'idle', 'dispose'])
})

test('宿主端点要求同源请求与彻底删除确认', async () => {
  let route
  const scope = { connection: { fetch: { register(value) { route = value } } } }
  apply({ inject(_services, activate) { activate(scope) } })
  const invoke = (origin, body) => route.fetch(new Request('http://dsh.internal/api/dsh-plugin-session-delete', {
    method: 'POST',
    headers: {
      origin, host: 'localhost:3080', 'sec-fetch-site': 'same-origin',
      'content-type': 'application/json', 'x-dsh-session-trash': '1',
    },
    body: JSON.stringify(body),
  }))
  assert.equal((await invoke('http://localhost:3080', { action: 'purge', sessionId: id })).status, 400)
  assert.equal((await invoke('http://foreign.invalid', { action: 'clear', acknowledged: true })).status, 403)
  assert.equal((await invoke('http://localhost:3080', { action: 'restore', sessionId: '../project' })).status, 400)
})

test('记账中断可重试，完成后可清空回收站', async t => {
  const f = await fixture(t)
  const ctx = { get: name => f.values[name] }
  const services = hostServices(ctx)
  let fail = true
  const trash = createTrash({
    ...services,
    async removeAccounting(...args) {
      if (fail) throw new Error('simulated workspace failure')
      await services.removeAccounting(...args)
    },
  }, f.home)
  await assert.rejects(trash.move(id), /simulated workspace failure/)
  assert.equal((await trash.list())[0].phase, 'moving')
  await assert.rejects(trash.clear(), /未完成/)
  await absent(f.original)
  assert.equal(await fs.readFile(path.join(f.payload, 'log.jsonl'), 'utf8'), f.log)
  fail = false
  assert.equal((await trash.move(id)).phase, 'ready')
  assert.deepEqual((await f.readLedger()).workspaces.work.sessionIds, [peerId])
  await trash.clear()
  assert.deepEqual(await trash.list(), [])
  await absent(f.payload)
})

test('设置、会话头和官方危险菜单向正确注入点注册', async () => {
  let module
  globalThis.window = { __ModuleLoader__: { load(value) { module = value } } }
  try {
    await import('../src/client.js')
  } finally {
    delete globalThis.window
  }
  assert.equal(module.id, 'dsh-plugin-session-delete')
  const react = { createElement: (tag, props, ...children) => ({ tag, props, children }) }
  const { apply: clientApply } = module.factory(key => {
    assert.equal(key, 'react')
    return react
  })
  let contribution
  let withdrawn = false
  const contextMenus = {
    register(value) { contribution = value; return () => { withdrawn = true } },
  }
  const slots = new Map()
  const effects = []
  const ctx = {
    get: name => name === 'contextMenus' ? contextMenus : undefined,
    inject(_names, activate) { activate(this) },
    contextMenus,
    effect(callback) { effects.push(callback()) },
    slots: {
      inject(_name, callback) { callback() },
      register(options, component) { slots.set(options.name, { options, component }) },
    },
  }
  clientApply(ctx)
  assert.equal(contribution.target, 'session')
  assert.ok(contribution.order > 600)
  const [action] = contribution.resolve({ sessionId: id, displayTitle: '测试' })
  assert.equal(action.label, '删除会话')
  assert.equal(action.danger, true)
  assert.equal(action.afterContent, true)
  assert.deepEqual(contribution.resolve({ sessionId: '../project' }), [])
  const header = slots.get('conversation.session.header.actions').component({ sessionId: id })
  assert.equal(header.props['aria-label'], '删除会话')
  assert.equal(slots.get('settings.section').options.label, '会话回收站')
  globalThis.document = { querySelectorAll: () => [] }
  try {
    for (const dispose of effects) dispose()
  } finally {
    delete globalThis.document
  }
  assert.ok(withdrawn)
})
