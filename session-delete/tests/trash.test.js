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
  const peerOriginal = path.join(home, 'sessions', 'project', peerId)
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
      if (key !== id && key !== peerId) return undefined
      const file = path.join(key === id ? original : peerOriginal, 'log.jsonl')
      let info
      try {
        info = await fs.stat(file)
      } catch (error) {
        if (error.code === 'ENOENT') return undefined
        throw error
      }
      return { header: { id: key, cwd: '/work', createdAt: 1 }, location: { kind: 'jsonl', path: file }, sizeBytes: info.size }
    },
    async list() {
      return (await Promise.all([this.stat(id), this.stat(peerId)])).filter(Boolean)
    },
    async open(key, access) {
      assert.ok(key === id || key === peerId)
      assert.equal(access, 'write')
      const handle = { id: key, closed: false, close() { this.closed = true } }
      handles.push(handle)
      return handle
    },
  }
  const values = { storageDomain, sessionPersistence: persistence }
  const ctx = { get: name => values[name] }
  return {
    home, original, peerOriginal, metadata, payload, ledger, log, checkpoints, values, handles, records,
    async addPeer() {
      await fs.mkdir(peerOriginal)
      await fs.writeFile(path.join(peerOriginal, 'log.jsonl'), log)
      checkpoints.set(peerId, { rows: { title: { val: '第二个会话' } } })
    },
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

function endpoint(fixture) {
  let route
  const scope = {
    connection: { fetch: { register(value) { route = value } } },
    get: name => fixture?.values[name],
    logger: { warn() {} },
  }
  const original = process.env.DSH_HOME
  if (fixture) process.env.DSH_HOME = fixture.home
  try {
    apply({ inject(_services, activate) { activate(scope) } })
  } finally {
    if (original === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = original
  }
  const invoke = (body, origin = 'http://localhost:3080') => route.fetch(new Request('http://dsh.internal/api/dsh-plugin-session-delete', {
    method: 'POST',
    headers: {
      origin, host: 'localhost:3080', 'sec-fetch-site': 'same-origin',
      'content-type': 'application/json', 'x-dsh-session-trash': '1',
    },
    body: JSON.stringify(body),
  }))
  return { invoke, listTrash: () => route.fetch(new Request('http://dsh.internal/api/dsh-plugin-session-delete')) }
}

test('宿主端点要求同源请求与彻底删除确认', async () => {
  const { invoke } = endpoint()
  assert.equal((await invoke({ action: 'purge', sessionId: id })).status, 400)
  assert.equal((await invoke({ action: 'clear', acknowledged: true }, 'http://foreign.invalid')).status, 403)
  assert.equal((await invoke({ action: 'restore', sessionId: '../project' })).status, 400)
  assert.equal((await invoke({ action: 'direct-delete', sessionId: id })).status, 400)
  assert.equal((await invoke({ action: 'list-sessions' }, 'http://foreign.invalid')).status, 403)
  for (const operation of ['move', 'purge', 'direct-delete']) {
    assert.equal((await invoke({ action: 'batch', operation, sessionIds: [id] })).status, 400)
    assert.equal((await invoke({ action: 'batch', operation, sessionIds: [id], confirmed: true, acknowledged: true },
      'http://foreign.invalid')).status, 403)
  }
})

test('管理列表显示工作区、最近活动、字节数、运行状态及不可操作会话', async t => {
  const f = await fixture(t)
  const { invoke } = endpoint(f)
  const list = f.values.sessionPersistence.list.bind(f.values.sessionPersistence)
  f.values.sessionPersistence.list = async () => [...await list(), { header: { id: peerId, createdAt: 1 } }]
  f.values.agents = { get: key => key === id ? { status: 'running' } : undefined }
  const response = await invoke({ action: 'list-sessions' })
  assert.equal(response.status, 200)
  const { items } = await response.json()
  assert.deepEqual(items.map(row => row.sessionId), [id, peerId])
  const [active, pending] = items
  assert.equal(active.title, '测试会话')
  assert.equal(active.workspace, '项目')
  assert.equal(active.bytes, Buffer.byteLength(f.log))
  assert.equal(active.lastActivityAt, (await fs.stat(path.join(f.original, 'log.jsonl'))).mtimeMs)
  assert.equal(active.manageable, true)
  assert.equal(active.running, true)
  assert.equal(pending.manageable, false)
  assert.equal(pending.bytes, null)
})

test('端点批量移入 → 批量恢复 → 批量直删，日志与记账全链路', async t => {
  const f = await fixture(t)
  await f.addPeer()
  const { invoke, listTrash } = endpoint(f)
  const sessionIds = [id, peerId]
  async function batch(operation, ids = sessionIds) {
    const response = await invoke({ action: 'batch', operation, sessionIds: ids, confirmed: true, acknowledged: true })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { succeeded: ids, failed: [] })
  }
  await batch('move')
  await absent(f.original)
  await absent(f.peerOriginal)
  assert.equal((await (await listTrash()).json()).items.length, 2)
  assert.deepEqual((await f.readLedger()).workspaces.work.sessionIds, [])
  await batch('restore', [peerId, id])
  assert.equal(await fs.readFile(path.join(f.original, 'log.jsonl'), 'utf8'), f.log)
  assert.equal(await fs.readFile(path.join(f.peerOriginal, 'log.jsonl'), 'utf8'), f.log)
  assert.deepEqual((await f.readLedger()).workspaces.work.sessionIds, sessionIds)
  await batch('direct-delete')
  await absent(f.original)
  await absent(f.peerOriginal)
  assert.deepEqual(await fs.readdir(path.dirname(path.dirname(f.payload))), [])
  assert.deepEqual((await f.readLedger()).workspaces.work.sessionIds, [])
  assert.deepEqual((await f.readLedger()).pinnedSessionIds, [])
  assert.ok(f.handles.every(handle => handle.closed))
})

test('单条直删先释放运行会话，再持锁清投影与记账；从不创建回收站', async t => {
  const f = await fixture(t)
  const events = []
  const effect = Symbol.for('cordis.effect')
  const scopeDispose = () => {}
  scopeDispose[effect] = {}
  const dispose = () => { events.push('dispose'); delete f.values.agents }
  dispose[effect] = { label: `agentLoop.scope(${id})`, children: [scopeDispose[effect]] }
  const agent = {
    status: 'running',
    cancel() { events.push('cancel') },
    whenIdle() { events.push('idle') },
    ctx: { fiber: { dispose: scopeDispose, parent: { fiber: { _disposables: [dispose] } } } },
  }
  f.values.agents = { get: spelling => spelling === id ? agent : undefined }
  const open = f.values.sessionPersistence.open.bind(f.values.sessionPersistence)
  f.values.sessionPersistence.open = async (...args) => { events.push('open'); return open(...args) }
  const remove = f.checkpoints.delete.bind(f.checkpoints)
  f.checkpoints.delete = spelling => {
    assert.equal(f.handles[0].closed, false)
    if (spelling === id) events.push('projection')
    return remove(spelling)
  }
  const response = await endpoint(f).invoke({ action: 'direct-delete', sessionId: id, acknowledged: true })
  assert.equal(response.status, 200)
  assert.deepEqual(events, ['cancel', 'idle', 'dispose', 'open', 'projection'])
  assert.equal(f.handles[0].closed, true)
  assert.equal(f.checkpoints.has(id), false)
  assert.deepEqual((await f.readLedger()).workspaces.work.sessionIds, [peerId])
  await absent(f.original)
  await absent(path.join(f.home, 'session-trash'))
})

test('批量失败逐条回报且不阻断后续移入、恢复或彻底删除', async t => {
  const f = await fixture(t)
  const { invoke } = endpoint(f)
  for (const operation of ['move', 'restore', 'move', 'purge']) {
    const response = await invoke({ action: 'batch', operation, sessionIds: [peerId, id], confirmed: true, acknowledged: true })
    assert.equal(response.status, 200)
    const { succeeded, failed } = await response.json()
    assert.deepEqual(succeeded, [id])
    assert.equal(failed.length, 1)
    assert.equal(failed[0].sessionId, peerId)
    assert.ok(failed[0].error)
    assert.ok(failed[0].status >= 400)
  }
  await f.addPeer()
  const response = await invoke({ action: 'batch', operation: 'direct-delete', sessionIds: [id, peerId], acknowledged: true })
  assert.equal(response.status, 200)
  const { succeeded, failed } = await response.json()
  assert.deepEqual(succeeded, [peerId])
  assert.deepEqual(failed.map(row => [row.sessionId, row.status]), [[id, 404]])
  await absent(f.original)
  await absent(f.payload)
  await absent(f.peerOriginal)
})

test('新接口拒绝路径穿越、同 ID 别名及指向外部的目录链接', async t => {
  const f = await fixture(t)
  const { invoke } = endpoint(f)
  assert.equal((await invoke({ action: 'direct-delete', sessionId: '../outside', acknowledged: true })).status, 400)
  for (const operation of ['move', 'restore', 'purge', 'direct-delete']) {
    assert.equal((await invoke({ action: 'batch', operation, sessionIds: [id, '../outside'],
      confirmed: true, acknowledged: true })).status, 400)
  }
  assert.equal((await invoke({ action: 'batch', operation: 'direct-delete', sessionIds: [id, id.slice(8)], acknowledged: true })).status, 400)
  assert.equal(await fs.readFile(path.join(f.original, 'log.jsonl'), 'utf8'), f.log)
  const outside = path.join(f.home, 'outside')
  await fs.rename(f.original, outside)
  await fs.symlink(outside, f.original, 'dir')
  assert.equal((await invoke({ action: 'direct-delete', sessionId: id, acknowledged: true })).status, 409)
  assert.equal(await fs.readFile(path.join(outside, 'log.jsonl'), 'utf8'), f.log)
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
      register(options, component) { slots.set(options.id, { options, component }) },
    },
  }
  let style
  globalThis.document = {
    createElement: () => ({ remove() {} }),
    head: { append(node) { style = node.textContent } },
    querySelectorAll: () => [],
  }
  try {
    clientApply(ctx)
    assert.equal(contribution.target, 'session')
    assert.ok(contribution.order > 600)
    const actions = contribution.resolve({ sessionId: id, displayTitle: '测试' })
    assert.deepEqual(actions.map(action => action.label), ['删除会话', '彻底删除…'])
    assert.ok(actions.every(action => action.danger && action.afterContent))
    assert.deepEqual(contribution.resolve({ sessionId: '../project' }), [])
    for (const [slotId, label] of [['session-delete', '删除会话'], ['session-direct-delete', '直接彻底删除…']]) {
      const { options, component } = slots.get(slotId)
      assert.equal(options.name, 'conversation.session.header.actions')
      assert.equal(component({ sessionId: id }).props['aria-label'], label)
    }
    assert.equal(slots.get('session-trash').options.label, '会话管理')
    assert.match(style, /position:sticky/)
    assert.match(style, /--dsw-alias-state-error-primary/)
    assert.match(style, /prefers-reduced-motion/)
    for (const dispose of effects) dispose()
  } finally {
    delete globalThis.document
  }
  assert.ok(withdrawn)
})
