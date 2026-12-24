import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { Status } from '@satorijs/protocol'
import { Context, Service } from 'cordis'
import type { Bot, NeutralList, NeutralResource, Session } from '@luckylillia-dev/plugin-sdk'
import { normalizePlatform, normalizePlatformId } from '../common/platform'

export type BotTargetKind = 'guild' | 'user'

export interface BotTargetItem {
  id: string
  name?: string
  remark?: string
  avatar?: string
  platform: string
  botSid: string
  source: 'api' | 'seen'
}

export interface BotTargetQuery {
  platforms?: readonly string[]
  bots?: readonly string[]
  q?: string
  refresh?: boolean
}

export interface BotTargetListResult {
  items: BotTargetItem[]
  partial: boolean
}

export interface BotDirectoryOptions {
  /** Optional persistence path for passively observed guilds and users. */
  file?: string
  /** TTL for protocol API list responses in ms. Default 120s. */
  cacheTtl?: number
  /** Per-bot fetch timeout in ms. Default 4s. */
  fetchTimeout?: number
  /** Maximum pages fetched per bot. Default 10. */
  maxPages?: number
  /** Maximum items fetched per bot. Default 1000. */
  maxItemsPerBot?: number
  /** Maximum passively observed guilds retained. Default 500. */
  maxSeenGuilds?: number
  /** Maximum passively observed users retained. Default 2000. */
  maxSeenUsers?: number
}

interface SeenRecord {
  id: string
  name?: string
  remark?: string
  avatar?: string
  platform: string
  botSid: string
  seenAt: number
}

interface PersistedDirectory {
  version: 1
  guilds: SeenRecord[]
  users: SeenRecord[]
}

interface CacheEntry {
  items: BotTargetItem[]
  fetchedAt: number
}

const DEFAULT_CACHE_TTL = 120_000
const DEFAULT_FETCH_TIMEOUT = 4_000
const DEFAULT_LOOKUP_TIMEOUT = 2_500
const DEFAULT_LOOKUP_COOLDOWN = 10 * 60_000
const DEFAULT_MAX_ENRICH_PER_LIST = 10
const DEFAULT_MAX_PAGES = 10
const DEFAULT_MAX_ITEMS_PER_BOT = 1_000
const DEFAULT_MAX_SEEN_GUILDS = 500
const DEFAULT_MAX_SEEN_USERS = 2_000
const SAVE_DEBOUNCE_MS = 5_000

const cleanString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

const cleanId = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value.trim() || undefined
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

const canonicalSid = (bot: Pick<Bot, 'platform' | 'selfId' | 'sid'>): string =>
  `${normalizePlatform(bot.platform)}:${bot.selfId}`

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  if (ms <= 0) return promise
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    timer.unref?.()
    promise.then(
      value => { clearTimeout(timer); resolve(value) },
      error => { clearTimeout(timer); reject(error) },
    )
  })
}

async function collectPages(
  fetchPage: (next?: string) => Promise<NeutralList>,
  maxPages: number,
  maxItems: number,
): Promise<NeutralResource[]> {
  const results: NeutralResource[] = []
  let cursor: string | undefined
  const visited = new Set<string>()
  for (let page = 0; page < maxPages; page++) {
    const response = await fetchPage(cursor)
    const rows = Array.isArray(response?.data) ? response.data : []
    for (const row of rows) {
      results.push(row)
      if (results.length >= maxItems) return results
    }
    const next = cleanString(response?.next)
    if (!next || visited.has(next)) break
    visited.add(next)
    cursor = next
  }
  return results
}

function decodeGuildResource(raw: NeutralResource, platform: string, botSid: string): BotTargetItem | undefined {
  const id = cleanId(raw?.id)
  if (!id) return undefined
  return {
    id,
    name: cleanString(raw.name),
    avatar: cleanString(raw.avatar),
    platform,
    botSid,
    source: 'api',
  }
}

