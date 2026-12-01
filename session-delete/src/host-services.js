import { TrashError, variants } from './files.js'

const EFFECT = Symbol.for('cordis.effect')

function ownedDisposer(agent, id) {
  // In 0.2.3-alpha the AgentHandle is retained by the creator. The loop
  // also registers its full teardown as an effect owning this exact scope.
  const scope = agent.ctx?.fiber
  const scopeEffect = scope?.dispose?.[EFFECT]
  const effects = scope?.parent?.fiber?._disposables
  if (!scopeEffect || !effects?.[Symbol.iterator]) return undefined
  return [...effects].find(dispose => {
    const effect = dispose[EFFECT]
    return effect?.label === `agentLoop.scope(${id})` && effect.children.includes(scopeEffect)
  })
}

async function waitForIdle(task) {
  let timer
  try {
    await Promise.race([
      task,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new TrashError('会话仍在停止，请稍后重试')), 15000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export function hostServices(ctx) {
  const get = name => ctx.get(name)
  const workspace = () => get('workspaceRegistry')
  const domain = name => get('storageDomain')?.get(name)
  const projection = () => domain('session_projcache')?.table('sessions')
  const live = id => get('agents')?.get(id)
  const activity = id => ctx.waterfall?.('workspace/session-activity', { sessionId: id }, async () => []) ?? []

  function workspaceTitles() {
    const table = domain('workspace')?.table('workspaces')
    const records = table ? [...table.entries()].map(([, record]) => record) : workspace()?.list() ?? []
    const titles = new Map()
    for (const record of records) {
      for (const id of record.sessionIds) if (!titles.has(id)) titles.set(id, record.title)
    }
    return titles
  }

  async function describe(id) {
    let running = false
    let title
    for (const spelling of variants(id)) {
      running ||= live(spelling)?.status === 'running' || (await activity(spelling)).length > 0
      const row = projection()?.get(spelling)?.rows?.title?.val
      title ??= typeof row === 'string' && row.trim() ? row : undefined
    }
    return { running, title }
  }

  async function quiesce(id) {
    for (const spelling of variants(id)) {
      const agent = live(spelling)
      const tasks = await activity(spelling)
      if (tasks.length) {
        await waitForIdle(ctx.parallel('workspace/session-stop', { sessionId: spelling }))
      }
      if (agent) {
        if (agent.status === 'running') agent.cancel({ kind: 'user' })
        await waitForIdle(agent.whenIdle())
      }
      if ((await activity(spelling)).length) throw new TrashError('会话关联的活动尚未停止，请稍后重试')
      if (agent && live(spelling) === agent) {
        const dispose = ownedDisposer(agent, spelling)
        if (!dispose) throw new TrashError('会话仍由宿主持有，请重启 DSH 后从侧栏重试')
        // The exact loop effect drains the writer and unregisters both live objects.
        await waitForIdle(dispose())
      }
      if (live(spelling) || get('sessions')?.get(spelling)) {
        throw new TrashError('会话仍处于打开状态，请关闭后重试')
      }
    }
  }

  function accounting(id) {
    const ws = domain('workspace')
    const registry = workspace()
    if (!ws && !registry) throw new TrashError('宿主工作区服务不可用')
    if (get('sessionProjectionCache') && !projection()) throw new TrashError('宿主投影缓存尚未就绪')
    const ids = variants(id)
    const records = ws
      ? [...ws.table('workspaces').entries()]
      : registry.list().map(record => [record.id, record])
    const state = ws?.global.get() ?? registry
    const memberships = records.flatMap(([workspaceId, record]) => ids.flatMap(spelling => {
      const index = record.sessionIds.indexOf(spelling)
      return index === -1 ? [] : [{
        workspaceId, path: record.path, title: record.title, id: spelling,
        before: record.sessionIds[index + 1] ?? null,
      }]
    }))
    return {
      memberships,
      archived: ids.filter(spelling => state.archivedSessionIds?.includes(spelling)),
      pinned: ids.filter(spelling => state.pinnedSessionIds?.includes(spelling)),
    }
  }

  async function membership(entry, restore) {
    const registry = workspace()
    const entity = registry?.get(entry.workspaceId)
    if (registry) {
      if (entity?.path !== entry.path) return
      if (!restore) return entity.detachSession(entry.id)
      await entity.attachSession(entry.id)
      if (entry.before && entity.sessionIds.includes(entry.before)) {
        await entity.insertSessionBefore(entry.id, entry.before)
      }
      return
    }
    const table = domain('workspace')?.table('workspaces')
    if (!table) throw new TrashError('宿主工作区存储不可用')
    const current = table.get(entry.workspaceId)
    if (current?.path !== entry.path) return
    const sessionIds = current.sessionIds.filter(id => id !== entry.id)
    if (restore) {
      const at = sessionIds.indexOf(entry.before)
      sessionIds.splice(at < 0 ? sessionIds.length : at, 0, entry.id)
    }
    await table.put(entry.workspaceId, { ...current, sessionIds })
  }

  async function flags(id, saved, restore) {
    const registry = workspace()
    if (registry) {
      for (const spelling of saved.archived) {
        await (restore ? registry.archiveSession(spelling) : registry.unarchiveSession(spelling))
      }
      for (const spelling of saved.pinned) {
        await (restore ? registry.pinSession(spelling) : registry.unpinSession(spelling))
      }
      return
    }
    const global = domain('workspace')?.global
    if (!global) throw new TrashError('宿主工作区存储不可用')
    const state = global.get()
    const ids = variants(id)
    const merge = (current, previous) => [...new Set([
      ...(current ?? []).filter(value => !ids.includes(value)),
      ...(restore ? previous : []),
    ])]
    await global.set({
      ...state,
      archivedSessionIds: merge(state.archivedSessionIds, saved.archived),
      pinnedSessionIds: merge(state.pinnedSessionIds, saved.pinned),
    })
  }

  return {
    persistence: () => get('sessionPersistence'),
    describe,
    workspaceTitles,
    quiesce,
    accounting,
    async removeAccounting(id, saved) {
      const table = projection()
      for (const spelling of variants(id)) await table?.delete(spelling)
      await flags(id, saved, false)
      for (const entry of saved.memberships) await membership(entry, false)
    },
    async restoreAccounting(id, saved) {
      for (const entry of [...saved.memberships].reverse()) await membership(entry, true)
      await flags(id, saved, true)
    },
  }
}
