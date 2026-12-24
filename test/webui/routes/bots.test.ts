import { Status } from '@satorijs/protocol'
import type { Context } from 'cordis'
import { describe, expect, it } from 'vitest'
import { createTestApp } from '../helpers/testApp'
import { createBotsRoutes } from '@/plugin/internal/service/webui/BE/routes/bots'

describe('GET /bots', () => {
  it('lists every account with whether it is online', async () => {
    const bots = [
      { sid: 'llonebot:10001', platform: 'llonebot', selfId: '10001', status: Status.ONLINE },
      { sid: 'qq:APPID', platform: 'qq', selfId: 'APPID', status: Status.RECONNECT, user: { id: 'APPID', name: 'Bot', avatar: 'https://a/b.png' } },
    ]
    const ctx = { get: (name: string) => (name === 'bots' ? bots : undefined) } as unknown as Context
    const body = await (await createTestApp(createBotsRoutes(ctx)).request('/bots')).json()
    expect(body).toEqual({
      success: true,
      data: [
        { sid: 'llonebot:10001', platform: 'llonebot', selfId: '10001', status: Status.ONLINE },
        { sid: 'qq:APPID', platform: 'qq', selfId: 'APPID', status: Status.RECONNECT, name: 'Bot', avatar: 'https://a/b.png' },
      ],
    })
  })

  it('has nothing to list before the bots service is up', async () => {
    const ctx = { get: () => undefined } as unknown as Context
    expect(await (await createTestApp(createBotsRoutes(ctx)).request('/bots')).json()).toEqual({ success: true, data: [] })
  })
})

describe('GET /bots/guilds and /bots/users', () => {
  it('forwards filters and refresh flag to botDirectory', async () => {
    const calls: unknown[] = []
    const directory = {
      list: async (kind: string, query: unknown) => {
        calls.push({ kind, query })
        return {
          items: [{ id: '100', name: '开发群', platform: 'ntqq', botSid: 'ntqq:10001', source: 'api' }],
          partial: false,
        }
      },
    }
    const ctx = { get: (name: string) => (name === 'botDirectory' ? directory : undefined) } as unknown as Context
    const app = createTestApp(createBotsRoutes(ctx))

    const guildRes = await (await app.request('/bots/guilds?platform=ntqq,qq&bot=ntqq:10001&q=开发&refresh=1')).json()
    expect(guildRes).toEqual({
      success: true,
      data: {
        items: [{ id: '100', name: '开发群', platform: 'ntqq', botSid: 'ntqq:10001', source: 'api' }],
        partial: false,
      },
    })
    expect(calls[0]).toEqual({
      kind: 'guild',
      query: { platforms: ['ntqq', 'qq'], bots: ['ntqq:10001'], q: '开发', refresh: true },
    })

    await app.request('/bots/users')
    expect(calls[1]).toEqual({
      kind: 'user',
      query: { platforms: undefined, bots: undefined, q: undefined, refresh: false },
    })
  })

  it('returns an empty list when botDirectory is unavailable', async () => {
    const ctx = { get: () => undefined } as unknown as Context
    const app = createTestApp(createBotsRoutes(ctx))
    expect(await (await app.request('/bots/guilds')).json()).toEqual({
      success: true,
      data: { items: [], partial: false },
    })
    expect(await (await app.request('/bots/users')).json()).toEqual({
      success: true,
      data: { items: [], partial: false },
    })
  })
})