function decodeFriendResource(raw: NeutralResource, platform: string, botSid: string): BotTargetItem | undefined {
  const user = raw?.user && typeof raw.user === 'object' ? raw.user as NeutralResource : raw
  const id = cleanId(user?.id ?? raw?.id)
  if (!id) return undefined
  const name = cleanString(user?.name) ?? cleanString(raw?.name)
  const rawRemark = cleanString(raw?.nick) ?? cleanString(user?.nick)
  const remark = rawRemark && rawRemark !== name ? rawRemark : undefined
  return {
    id,
    name,
    remark,
    avatar: cleanString(user?.avatar) ?? cleanString(raw?.avatar),
    platform,
    botSid,
    source: 'api',
  }
}

/**
 * Aggregates selectable guilds and users across all registered bots by combining cached Satori
 * list calls with a bounded directory of targets passively observed from `bot/session` events.
 */
class BotDirectoryService extends Service {
  static inject = ['bots']

  private readonly seenGuilds = new Map<string, SeenRecord>()
  private readonly seenUsers = new Map<string, SeenRecord>()
  private readonly apiCache = new Map<string, CacheEntry>()
  private readonly inFlight = new Map<string, Promise<BotTargetItem[]>>()
  private readonly lookupCooldown = new Map<string, number>()
  private readonly lookupInFlight = new Map<string, Promise<void>>()
  private readonly file?: string
  private readonly cacheTtl: number
  private readonly fetchTimeout: number
  private readonly maxPages: number
  private readonly maxItemsPerBot: number
  private readonly maxSeenGuilds: number
  private readonly maxSeenUsers: number
  private saveTimer?: ReturnType<typeof setTimeout>
  private dirty = false

  constructor(ctx: Context, options: BotDirectoryOptions = {}) {
    super(ctx, 'botDirectory')
    this.file = options.file
    this.cacheTtl = options.cacheTtl ?? DEFAULT_CACHE_TTL
    this.fetchTimeout = options.fetchTimeout ?? DEFAULT_FETCH_TIMEOUT
    this.maxPages = options.maxPages ?? DEFAULT_MAX_PAGES
    this.maxItemsPerBot = options.maxItemsPerBot ?? DEFAULT_MAX_ITEMS_PER_BOT
    this.maxSeenGuilds = options.maxSeenGuilds ?? DEFAULT_MAX_SEEN_GUILDS
    this.maxSeenUsers = options.maxSeenUsers ?? DEFAULT_MAX_SEEN_USERS

    this.loadPersisted()

    ctx.on('bot/session', session => {
      this.observeSession(session)
    })

    ctx.on('bot/status', bot => {
      const sid = canonicalSid(bot)
      if (bot.status === Status.ONLINE) {
        this.apiCache.delete(`guild:${sid}`)
        this.apiCache.delete(`user:${sid}`)
      }
    })

    ctx.effect(() => () => {
      if (this.saveTimer) {
        clearTimeout(this.saveTimer)
        this.saveTimer = undefined
      }
      if (this.dirty) this.flushNow()
    })
  }

  observeSession(session: Session): void {
    const platform = normalizePlatform(session.platform)
    const botSid = `${platform}:${session.selfId}`
    const event = session.event
    const now = Date.now()

    if (!session.isDirect) {
      const guildId = cleanId(event.guild?.id ?? session.guildId ?? session.channelId)
      if (guildId) {
        const name = cleanString(event.guild?.name) ?? cleanString(event.channel?.name)
        const avatar = cleanString(event.guild?.avatar)
        this.recordSeen(this.seenGuilds, this.maxSeenGuilds, {
          id: guildId, name, avatar, platform, botSid, seenAt: now,
        })
        if (!name && !this.seenGuilds.get(`${platform}:${guildId}`)?.name) {
          void this.enrichOne('guild', session.bot, platform, botSid, guildId, false)
        }
      }
    }

    const user = event.member?.user ?? event.user
    const userId = cleanId(user?.id ?? session.userId)
    if (userId) {
      const name = cleanString(user?.name) ?? cleanString(user?.nick)
      const rawNick = cleanString(event.member?.nick) ?? (user?.name ? cleanString(user?.nick) : undefined)
      const remark = rawNick && rawNick !== name ? rawNick : undefined
      const avatar = cleanString(user?.avatar) ?? cleanString(event.member?.avatar)
      this.recordSeen(this.seenUsers, this.maxSeenUsers, {
        id: userId, name, remark, avatar, platform, botSid, seenAt: now,
      })
      if (!name && !this.seenUsers.get(`${platform}:${userId}`)?.name) {
        void this.enrichOne('user', session.bot, platform, botSid, userId, false)
      }
    }
  }

