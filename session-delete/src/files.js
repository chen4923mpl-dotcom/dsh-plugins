import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ID = /^(?:session-)?[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

export class TrashError extends Error {
  constructor(message, status = 409) {
    super(message)
    this.status = status
  }
}

export function sessionKey(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw new TrashError('会话 ID 格式无效', 400)
  return id.replace(/^session-/i, '').toLowerCase()
}

export function variants(id) {
  const key = sessionKey(id)
  return [...new Set([id, key, `session-${key}`])]
}

export function lstat(file) {
  try {
    return fs.lstatSync(file)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

function directory(file, info) {
  if (!info?.isDirectory() || info.isSymbolicLink()) {
    throw new TrashError(`目录缺失或不安全：${file}`)
  }
}

export function sizeOfDirectory(dir) {
  let bytes = 0
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name)
    const info = fs.lstatSync(file)
    if (info.isDirectory()) bytes += sizeOfDirectory(file)
    else if (info.isFile() && info.nlink === 1) bytes += info.size
    else throw new TrashError(`会话目录含有链接或特殊文件：${file}`)
  }
  return bytes
}

export function createPaths(home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')) {
  const absoluteHome = path.resolve(home)
  const sessions = path.join(absoluteHome, 'sessions')
  const trash = path.join(absoluteHome, 'session-trash')

  function checkHome() {
    directory(absoluteHome, lstat(absoluteHome))
    if (fs.realpathSync(absoluteHome) !== absoluteHome) throw new TrashError('DSH_HOME 路径包含符号链接')
  }

  function guard(root, candidate, { missing = false, missingParents = false } = {}) {
    const absolute = path.resolve(candidate)
    const relative = path.relative(root, absolute)
    const parts = relative ? relative.split(path.sep) : []
    if (parts[0] === '..' || path.isAbsolute(relative) || (root !== sessions && root !== trash)) {
      throw new TrashError('路径超出会话存储范围', 400)
    }
    checkHome()
    let dir = root
    for (const part of ['', ...parts]) {
      dir = path.join(dir, part)
      const info = lstat(dir)
      if (!info && ((missing && dir === absolute) || missingParents)) return absolute
      directory(dir, info)
    }
    return absolute
  }

  function originalPath(id, candidate) {
    const absolute = path.resolve(candidate)
    const parts = path.relative(sessions, absolute).split(path.sep)
    if (parts.length !== 2 || parts[0].startsWith('.') || !variants(id).includes(parts[1])) {
      throw new TrashError('会话目录与原始路径记录不符', 400)
    }
    return absolute
  }

  function source(id, candidate, missing = false) {
    const absolute = originalPath(id, candidate)
    guard(sessions, sessions)
    return guard(sessions, absolute, { missing, missingParents: missing })
  }

  function restoreTarget(id, candidate) {
    const absolute = source(id, candidate, true)
    const project = path.dirname(absolute)
    if (!lstat(project)) fs.mkdirSync(project, { mode: 0o700 })
    return source(id, absolute, true)
  }

  function locate(id) {
    guard(sessions, sessions)
    const found = []
    for (const project of fs.readdirSync(sessions, { withFileTypes: true })) {
      if (!project.isDirectory() || project.name.startsWith('.')) continue
      for (const spelling of variants(id)) {
        const candidate = path.join(sessions, project.name, spelling)
        if (lstat(candidate)) found.push(source(id, candidate))
      }
    }
    if (found.length > 1) throw new TrashError('发现多个同 ID 会话目录，无法安全确定删除目标')
    return found[0]
  }

  function trashExists() {
    if (!lstat(absoluteHome)) return false
    checkHome()
    const root = lstat(trash)
    if (root) directory(trash, root)
    return Boolean(root)
  }

  return { sessions, trash, guard, source, originalPath, locate, restoreTarget, trashExists }
}
