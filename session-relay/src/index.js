import z from '@deepseek-ai/schemastery'
import { mountRelay } from './host.js'

export const name = 'session-relay'

export const Config = z.object({
  enabled: z.boolean().default(true).description('启用会话接力'),
  threshold: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(90).description('生成接力包的模型回复次数'),
  autoInject: z.boolean().default(true).description('在同一工作区的新会话自动导入'),
  retention: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(5).description('保留的接力包代数'),
})

export function apply(ctx, config) {
  const settings = Config(config ?? {})
  if (!settings.enabled) return
  ctx.inject(['sessions', 'sessionPersistence', 'agents', 'llm'], scope => mountRelay(scope, settings))
}