  async list(kind: BotTargetKind, query: BotTargetQuery = {}): Promise<BotTargetListResult> {
    const platformFilter = query.platforms?.length
      ? new Set(query.platforms.map(value => normalizePlatform(value.trim())).filter(Boolean))
      : undefined
    const botFilter = query.bots?.length
      ? new Set(query.bots.map(value => normalizePlatformId(value.trim())).filter(Boolean))
      : undefined

    const matchesScope = (platform: string, botSid: string) => {
      if (platformFilter && !platformFilter.has(platform)) return false
      if (botFilter && !botFilter.has(botSid)) return false
      return true
    }

    const bots = this.ctx.get('bots')
    const eligibleBots = bots
      ? [...bots].filter(bot => {
        const platform = normalizePlatform(bot.platform)
        const sid = canonicalSid(bot)
        return bot.status === Status.ONLINE && matchesScope(platform, sid)
      })
      : []

    let partial = false
    const merged = new Map<string, BotTargetItem>()

    const upsert = (item: BotTargetItem) => {
      const key = `${item.platform}:${item.id}`
      const existing = merged.get(key)
      if (!existing) {
        merged.set(key, item)
        return
      }
      const primary = existing.source === 'api' || item.source !== 'api' ? existing : item
      const secondary = primary === existing ? item : existing
      const name = primary.name ?? secondary.name
      const rawRemark = primary.remark ?? secondary.remark
      merged.set(key, {
        ...primary,
        name,
        remark: rawRemark && rawRemark !== name ? rawRemark : undefined,
        avatar: primary.avatar ?? secondary.avatar,
      })
    }

    const fetched = await Promise.all(eligibleBots.map(async bot => {
      const result = await this.fetchBotTargets(bot, kind, !!query.refresh)
      if (result.failed) partial = true
      return result.items
    }))

    for (const batch of fetched) {
      for (const item of batch) upsert(item)
    }

    const seenMap = kind === 'guild' ? this.seenGuilds : this.seenUsers
    // Iterate newest-first by reversing Map insertion order (recordSeen moves hits to the tail).
    const seenEntries = [...seenMap.values()].reverse()
    for (const record of seenEntries) {
      if (!matchesScope(record.platform, record.botSid)) continue
      upsert({
        id: record.id,
        name: record.name,
        remark: record.remark,
        avatar: record.avatar,
        platform: record.platform,
        botSid: record.botSid,
        source: 'seen',
      })
    }

    // Backfill names for unnamed targets when their online bot implements getGuild/getUser
    // (e.g. QQ official group events omit group_name, which GET /v2/groups/{id}/info can supply).
    const onlineBySid = new Map(eligibleBots.map(bot => [canonicalSid(bot), bot]))
    const toEnrich: Array<{ item: BotTargetItem; bot: Bot }> = []
    for (const item of merged.values()) {
      if (item.name) continue
      const bot = onlineBySid.get(item.botSid)
      if (!bot) continue
      toEnrich.push({ item, bot })
      if (toEnrich.length >= DEFAULT_MAX_ENRICH_PER_LIST) break
    }
    if (toEnrich.length) {
      await Promise.all(toEnrich.map(async ({ item, bot }) => {
        await this.enrichOne(kind, bot, item.platform, item.botSid, item.id, !!query.refresh)
        const updated = seenMap.get(`${item.platform}:${item.id}`)
        if (updated?.name) {
          upsert({
            ...item,
            name: updated.name,
            remark: item.remark ?? updated.remark,
            avatar: item.avatar ?? updated.avatar,
          })
        }
      }))
    }

    let items = [...merged.values()]
    const keyword = cleanString(query.q)?.toLowerCase()
    if (keyword) {
      items = items.filter(item =>
        item.id.toLowerCase().includes(keyword)
        || item.name?.toLowerCase().includes(keyword)
        || item.remark?.toLowerCase().includes(keyword)
        || `${item.platform}:${item.id}`.toLowerCase().includes(keyword),
      )
    }

    items.sort((a, b) => {
      if (a.source !== b.source) return a.source === 'api' ? -1 : 1
      const aNamed = a.name || a.remark ? 0 : 1
      const bNamed = b.name || b.remark ? 0 : 1
      if (aNamed !== bNamed) return aNamed - bNamed
      return a.id.localeCompare(b.id)
    })

    return { items, partial }
  }

