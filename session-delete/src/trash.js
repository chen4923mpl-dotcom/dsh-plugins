import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createPaths, lstat, sessionKey, sizeOfDirectory, TrashError, variants } from './files.js'

const PHASES = new Set(['moving', 'ready', 'restoring', 'purging'])

export function createTrash(services, home) {
  const paths = createPaths(home)
  let tail = Promise.resolve()
  function serial(operation) {
    const result = tail.then(operation)
    tail = result.catch(() => {})
    return result
  }

  function entry(id) {
    sessionKey(id)
    const dir = paths.guard(paths.trash, path.join(paths.trash, id), { missing: true })
    return { dir, payload: path.join(dir, 'session'), metadata: path.join(dir, 'metadata.json') }
  }

  function read(id, item) {
    const info = lstat(item.metadata)
    if (!info?.isFile() || info.nlink !== 1 || info.size > 1024 * 1024) {
      throw new TrashError('回收站记录缺失或无效', 404)
    }
    const data = JSON.parse(fs.readFileSync(item.metadata, 'utf8'))
    const spellings = variants(id)
    const saved = data.accounting
    if (data.sessionId !== id || !PHASES.has(data.phase) || typeof data.originalPath !== 'string'
      || !path.isAbsolute(data.originalPath) || typeof data.title !== 'string'
      || typeof data.workspace !== 'string' || typeof data.deletedAt !== 'string'
      || !Number.isSafeInteger(data.bytes) || data.bytes < 0
      || !saved || !['archived', 'pinned'].every(key =>
        Array.isArray(saved[key]) && saved[key].every(value => spellings.includes(value)))
      || !Array.isArray(saved.memberships) || !saved.memberships.every(record =>
        record && spellings.includes(record.id) && typeof record.workspaceId === 'string'
        && typeof record.path === 'string' && (record.before === null || typeof record.before === 'string'))) {
      throw new TrashError('回收站元数据无效')
    }
    paths.originalPath(id, data.originalPath)
    return data
  }

  function write(item, data) {
    paths.guard(paths.trash, item.dir)
    const temp = path.join(item.dir, `metadata-${randomUUID()}.tmp`)
    try {
      fs.writeFileSync(temp, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 })
      fs.renameSync(temp, item.metadata)
    } finally {
      fs.rmSync(temp, { force: true })
    }
  }

  function publicRow({ sessionId, title, workspace, deletedAt, bytes, phase }) {
    return { sessionId, title, workspace, deletedAt, bytes, phase }
  }

  function list() {
    if (!paths.trashExists()) return []
    paths.guard(paths.trash, paths.trash)
    const rows = []
    for (const dir of fs.readdirSync(paths.trash, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue
      try {
        sessionKey(dir.name)
      } catch {
        continue
      }
      const item = entry(dir.name)
      if (lstat(item.metadata)) rows.push(publicRow(read(dir.name, item)))
    }
    return rows.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
  }

  async function stored(id) {
    const persistence = services.persistence()
    if (!persistence?.stat) return { persistence }
    let snapshot
    for (const spelling of variants(id)) {
      const found = await persistence.stat(spelling)
      if (found && snapshot) throw new TrashError('宿主返回多个同 ID 会话')
      snapshot ??= found
    }
    if (snapshot && snapshot.location?.kind !== 'jsonl') {
      throw new TrashError('此会话没有可安全移动的独立 JSONL 日志')
    }
    if (!snapshot) throw new TrashError('未找到持久化会话', 404)
    return { persistence, snapshot }
  }

  async function finishMove(id, item, data) {
    paths.guard(paths.trash, item.payload)
    await services.removeAccounting(id, data.accounting)
    const ready = { ...data, phase: 'ready' }
    write(item, ready)
    return publicRow(ready)
  }

  async function move(id, displayTitle) {
    sessionKey(id)
    if (!paths.trashExists()) {
      paths.guard(paths.trash, paths.trash, { missing: true })
      fs.mkdirSync(paths.trash, { mode: 0o700 })
    }
    const existingId = variants(id).find(spelling => lstat(entry(spelling).dir))
    const item = entry(existingId ?? id)
    if (existingId && lstat(item.metadata)) {
      const data = read(existingId, item)
      if (data.phase === 'ready') return publicRow(data)
      if (data.phase !== 'moving') throw new TrashError('请先完成回收站里的待处理操作')
      if (lstat(item.payload)) return finishMove(existingId, item, data)
      // Interrupted before the log move. Its original directory is intact.
      paths.source(existingId, data.originalPath)
    }
    const key = existingId ?? id
    const initial = paths.locate(id)
    if (initial) sizeOfDirectory(initial)
    const info = await services.describe(id)
    const accounting = services.accounting(id)
    await services.quiesce(id)
    const located = paths.locate(id)
    if (!located) throw new TrashError('在 DSH_HOME/sessions 中找不到独立会话日志目录', 404)
    const { persistence, snapshot } = await stored(id)
    const originalPath = snapshot ? paths.source(id, path.dirname(snapshot.location.path)) : located
    if (originalPath !== located) throw new TrashError('宿主与本地会话路径不一致')
    sizeOfDirectory(originalPath)
    const writer = await persistence?.open?.(snapshot?.header.id ?? path.basename(originalPath), 'write')
    let writerClosed = false
    try {
      const safeSource = paths.source(id, originalPath)
      const bytes = sizeOfDirectory(safeSource)
      const data = {
        sessionId: key,
        title: (info.title || displayTitle || id).slice(0, 300),
        workspace: accounting.memberships[0]?.title || snapshot?.header.cwd || '未分组',
        originalPath, deletedAt: new Date().toISOString(), bytes, accounting, phase: 'moving',
      }
      if (!existingId) fs.mkdirSync(item.dir, { mode: 0o700 })
      write(item, data)
      fs.renameSync(safeSource, item.payload)
      await writer?.close()
      writerClosed = true
      return await finishMove(key, item, data)
    } finally {
      if (!writerClosed) await writer?.close()
    }
  }

  async function restore(id) {
    const item = entry(id)
    const data = read(id, item)
    if (data.phase === 'purging') throw new TrashError('彻底删除已开始，无法恢复')
    const original = paths.source(id, data.originalPath, true)
    const payload = lstat(item.payload)
    if (payload) {
      if (lstat(original) || paths.locate(id)) throw new TrashError('原位置已有同 ID 会话')
      paths.guard(paths.trash, item.payload)
      sizeOfDirectory(item.payload)
      write(item, { ...data, phase: 'restoring' })
      fs.renameSync(item.payload, paths.restoreTarget(id, original))
    } else if (data.phase !== 'restoring' || !lstat(original)) {
      throw new TrashError('回收站日志目录缺失')
    }
    await services.restoreAccounting(id, data.accounting)
    fs.rmSync(paths.guard(paths.trash, item.dir), { recursive: true })
    return publicRow(data)
  }

  function purge(id) {
    const item = entry(id)
    const data = read(id, item)
    if (!['ready', 'purging'].includes(data.phase)) throw new TrashError('此会话还有待完成的操作')
    if (data.phase === 'ready') {
      paths.guard(paths.trash, item.payload)
      write(item, { ...data, phase: 'purging' })
    }
    if (lstat(item.payload)) fs.rmSync(paths.guard(paths.trash, item.payload), { recursive: true })
    fs.rmSync(paths.guard(paths.trash, item.dir), { recursive: true })
  }

  return {
    list: () => serial(list),
    move: (id, title) => serial(() => move(id, title)),
    restore: id => serial(() => restore(id)),
    purge: id => serial(() => purge(id)),
    clear: () => serial(() => {
      const rows = list()
      if (rows.some(row => !['ready', 'purging'].includes(row.phase))) {
        throw new TrashError('请先处理未完成的移入或恢复操作')
      }
      for (const row of rows) purge(row.sessionId)
    }),
  }
}
