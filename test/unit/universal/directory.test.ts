import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Status } from '@satorijs/protocol'
import { Context } from 'cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot, NeutralEvent } from '@luckylillia-dev/plugin-sdk'
import BotsService from '@/universal/bots'
import BotDirectoryService from '@/universal/directory'

const tempDirs: string[] = []
const contexts: Context[] = []

function makeTempFile() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'llbot-directory-'))
  tempDirs.push(dir)
  return path.join(dir, 'target-directory.json')
}

function makeBot(overrides: Partial<Bot> & { platform: string; selfId: string }): Bot {
  return {
    sid: `${overrides.platform}:${overrides.selfId}`,
    status: Status.ONLINE,
    features: [],
    sendMessage: async () => [],
    ...overrides,
  }
}

function makeEvent(overrides: Partial<NeutralEvent>): NeutralEvent {
  return {
    sn: 1,
    type: 'message-created',
    self_id: '10001',
    platform: 'ntqq',
    timestamp: Date.now(),
    ...overrides,
  }
}

afterEach(async () => {
  for (const ctx of contexts.splice(0)) {
    await ctx.fiber.dispose()
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('BotDirectoryService', () => {
  it('merges paginated protocol lists with passively observed targets and prefers API metadata', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.use(BotsService)
    await ctx.use(BotDirectoryService)

    const getGuildList = vi.fn(async (next?: string) => {
      if (!next) return { data: [{ id: '100', name: '开发群' }], next: 'p2' }
      return { data: [{ id: '200', name: '测试群' }] }
    })
    const getFriendList = vi.fn(async () => ({
      data: [
        { user: { id: '30001', name: 'Alice' }, nick: '小爱' },
        { user: { id: '30002', name: 'Bob' }, nick: 'Bob' },
      ],
    }))

    const ntqqBot = makeBot({ platform: 'ntqq', selfId: '10001', getGuildList, getFriendList })
    const qqOfficialBot = makeBot({ platform: 'qq', selfId: 'APP01' })
    ctx.bots.register(ntqqBot)
    ctx.bots.register(qqOfficialBot)

    // Passive observations: an official QQ group/user (no list API) and an NTQQ non-friend group member.
    await ctx.bots.dispatch(qqOfficialBot, makeEvent({
      platform: 'qq',
      self_id: 'APP01',
      guild: { id: 'GRP_OPENID_1', name: '官方群' },
      channel: { id: 'GRP_OPENID_1', type: 0 },
      user: { id: 'USR_OPENID_9', name: '官方用户' },
    }))
    await ctx.bots.dispatch(ntqqBot, makeEvent({
      platform: 'ntqq',
      self_id: '10001',
      guild: { id: '100' },
      channel: { id: '100', type: 0 },
      user: { id: '40009', name: '群友丙' },
      member: { nick: '群名片丙' },
    }))

    const guilds = await ctx.botDirectory.list('guild')
    expect(guilds.partial).toBe(false)
    expect(guilds.items).toEqual([
      { id: '100', name: '开发群', avatar: undefined, platform: 'ntqq', botSid: 'ntqq:10001', source: 'api' },
      { id: '200', name: '测试群', avatar: undefined, platform: 'ntqq', botSid: 'ntqq:10001', source: 'api' },
      { id: 'GRP_OPENID_1', name: '官方群', remark: undefined, avatar: undefined, platform: 'qq', botSid: 'qq:APP01', source: 'seen' },
    ])

    const users = await ctx.botDirectory.list('user')
    expect(users.items).toEqual([
      { id: '30001', name: 'Alice', remark: '小爱', avatar: undefined, platform: 'ntqq', botSid: 'ntqq:10001', source: 'api' },
      { id: '30002', name: 'Bob', remark: undefined, avatar: undefined, platform: 'ntqq', botSid: 'ntqq:10001', source: 'api' },
      { id: '40009', name: '群友丙', remark: '群名片丙', avatar: undefined, platform: 'ntqq', botSid: 'ntqq:10001', source: 'seen' },
      { id: 'USR_OPENID_9', name: '官方用户', remark: undefined, avatar: undefined, platform: 'qq', botSid: 'qq:APP01', source: 'seen' },
    ])

    // Platform and keyword filtering
    const qqOnly = await ctx.botDirectory.list('user', { platforms: ['qq'] })
    expect(qqOnly.items.map(item => item.id)).toEqual(['USR_OPENID_9'])
    const byRemark = await ctx.botDirectory.list('user', { q: '小爱' })
    expect(byRemark.items.map(item => item.id)).toEqual(['30001'])
  })

  it('caches protocol API calls, deduplicates concurrent calls, and supports force refresh', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.use(BotsService)
    await ctx.use(BotDirectoryService, { cacheTtl: 60_000 })

    let count = 0
    const getGuildList = vi.fn(async () => {
      count++
      await new Promise(resolve => setTimeout(resolve, 20))
      return { data: [{ id: '100', name: `群v${count}` }] }
    })

    ctx.bots.register(makeBot({ platform: 'ntqq', selfId: '10001', getGuildList }))

    const [a, b] = await Promise.all([ctx.botDirectory.list('guild'), ctx.botDirectory.list('guild')])
    expect(getGuildList).toHaveBeenCalledTimes(1)
    expect(a.items[0].name).toBe('群v1')
    expect(b.items[0].name).toBe('群v1')

    const cached = await ctx.botDirectory.list('guild')
    expect(getGuildList).toHaveBeenCalledTimes(1)
    expect(cached.items[0].name).toBe('群v1')

    const refreshed = await ctx.botDirectory.list('guild', { refresh: true })
    expect(getGuildList).toHaveBeenCalledTimes(2)
    expect(refreshed.items[0].name).toBe('群v2')
  })

  it('degrades gracefully with partial=true when one bot fails or times out', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.use(BotsService)
    await ctx.use(BotDirectoryService, { fetchTimeout: 50 })

    const failingBot = makeBot({
      platform: 'ntqq',
      selfId: '10001',
      getGuildList: async () => { throw new Error('network down') },
    })
    const healthyBot = makeBot({
      platform: 'discord',
      selfId: 'D1',
      getGuildList: async () => ({ data: [{ id: 'g-1', name: 'Discord Server' }] }),
    })
    ctx.bots.register(failingBot)
    ctx.bots.register(healthyBot)

    const result = await ctx.botDirectory.list('guild')
    expect(result.partial).toBe(true)
    expect(result.items).toHaveLength(1)
    expect(result.items[0].id).toBe('g-1')
  })

  it('persists passively observed targets on dispose and restores them on restart', async () => {
    const file = makeTempFile()

    const ctx1 = new Context()
    contexts.push(ctx1)
    await ctx1.use(BotsService)
    await ctx1.use(BotDirectoryService, { file })
    const bot = makeBot({ platform: 'telegram', selfId: 'tg1' })
    ctx1.bots.register(bot)
    await ctx1.bots.dispatch(bot, makeEvent({
      platform: 'telegram',
      self_id: 'tg1',
      guild: { id: '-1001234', name: 'TG Group' },
      channel: { id: '-1001234', type: 0 },
      user: { id: '777', name: 'Charlie' },
    }))
    await ctx1.fiber.dispose()
    contexts.pop()

    const ctx2 = new Context()
    contexts.push(ctx2)
    await ctx2.use(BotsService)
    await ctx2.use(BotDirectoryService, { file })

    const guilds = await ctx2.botDirectory.list('guild')
    const users = await ctx2.botDirectory.list('user')
    expect(guilds.items).toEqual([
      { id: '-1001234', name: 'TG Group', remark: undefined, avatar: undefined, platform: 'telegram', botSid: 'telegram:tg1', source: 'seen' },
    ])
    expect(users.items).toEqual([
      { id: '777', name: 'Charlie', remark: undefined, avatar: undefined, platform: 'telegram', botSid: 'telegram:tg1', source: 'seen' },
    ])
  })

  it('backfills missing guild and user names via getGuild/getUser with failure cooldown', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.use(BotsService)
    await ctx.use(BotDirectoryService)

    const getGuild = vi.fn(async (id: string) => {
      if (id === 'GRP_OK') return { id, name: '查到的群名' }
      throw new Error('403 no permission')
    })
    const bot = makeBot({ platform: 'qq', selfId: 'APP01', getGuild })
    ctx.bots.register(bot)

    await ctx.bots.dispatch(bot, makeEvent({
      platform: 'qq',
      self_id: 'APP01',
      guild: { id: 'GRP_OK' },
      channel: { id: 'GRP_OK', type: 0 },
    }))
    await ctx.bots.dispatch(bot, makeEvent({
      platform: 'qq',
      self_id: 'APP01',
      guild: { id: 'GRP_DENIED' },
      channel: { id: 'GRP_DENIED', type: 0 },
    }))

    const first = await ctx.botDirectory.list('guild')
    expect(first.items.find(item => item.id === 'GRP_OK')?.name).toBe('查到的群名')
    expect(first.items.find(item => item.id === 'GRP_DENIED')?.name).toBeUndefined()

    const callsAfterFirst = getGuild.mock.calls.length
    // Second list should not re-query either the resolved guild or the failed guild during cooldown
    await ctx.botDirectory.list('guild')
    expect(getGuild).toHaveBeenCalledTimes(callsAfterFirst)

    // Explicit refresh retries the failed guild once
    await ctx.botDirectory.list('guild', { refresh: true })
    expect(getGuild).toHaveBeenCalledTimes(callsAfterFirst + 1)
  })
})