  private async fetchBotTargets(bot: Bot, kind: BotTargetKind, refresh: boolean): Promise<{ items: BotTargetItem[]; failed: boolean }> {
    const fetcher = kind === 'guild' ? bot.getGuildList : bot.getFriendList
    if (typeof fetcher !== 'function') return { items: [], failed: false }

    const platform = normalizePlatform(bot.platform)
    const sid = canonicalSid(bot)
    const key = `${kind}:${sid}`
    const cached = this.apiCache.get(key)
    if (!refresh && cached && Date.now() - cached.fetchedAt < this.cacheTtl) {
      return { items: cached.items, failed: false }
    }

    let pending = this.inFlight.get(key)
    if (!pending) {
      pending = (async () => {
        const rawList = await withTimeout(
          collectPages(next => fetcher.call(bot, next), this.maxPages, this.maxItemsPerBot),
          this.fetchTimeout,
        )
        const items: BotTargetItem[] = []
        for (const raw of rawList) {
          const decoded = kind === 'guild'
            ? decodeGuildResource(raw, platform, sid)
            : decodeFriendResource(raw, platform, sid)
          if (decoded) items.push(decoded)
        }
        this.apiCache.set(key, { items, fetchedAt: Date.now() })
        return items
      })()
      this.inFlight.set(key, pending)
      pending.finally(() => {
        if (this.inFlight.get(key) === pending) this.inFlight.delete(key)
      }).catch(() => {})
    }

    try {
      return { items: await pending, failed: false }
    } catch {
      return { items: cached?.items ?? [], failed: true }
    }
  }

  private async enrichOne(
    kind: BotTargetKind,
    bot: Bot,
    platform: string,
    botSid: string,
    id: string,
    force: boolean,
  ): Promise<void> {
    const fetcher = kind === 'guild' ? bot.getGuild : bot.getUser
    if (typeof fetcher !== 'function' || bot.status !== Status.ONLINE) return

    const key = `${kind}:${platform}:${id}`
    const cooldownUntil = this.lookupCooldown.get(key)
    if (!force && cooldownUntil && Date.now() < cooldownUntil) return

    let pending = this.lookupInFlight.get(key)
    if (!pending) {
      pending = (async () => {
        try {
          const info = await withTimeout(fetcher.call(bot, id), Math.min(this.fetchTimeout, DEFAULT_LOOKUP_TIMEOUT))
          const name = cleanString(info?.name) ?? cleanString(info?.nick)
          const avatar = cleanString(info?.avatar)
          if (name && name !== id) {
            const store = kind === 'guild' ? this.seenGuilds : this.seenUsers
            const limit = kind === 'guild' ? this.maxSeenGuilds : this.maxSeenUsers
            const existing = store.get(`${platform}:${id}`)
            this.recordSeen(store, limit, {
              id,
              name,
              remark: existing?.remark,
              avatar: avatar ?? existing?.avatar,
              platform,
              botSid,
              seenAt: existing?.seenAt ?? Date.now(),
            })
            this.lookupCooldown.delete(key)
          } else {
            this.lookupCooldown.set(key, Date.now() + DEFAULT_LOOKUP_COOLDOWN)
          }
        } catch {
          this.lookupCooldown.set(key, Date.now() + DEFAULT_LOOKUP_COOLDOWN)
        }
      })()
      this.lookupInFlight.set(key, pending)
      pending.finally(() => {
        if (this.lookupInFlight.get(key) === pending) this.lookupInFlight.delete(key)
      }).catch(() => {})
    }
    await pending
  }

