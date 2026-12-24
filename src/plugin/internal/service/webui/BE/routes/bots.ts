import { Context } from 'cordis'
import { Hono } from 'hono'
import type { BotTargetKind } from '@/universal/directory'

const splitList = (raw: string | undefined): string[] | undefined => {
  if (!raw) return undefined
  const list = raw.split(',').map(part => part.trim()).filter(Boolean)
  return list.length ? list : undefined
}

/** Part of the WebUI shell: the accounts plugins send through, and selectable guilds/users across them. */
export function createBotsRoutes(ctx: Context): Hono {
  const router = new Hono()

  router.get('/bots', (c) => {
    const bots = ctx.get('bots')
    const data = bots ? [...bots].map((bot) => {
      const user = (bot as { user?: { name?: string; avatar?: string } }).user
      return { sid: bot.sid, platform: bot.platform, selfId: bot.selfId, status: bot.status, name: user?.name, avatar: user?.avatar }
    }) : []
    return c.json({ success: true, data })
  })

  const listTargets = (kind: BotTargetKind) => async (c: { req: { query: (key: string) => string | undefined }; json: (body: unknown) => Response }) => {
    const directory = ctx.get('botDirectory')
    if (!directory) return c.json({ success: true, data: { items: [], partial: false } })
    const data = await directory.list(kind, {
      platforms: splitList(c.req.query('platform')),
      bots: splitList(c.req.query('bot')),
      q: c.req.query('q'),
      refresh: c.req.query('refresh') === '1' || c.req.query('refresh') === 'true',
    })
    return c.json({ success: true, data })
  }

  router.get('/bots/guilds', listTargets('guild'))
  router.get('/bots/users', listTargets('user'))

  return router
}
