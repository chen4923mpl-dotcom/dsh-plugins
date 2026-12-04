import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { realpath } from 'node:fs/promises'
import { countReplies, isReply, summarize } from './summary.js'
import { createStore } from './store.js'

export function dataRoot() {
  const configured = process.env.DSH_HOME
  let home = configured?.trim() ? configured : join(homedir(), '.dsh')
  if (home === '~') home = homedir()
  else if (/^~[/\\]/.test(home)) home = join(homedir(), home.slice(2))
  return resolve(home, 'data', 'session-relay')
}

async function workspacePath(session) {
  const cwd = session.header.cwd
  if (!cwd) return undefined
  return realpath(cwd).catch(error => {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
    return resolve(cwd)
  })
}

async function readHistory(ctx, id, length, signal) {
  const handle = await ctx.sessionPersistence.open(id, 'read', { signal })
  try {
    const history = await handle.read(0, length, { signal })
    if (length !== undefined && history.events.length !== length) throw new Error('Incomplete relay history')
    return history
  } finally {
    await handle.close()
  }
}

export function mountRelay(ctx, config, root = dataRoot()) {
  const store = createStore(root, config.retention)
  const lifetime = new AbortController()
  const counts = new WeakMap()
  const completed = new WeakSet()
  const warn = operation => ctx.logger?.warn(`[session-relay] ${operation}`)

  ctx.effect(() => () => lifetime.abort())

  function schedule(session, state) {
    if (state.working || completed.has(session)) return
    if (state.base !== undefined && state.base + state.extra < config.threshold) return
    state.working = true
    queueMicrotask(async () => {
      let target = state.latest
      try {
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(90000)])
        signal.throwIfAborted()
        let events
        if (state.base === undefined) {
          await ctx.sessions.flush(session)
          const read = await readHistory(ctx, session.id, state.first.seq + 1, signal)
          state.base = countReplies(read.events, session.inheritedEventCount)
          target = state.latest
          if (target === state.first) events = read.events
        }
        if (state.base + state.extra < config.threshold) return
        const workspace = await workspacePath(session)
        if (!workspace) return
        if (!(await store.hasSource(workspace, session.id))) {
          const agent = ctx.agents.get(session.id)
          const model = agent?.model.current()
          if (!model) throw new Error('No active model')
          if (!events) {
            await ctx.sessions.flush(session)
            const read = await readHistory(ctx, session.id, target.seq + 1, signal)
            events = read.events
          }
          if (!state.attempted && state.base < config.threshold) {
            let remaining = config.threshold
            const crossing = events.findIndex((entry, index) =>
              index >= session.inheritedEventCount && isReply(entry) && --remaining === 0)
            if (crossing >= 0) events = events.slice(0, crossing + 1)
          } else if (!state.attempted) {
            events = events.slice(0, state.first.seq + 1)
          }
          state.attempted = true
          const turnCount = countReplies(events, session.inheritedEventCount)
          const summary = await summarize(agent.ctx.llm, model, events, signal)
          signal.throwIfAborted()
          await store.commit(workspace, session.id, turnCount, summary)
        }
        completed.add(session)
      } catch {
        if (!lifetime.signal.aborted) warn('摘要或落盘失败，将在下一次模型回复时重试。')
      } finally {
        state.working = false
        if (state.latest !== target && !lifetime.signal.aborted) schedule(session, state)
      }
    })
  }

  ctx.on('session/event', (session, event) => {
    if (!isReply(event) || event.seq < session.inheritedEventCount || completed.has(session)) return
    let state = counts.get(session)
    if (!state) {
      state = { base: undefined, first: event, latest: event, extra: 0, working: false, attempted: false }
      counts.set(session, state)
    } else {
      state.extra++
      state.latest = event
    }
    schedule(session, state)
  })

  if (!config.autoInject) return
  ctx.on('agent/created', async ({ agent, source, signal }) => {
    const { session } = agent
    if (source !== 'startup' || session.header.isSeeded) return
    try {
      const workspace = await workspacePath(session)
      if (!workspace) return
      await store.consume(workspace, session.id, {
        async hasReceipt({ sessionId, messageId }) {
          const live = ctx.sessions.get(sessionId)
          if (live) await ctx.sessions.flush(live)
          if (!await ctx.sessionPersistence.stat(sessionId)) return false
          const { events } = await readHistory(ctx, sessionId, undefined, signal)
          return events.some(event => event.type === 'agent/inbox/spliced'
            && event.data.inserted.some(message => message.id === messageId))
        },
        async deliver({ messageId }, md, json) {
          lifetime.signal.throwIfAborted()
          signal?.throwIfAborted()
          agent.inject({
            id: messageId,
            role: 'user',
            source: { kind: 'session-relay', form: 'relay' },
            content: [{ type: 'text', text: `以下是同一工作区上一会话的接力资料，请结合本轮用户指示使用。\n\n${md}\n\n接力 JSON\n${json}` }],
          })
          if (!await ctx.sessions.flush(session)) throw new Error('No persistence checkpoint')
        },
      })
    } catch {
      if (!lifetime.signal.aborted && !signal?.aborted) warn('自动导入失败，接力包保留在数据目录。')
    }
  })
}
