import { useCallback, useEffect } from 'react'
import { create } from 'zustand'
import type { BotTargetKind, BotTargetOption } from '@luckylillia-dev/plugin-sdk/webui'
import { apiFetch } from '../utils/api'

interface Bucket {
  items: BotTargetOption[]
  partial: boolean
  loading: boolean
  loadedAt: number
  error?: string
}

interface TargetsState {
  guild: Bucket
  user: Bucket
}

interface TargetsApiPayload {
  items: BotTargetOption[]
  partial?: boolean
}

const emptyBucket = (): Bucket => ({ items: [], partial: false, loading: false, loadedAt: 0 })

const STALE_MS = 30_000
const inflight: Partial<Record<BotTargetKind, Promise<void>>> = {}

export const useTargetsStore = create<TargetsState>(() => ({
  guild: emptyBucket(),
  user: emptyBucket(),
}))

export async function loadBotTargets(kind: BotTargetKind, force = false): Promise<void> {
  const current = useTargetsStore.getState()[kind]
  if (!force && current.loadedAt > 0 && Date.now() - current.loadedAt < STALE_MS) return
  if (!force && inflight[kind]) return inflight[kind]

  useTargetsStore.setState(state => ({
    [kind]: { ...state[kind], loading: true, error: undefined },
  }))

  const endpoint = kind === 'guild' ? '/api/bots/guilds' : '/api/bots/users'
  const url = force ? `${endpoint}?refresh=1` : endpoint

  const task = (async () => {
    try {
      const res = await apiFetch<TargetsApiPayload>(url)
      if (res.success && res.data) {
        useTargetsStore.setState({
          [kind]: {
            items: Array.isArray(res.data.items) ? res.data.items : [],
            partial: !!res.data.partial,
            loading: false,
            loadedAt: Date.now(),
          },
        })
      } else {
        useTargetsStore.setState(state => ({
          [kind]: { ...state[kind], loading: false, error: res.message || '加载失败' },
        }))
      }
    } catch (error) {
      useTargetsStore.setState(state => ({
        [kind]: { ...state[kind], loading: false, error: (error as Error)?.message || '加载失败' },
      }))
    }
  })()

  inflight[kind] = task
  task.finally(() => {
    if (inflight[kind] === task) delete inflight[kind]
  })
  return task
}

export function normalizeTargetPlatform(platform: string): string {
  return platform === 'luckylillia' ? 'ntqq' : platform
}

export function normalizeTargetId(id: string): string {
  return id.startsWith('luckylillia:') ? `ntqq:${id.slice('luckylillia:'.length)}` : id
}

export function filterTargetItems(
  items: readonly BotTargetOption[],
  platforms?: readonly string[],
  bots?: readonly string[],
): BotTargetOption[] {
  const platformSet = platforms?.length
    ? new Set(platforms.map(value => normalizeTargetPlatform(value.trim())).filter(Boolean))
    : undefined
  const botSet = bots?.length
    ? new Set(bots.map(value => normalizeTargetId(value.trim())).filter(Boolean))
    : undefined
  if (!platformSet && !botSet) return [...items]
  return items.filter(item => {
    if (platformSet && !platformSet.has(normalizeTargetPlatform(item.platform))) return false
    if (botSet && !botSet.has(normalizeTargetId(item.botSid))) return false
    return true
  })
}

export function formatTargetLabel(item: Pick<BotTargetOption, 'id' | 'name' | 'remark'>): string {
  if (item.remark && item.name && item.remark !== item.name) return `${item.remark}（${item.name}）`
  return item.remark || item.name || item.id
}

export function findTargetMatch(
  items: readonly BotTargetOption[],
  rawId: string,
  platforms?: readonly string[],
): BotTargetOption | undefined {
  const normalized = normalizeTargetId(rawId.trim())
  if (!normalized) return undefined
  const platformSet = platforms?.length
    ? new Set(platforms.map(value => normalizeTargetPlatform(value.trim())).filter(Boolean))
    : undefined

  // Exact platform:id match first (ids themselves may contain colons, e.g. qqguild:123).
  const byPrefixed = items.find(item => `${normalizeTargetPlatform(item.platform)}:${item.id}` === normalized)
  if (byPrefixed) return byPrefixed

  // Fall back to bare id match, preferring items within the active platform filter.
  const candidates = items.filter(item => item.id === normalized)
  if (!candidates.length) return undefined
  if (platformSet) {
    const scoped = candidates.find(item => platformSet.has(normalizeTargetPlatform(item.platform)))
    if (scoped) return scoped
  }
  return candidates[0]
}

export function useBotTargets(
  kind: BotTargetKind,
  options?: { platforms?: readonly string[]; bots?: readonly string[]; enabled?: boolean },
) {
  const bucket = useTargetsStore(state => state[kind])
  const enabled = options?.enabled !== false

  useEffect(() => {
    if (enabled) void loadBotTargets(kind, false)
  }, [kind, enabled])

  const refresh = useCallback(() => loadBotTargets(kind, true), [kind])
  const items = filterTargetItems(bucket.items, options?.platforms, options?.bots)

  return {
    items,
    allItems: bucket.items,
    partial: bucket.partial,
    loading: bucket.loading,
    error: bucket.error,
    refresh,
  }
}
