import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import h from '@satorijs/element'
import { Channel } from '@satorijs/protocol'
import { Context } from 'cordis'
import type { Feature, NeutralEvent, NeutralResource, SendOptions } from '@luckylillia-dev/plugin-sdk'
import type {
  MessageOptions, SentMessage, TestApp as TestAppApi, TestBot as TestBotApi, TestBotOptions,
} from '../../packages/plugin-sdk/src/testing'
import BotsService from './bots'
import { CommandService, DEFAULT_SETTINGS, type CommandSettings } from './commands'
import { unload } from './cordis'
import TimerService from '@cordisjs/timer'
import Http from '@cordisjs/http'
import { ToolService } from './tools'

// @luckylillia-dev/plugin-sdk/testing (bundled by packages/plugin-sdk/scripts/build-testing.mjs): the neutral layer as
// the bot runs it, with a bot that only records what it is asked to send

class TestBot implements TestBotApi {
  readonly platform: string
  readonly selfId: string
  readonly sid: string
  readonly status = 1
  readonly features: readonly Feature[]
  readonly user: { id: string; name: string }
  readonly internal?: Record<string, (...args: any[]) => Promise<any>>
  readonly sent: SentMessage[] = []
  private sn = 0

  constructor(private readonly ctx: Context, options: TestBotOptions) {
    this.platform = options.platform ?? 'test'
    this.selfId = options.selfId ?? 'bot'
    this.sid = `${this.platform}:${this.selfId}`
    this.features = options.features ?? []
    this.user = { id: this.selfId, name: 'Bot' }
    this.internal = options.internal
  }

  async sendMessage(channelId: string, content: h.Fragment, options?: SendOptions): Promise<NeutralResource[]> {
    const elements = await this.ctx.bots.beforeSend(this, channelId, h.normalize(content), options)
    if (!elements.length) return []
    const markup = elements.join('')
    this.sent.push({ channelId, content: markup })
    return [{ id: `sent-${this.sent.length}`, content: markup, channel: { id: channelId } }]
  }

  async receive(content: string, options: MessageOptions = {}): Promise<string[]> {
    const before = this.sent.length
    const userId = options.userId ?? 'user'
    const user = { id: userId, name: options.name }
    const guildId = options.guildId
    await this.ctx.bots.dispatch(this, this.event('message-created', {
      user,
      channel: { id: options.channelId ?? guildId ?? `private:${userId}`, type: guildId ? Channel.Type.TEXT : Channel.Type.DIRECT },
      ...guildId ? { guild: { id: guildId }, member: { user } } : {},
      message: { id: `message-${this.sn + 1}`, content },
      ...options.event,
    }))
    return this.sent.slice(before).map(message => message.content)
  }

  async emit(type: string, data: Partial<NeutralEvent> = {}) {
    await this.ctx.bots.dispatch(this, this.event(type, data))
  }

  private event(type: string, data: Partial<NeutralEvent>): NeutralEvent {
    return { sn: ++this.sn, type, self_id: this.selfId, platform: this.platform, timestamp: Date.now(), ...data }
  }
}

export async function createTestApp(): Promise<TestAppApi> {
  const ctx = new Context()
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'luckylillia-test-'))
  // What PluginService gives entries; here every plugin shares the one directory
  ctx.reflect.accessor('storage', {
    get: () => ({
      dir: async (scope: string = 'global', bot?: string | { sid: string }) => {
        const sid = typeof bot === 'string' ? bot : bot?.sid
        const dir = path.join(dataDir, scope === 'bot' && sid ? path.join('bots', sid.replace(':', '+')) : scope)
        mkdirSync(dir, { recursive: true })
        return dir
      },
    }),
  })
  // As the bot mounts it: std:timer
  const timers = ctx.use(TimerService)
  await timers
  await ctx.use(Http)
  await ctx.use(BotsService)
  const settings: { current: CommandSettings } = { current: {
    ...DEFAULT_SETTINGS, prefixes: [...DEFAULT_SETTINGS.prefixes], owners: [], aliases: [], permissions: [],
  } }
  await ctx.use(CommandService, settings)
  await ctx.use(ToolService)
  return {
    ctx,
    commands: settings.current,
    dataDir,
    bot(options: TestBotOptions = {}) {
      const bot = new TestBot(ctx, options)
      ctx.bots.register(bot)
      return bot
    },
    async dispose() {
      await unload(ctx, ToolService)
      await unload(ctx, CommandService)
      await unload(ctx, BotsService)
      await unload(ctx, Http)
      await timers.dispose()
      rmSync(dataDir, { recursive: true, force: true })
    },
  }
}
