import { Context } from 'cordis'
import type { LogRecord } from '@luckylillia-dev/plugin-sdk'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'

export function createLogsRoutes(ctx: Context): Hono {
  const router = new Hono()

  router.get('/logs/stream', async (c) => {
    return streamSSE(c, async (stream) => {
      stream.writeSSE({
        data: '{}',
        event: 'connected'
      })

      for (const record of ctx.logs.recent()) {
        stream.writeSSE({
          data: JSON.stringify(record)
        })
      }

      const dispose = ctx.on('llob/log', (record: LogRecord) => {
        stream.writeSSE({
          data: JSON.stringify(record)
        })
      })

      stream.onAbort(() => {
        dispose()
      })

      return new Promise((resolve) => {
        stream.onAbort(resolve)
      })
    })
  })

  return router
}
