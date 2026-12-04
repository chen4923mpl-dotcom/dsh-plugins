import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createContext, renderSummary } from './summary.js'

/** @typedef {ReturnType<typeof createContext>} Context */
/** @typedef {{ sessionId: string, messageId: string }} Receipt */
/** @typedef {{ context: Context, claim?: Receipt, consumed?: Receipt }} Generation */
/** @typedef {{ last: number, sources: string[], generations: Generation[] }} State */

const operations = new Map()

async function atomicWrite(path, contents) {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    const file = await open(temporary, 'wx', 0o600)
    try {
      await file.writeFile(contents)
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

async function writeIfChanged(path, contents) {
  const previous = await readFile(path, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (previous !== contents) await atomicWrite(path, contents)
}

function json(value) {
  return JSON.stringify(value, null, 2) + '\n'
}

export function createStore(root, retention) {
  const directory = workspace => join(root, createHash('sha256').update(workspace).digest('hex'))

  async function load(path) {
    /** @type {State} */
    const state = await readFile(join(path, 'state.json'), 'utf8').then(JSON.parse, error => {
      if (error.code !== 'ENOENT') throw error
      return { last: 0, sources: [], generations: [] }
    })
    if (!Number.isSafeInteger(state.last) || !Array.isArray(state.sources) || !Array.isArray(state.generations)) {
      throw new Error('Invalid relay state')
    }
    return state
  }

  async function save(path, state) {
    await mkdir(path, { recursive: true, mode: 0o700 })
    await atomicWrite(join(path, 'state.json'), json(state))
  }

  /** Restore materialized copies from the single authoritative state file. */
  async function publish(path, state) {
    const latest = state.generations.at(-1)
    if (!latest) return
    const keep = new Set()
    for (const { context } of state.generations) {
      const prefix = `generation-${context.generation}`
      keep.add(`${prefix}.summary.md`)
      keep.add(`${prefix}.context.json`)
      await writeIfChanged(join(path, `${prefix}.summary.md`), renderSummary(context))
      await writeIfChanged(join(path, `${prefix}.context.json`), json(context))
    }
    await writeIfChanged(join(path, 'latest.summary.md'), renderSummary(latest.context))
    await writeIfChanged(join(path, 'latest.context.json'), json(latest.context))
    for (const entry of await readdir(path)) {
      const expired = /^generation-\d+\.(summary\.md|context\.json)$/.test(entry) && !keep.has(entry)
      const abandonedWrite = /^(state\.json|(?:latest|generation-\d+)\.(?:summary\.md|context\.json))\.[a-f0-9-]{36}\.tmp$/.test(entry)
      if (expired || abandonedWrite) {
        await rm(join(path, entry), { force: true })
      }
    }
  }

  function transaction(workspace, action) {
    const path = directory(workspace)
    const previous = operations.get(path) ?? Promise.resolve()
    const result = previous.then(async () => action(path, await load(path)))
    const settled = result.catch(() => {})
    operations.set(path, settled)
    return result.finally(() => {
      if (operations.get(path) === settled) operations.delete(path)
    })
  }

  return {
    hasSource(workspace, sessionId) {
      return transaction(workspace, async (path, state) => {
        const recorded = state.sources.includes(sessionId)
        if (recorded) await publish(path, state)
        return recorded
      })
    },

    commit(workspace, sessionId, turnCount, summary) {
      return transaction(workspace, async (path, state) => {
        if (!state.sources.includes(sessionId)) {
          const context = createContext({
            generation: state.last + 1, workspace, sessionId, turnCount, createdAt: new Date().toISOString(),
          }, summary)
          state.last = context.generation
          state.sources.push(sessionId)
          state.generations = [...state.generations, { context }].slice(-retention)
          await save(path, state)
        }
        await publish(path, state)
      })
    },

    consume(workspace, sessionId, { hasReceipt, deliver }) {
      return transaction(workspace, async (path, state) => {
        await publish(path, state)
        for (const pack of state.generations) {
          if (!pack.claim) continue
          if (await hasReceipt(pack.claim)) pack.consumed = pack.claim
          delete pack.claim
          await save(path, state)
        }
        const pack = state.generations.at(-1)
        if (!pack || pack.consumed || pack.context.session_id === sessionId) return
        const receipt = { sessionId, messageId: randomUUID() }
        pack.claim = receipt
        await save(path, state)
        await deliver(receipt, renderSummary(pack.context), json(pack.context))
        pack.consumed = receipt
        delete pack.claim
        await save(path, state)
      })
    },
  }
}
