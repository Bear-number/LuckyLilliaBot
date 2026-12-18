import { Context } from 'cordis'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '@luckylillia-dev/plugin-sdk'
import BotsService from '@/universal/bots'
import SatoriAdapter from '@/plugin/internal/adapter/satori/adapter'
import type { QQOfficialApi } from '@/plugin/internal/protocol/qq-official/api'
import { officialInternal } from '@/plugin/internal/protocol/qq-official/internal'

const TOKEN = 'secret'
let ctx: Context
let getSingleMsg: ReturnType<typeof vi.fn>
let setGroupCard: ReturnType<typeof vi.fn>

beforeEach(async () => {
  ctx = new Context()
  getSingleMsg = vi.fn(async (...args: unknown[]) => ({ args }))
  setGroupCard = vi.fn(async () => ({}))
  const ntBot: Bot = {
    platform: 'ntqq', selfId: '123456', sid: 'ntqq:123456', status: 1,
    user: { id: '123456', name: 'TestBot' }, sendMessage: async () => [],
    // A native group next to a deprecated OneBot compatibility method, as the NTQQ plugin builds bot.internal
    internal: { messages: Object.freeze({ getSingleMsg }), setGroupCard },
  }
  await ctx.use(BotsService)
  await ctx.use({ inject: ['bots'], apply(ctx: Context) { ctx.bots.register(ntBot) } })
  await ctx.use(SatoriAdapter, { enable: true, host: '127.0.0.1', port: 0, token: TOKEN })
})
afterEach(async () => { await ctx.fiber.dispose() })

function request(path: string, init: RequestInit & { login?: boolean; token?: string } = {}) {
  const { login = true, token = TOKEN, ...rest } = init
  const { app } = (ctx.satori as unknown as { server: { app: Hono } }).server
  return app.fetch(new Request(`http://localhost/v1/internal/${path}`, {
    method: 'POST',
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...token ? { Authorization: `Bearer ${token}` } : {},
      ...login ? { 'Satori-Platform': 'ntqq', 'Satori-User-ID': '123456' } : {},
      ...rest.headers,
    },
  }))
}

describe('Satori internal API of the account', () => {
  it('calls a native method using the canonical NTQQ header', async () => {
    const response = await request('messages/getSingleMsg', {
      body: JSON.stringify([{ chatType: 2, peerUid: '987' }, '42']),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ args: [{ chatType: 2, peerUid: '987' }, '42'] })
    expect(getSingleMsg).toHaveBeenCalledExactlyOnceWith({ chatType: 2, peerUid: '987' }, '42')
  })

  it('rejects the obsolete llonebot header without calling the native method', async () => {
    const response = await request('messages/getSingleMsg', { headers: { 'Satori-Platform': 'llonebot' } })
    expect(response.status).toBe(403)
    expect(await response.text()).toBe('login not found')
    expect(getSingleMsg).not.toHaveBeenCalled()
  })

  it('takes group.method too, a lone object as the only argument and an empty body as none', async () => {
    expect(await (await request('messages.getSingleMsg', { body: JSON.stringify({ id: 1 }) })).json()).toEqual({ args: [{ id: 1 }] })
    expect(await (await request('messages/getSingleMsg')).json()).toEqual({ args: [] })
  })

  it('reaches only own methods of a group, never bot.internal root functions or inherited members', async () => {
    for (const path of ['setGroupCard', 'messages', 'messages/toString', 'messages/constructor', '__proto__/getSingleMsg',
      'constructor/name', 'messages/getSingleMsg/extra', 'missing/getSingleMsg']) {
      expect((await request(path)).status, path).toBe(404)
    }
    expect(setGroupCard).not.toHaveBeenCalled()
    expect(getSingleMsg).not.toHaveBeenCalled()
  })

  it('checks the token, the login, the method and the body', async () => {
    expect((await request('messages/getSingleMsg', { token: 'wrong' })).status).toBe(403)
    const noLogin = await request('messages/getSingleMsg', { login: false })
    expect([noLogin.status, await noLogin.text()]).toEqual([403, 'login not found'])
    expect((await request('messages/getSingleMsg', { method: 'GET' })).status).toBe(405)
    expect((await request('messages/getSingleMsg', { body: '{oops' })).status).toBe(400)
    getSingleMsg.mockRejectedValueOnce(new Error('peer not found'))
    const failed = await request('messages/getSingleMsg')
    expect([failed.status, await failed.text()]).toEqual([500, 'peer not found'])
  })

  it('routes qq bot group and guild internal calls while hiding deprecated root methods', async () => {
    const apiRequest = vi.fn(async (...args: unknown[]) => ({ args }))
    const qqBot: Bot = {
      platform: 'qq', selfId: 'app-1', sid: 'qq:app-1', status: 1,
      user: { id: 'app-1', name: 'QQBot' }, sendMessage: async () => [],
      internal: officialInternal({ request: apiRequest } as unknown as QQOfficialApi),
    }
    await ctx.use({ inject: ['bots'], apply(ctx: Context) { ctx.bots.register(qqBot) } })
    const qqHeaders = { 'Satori-Platform': 'qq', 'Satori-User-ID': 'app-1' }

    const groupRes = await request('group/getGroupInfo', { headers: qqHeaders, body: JSON.stringify(['G_OPENID']) })
    expect(groupRes.status).toBe(200)
    expect(apiRequest).toHaveBeenLastCalledWith('GET', '/v2/groups/G_OPENID/info', undefined, { params: undefined })

    const guildRes = await request('guild.sendMessage', { headers: qqHeaders, body: JSON.stringify(['CH_1', { content: 'hi' }]) })
    expect(guildRes.status).toBe(200)
    expect(apiRequest).toHaveBeenLastCalledWith('POST', '/channels/CH_1/messages', { content: 'hi' }, { params: undefined })

    expect((await request('getGroupInfo', { headers: qqHeaders, body: JSON.stringify(['G_OPENID']) })).status).toBe(404)
    expect((await request('sendGuildMessage', { headers: qqHeaders, body: JSON.stringify(['CH_1', { content: 'hi' }]) })).status).toBe(404)
  })
})

describe('ctx.satori.internal', () => {
  const extension = () => new Hono().basePath('/v1/internal/demo')
    .all('/:action', async c => c.json({ action: c.req.param('action'), method: c.req.method, body: await c.req.text(), user: c.req.header('Satori-User-ID') }))

  it('serves a plugin route under its name, any method, behind the token, until the plugin goes away', async () => {
    const plugin = ctx.use({ inject: ['satori'], apply: (ctx: Context) => { ctx.satori.internal('demo', extension()) } })
    await plugin
    expect(await (await request('demo/ping', { body: 'payload' })).json()).toEqual({ action: 'ping', method: 'POST', body: 'payload', user: '123456' })
    expect(await (await request('demo/ping', { method: 'GET', login: false })).json()).toMatchObject({ action: 'ping', method: 'GET' })
    expect((await request('demo/ping', { token: '' })).status).toBe(403)
    expect(() => ctx.satori.internal('demo', extension())).toThrow(/already mounted/)

    await plugin.dispose()
    expect((await request('demo/ping')).status).toBe(404)
  })

  it('refuses names that are not a single path segment', () => {
    for (const name of ['', 'a/b', '../x', '.hidden']) expect(() => ctx.satori.internal(name, extension()), name).toThrow(/invalid/)
  })
})