  private recordSeen(store: Map<string, SeenRecord>, limit: number, incoming: SeenRecord): void {
    const key = `${incoming.platform}:${incoming.id}`
    const previous = store.get(key)
    const name = incoming.name ?? previous?.name
    const rawRemark = incoming.remark ?? previous?.remark
    const remark = rawRemark && rawRemark !== name ? rawRemark : undefined
    const avatar = incoming.avatar ?? previous?.avatar

    const changed = !previous
      || previous.name !== name
      || previous.remark !== remark
      || previous.avatar !== avatar
      || previous.botSid !== incoming.botSid

    const next: SeenRecord = {
      id: incoming.id,
      name,
      remark,
      avatar,
      platform: incoming.platform,
      botSid: incoming.botSid,
      seenAt: incoming.seenAt,
    }
    if (previous) store.delete(key)
    store.set(key, next)
    while (store.size > limit) {
      const oldest = store.keys().next().value
      if (oldest === undefined) break
      store.delete(oldest)
    }

    if (changed && this.file) this.scheduleSave()
  }

  private scheduleSave(): void {
    this.dirty = true
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined
      if (this.dirty) this.flushNow()
    }, SAVE_DEBOUNCE_MS)
    this.saveTimer.unref?.()
  }

  private loadPersisted(): void {
    if (!this.file || !existsSync(this.file)) return
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<PersistedDirectory>
      if (parsed.version !== 1) return
      const restore = (rows: unknown, target: Map<string, SeenRecord>, limit: number) => {
        if (!Array.isArray(rows)) return
        for (const row of rows.slice(-limit)) {
          if (!row || typeof row !== 'object') continue
          const rec = row as Partial<SeenRecord>
          const id = cleanId(rec.id)
          const platform = cleanString(rec.platform)
          if (!id || !platform) continue
          const normalizedPlatform = normalizePlatform(platform)
          const botSid = cleanString(rec.botSid) ? normalizePlatformId(cleanString(rec.botSid)!) : normalizedPlatform
          const name = cleanString(rec.name)
          const rawRemark = cleanString(rec.remark)
          target.set(`${normalizedPlatform}:${id}`, {
            id,
            name,
            remark: rawRemark && rawRemark !== name ? rawRemark : undefined,
            avatar: cleanString(rec.avatar),
            platform: normalizedPlatform,
            botSid,
            seenAt: typeof rec.seenAt === 'number' && Number.isFinite(rec.seenAt) ? rec.seenAt : 0,
          })
        }
      }
      restore(parsed.guilds, this.seenGuilds, this.maxSeenGuilds)
      restore(parsed.users, this.seenUsers, this.maxSeenUsers)
    } catch {
      // Ignore corrupt cache files; passive observations will rebuild them.
    }
  }

  private flushNow(): void {
    if (!this.file) return
    this.dirty = false
    const payload: PersistedDirectory = {
      version: 1,
      guilds: [...this.seenGuilds.values()],
      users: [...this.seenUsers.values()],
    }
    const temporary = `${this.file}.${process.pid}.${Date.now()}.tmp`
    try {
      mkdirSync(path.dirname(this.file), { recursive: true })
      writeFileSync(temporary, JSON.stringify(payload), 'utf8')
      renameSync(temporary, this.file)
    } catch {
      try { rmSync(temporary, { force: true }) } catch {}
    }
  }
}

declare module 'cordis' {
  interface Context {
    botDirectory: BotDirectoryService
  }
}

export default BotDirectoryService
