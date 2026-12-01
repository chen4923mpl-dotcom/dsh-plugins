import { hostServices } from './host-services.js'
import { TrashError, sessionKey } from './files.js'
import { createTrash } from './trash.js'

export const name = 'session-delete'

export function apply(ctx) {
  ctx.inject(['connection', 'sessionPersistence', 'workspaceRegistry', 'storageDomain'], scope => {
    const services = hostServices(scope)
    const trash = createTrash(services)
    scope.connection.fetch.register({
      path: '/api/dsh-plugin-session-delete',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      async fetch(request) {
        const response = (body, status = 200) =>
          Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
        try {
          if (request.method === 'GET') return response({ items: await trash.list() })
          const origin = request.headers.get('origin')
          const site = request.headers.get('sec-fetch-site')
          const host = request.headers.get('host') ?? new URL(request.url).host
          let originMatches = !origin
          if (origin) {
            try {
              const parsed = new URL(origin)
              originMatches = (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.host === host
            } catch {
              originMatches = false
            }
          }
          if (!originMatches || (site && site !== 'same-origin' && site !== 'none')
            || request.headers.get('x-dsh-session-trash') !== '1'
            || request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
            return response({ error: '请求来源或格式不受支持' }, 403)
          }
          const args = await request.json().catch(() => null)
          if (!args || typeof args.action !== 'string') return response({ error: '请求无效' }, 400)
          if (args.action !== 'clear') sessionKey(args.sessionId)
          switch (args.action) {
            case 'inspect': return response(await services.describe(args.sessionId))
            case 'move': {
              if (args.confirmed !== true) break
              const title = typeof args.title === 'string' ? args.title : undefined
              return response({ item: await trash.move(args.sessionId, title) })
            }
            case 'restore': return response({ item: await trash.restore(args.sessionId) })
            case 'purge':
              if (args.acknowledged !== true) break
              await trash.purge(args.sessionId)
              return response({ ok: true })
            case 'clear':
              if (args.acknowledged !== true) break
              await trash.clear()
              return response({ ok: true })
          }
          return response({ error: '操作无效或尚未确认' }, 400)
        } catch (error) {
          if (!(error instanceof TrashError)) scope.logger.warn('会话回收站操作失败 %s', error)
          return response(
            { error: error instanceof TrashError ? error.message : '回收站操作失败，请查看宿主日志后重试' },
            error instanceof TrashError ? error.status : 500,
          )
        }
      },
    })
  })
}
