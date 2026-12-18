import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Context, type Fiber, type LoggerType, type Message } from 'cordis'
import TimerService from '@cordisjs/timer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LogRecord } from '@luckylillia-dev/plugin-sdk'
import PluginService from '@/plugin/host'

vi.mock('@/main/logFiles', () => ({ logFilename: () => 'test.log', pruneOldLogs: vi.fn(async () => []) }))
vi.mock('node:fs', async original => ({ ...await original<object>(), appendFile: vi.fn(), stat: vi.fn() }))

const { default: Log } = await import('@/main/log')

declare global {
  var __logsTest: LogRecord[] | undefined
}

const OWNERS: Record<string, LogRecord['plugin']> = {
  echo: { id: 'e1', name: '@demo/luckylillia-plugin-echo', title: 'Echo' },
  // A second entry of the same package
  echo2: { id: 'e2', name: '@demo/luckylillia-plugin-echo', title: 'Echo' },
  market: { id: 'm1', name: 'builtin:market', title: '插件市场' },
}

let ctx: Context
let exporter: InstanceType<typeof Log>
let sn = 0

/** A record as the exporter gets it; `owner` picks the entry plugins.logSource names */
function write(ts: number, content: string, options: { type?: LoggerType; owner?: string } = {}) {
  const fiber = options.owner ? new WeakRef({ owner: options.owner } as unknown as Fiber) : undefined
  exporter.export({ sn: ++sn, ts, name: options.owner ?? 'host', type: options.type ?? 'info', level: 2, args: [content], fiber } as Message)
}

const contents = (records: LogRecord[]) => records.map(record => record.content)

describe('ctx.logs', () => {
  beforeEach(async () => {
    ctx = new Context()
    // A fresh object each time, as PluginService.logSource gives
    ctx.provide('plugins', { logSource: (fiber: { owner: string }) => OWNERS[fiber.owner] && { ...OWNERS[fiber.owner] } })
    exporter = new Log(ctx)
    exporter.exportFile = false
    await vi.waitFor(() => expect(ctx.get('logs')).toBeDefined())
  })
  afterEach(async () => {
    await ctx.fiber.dispose()
  })

  it('returns what it keeps oldest first, at most 800', () => {
    write(1, 'a')
    write(2, 'b')
    write(3, 'c')
    expect(contents(ctx.logs.recent())).toEqual(['a', 'b', 'c'])
    expect(ctx.logs.recent()).toEqual(exporter.records)
    for (let i = 4; i <= 805; i++) write(i, String(i))
    const records = ctx.logs.recent()
    expect(records).toHaveLength(800)
    expect(records.map(record => record.timestamp)).toEqual(Array.from({ length: 800 }, (_, i) => i + 6))
  })

  it('picks a plugin by its entry id or its package name', () => {
    write(1, 'host')
    write(2, 'echo', { owner: 'echo' })
    write(3, 'echo2', { owner: 'echo2' })
    write(4, 'market', { owner: 'market' })
    expect(contents(ctx.logs.recent({ plugin: 'e1' }))).toEqual(['echo'])
    expect(contents(ctx.logs.recent({ plugin: 'e2' }))).toEqual(['echo2'])
    expect(contents(ctx.logs.recent({ plugin: '@demo/luckylillia-plugin-echo' }))).toEqual(['echo', 'echo2'])
    expect(contents(ctx.logs.recent({ plugin: 'builtin:market' }))).toEqual(['market'])
    expect(ctx.logs.recent({ plugin: 'host' })).toEqual([])
    expect(ctx.logs.recent({ plugin: 'Echo' })).toEqual([])
    expect(ctx.logs.recent({ plugin: 'e1' })[0].plugin).toEqual(OWNERS.echo)
  })

  it('picks levels', () => {
    write(1, 'd', { type: 'debug' })
    write(2, 'i', { type: 'info' })
    write(3, 'w', { type: 'warn' })
    write(4, 'e', { type: 'error' })
    expect(contents(ctx.logs.recent({ types: ['warn', 'error'] }))).toEqual(['w', 'e'])
    expect(contents(ctx.logs.recent({ types: ['debug'] }))).toEqual(['d'])
    expect(ctx.logs.recent({ types: [] })).toEqual([])
  })

  it('keeps only what came strictly after since', () => {
    write(10, 'a')
    write(20, 'b')
    write(20, 'c')
    write(30, 'd')
    expect(contents(ctx.logs.recent({ since: 20 }))).toEqual(['d'])
    expect(contents(ctx.logs.recent({ since: 19 }))).toEqual(['b', 'c', 'd'])
    expect(contents(ctx.logs.recent({ since: 0 }))).toEqual(['a', 'b', 'c', 'd'])
    expect(ctx.logs.recent({ since: 30 })).toEqual([])
  })

  it('limits to the newest, after the other filters, still oldest first', () => {
    write(1, 'e1', { type: 'error' })
    write(2, 'i1')
    write(3, 'e2', { type: 'error', owner: 'echo' })
    write(4, 'i2', { owner: 'echo' })
    write(5, 'e3', { type: 'error', owner: 'echo' })
    expect(contents(ctx.logs.recent({ limit: 2 }))).toEqual(['i2', 'e3'])
    expect(contents(ctx.logs.recent({ limit: 99 }))).toEqual(['e1', 'i1', 'e2', 'i2', 'e3'])
    expect(ctx.logs.recent({ limit: 0 })).toEqual([])
    expect(contents(ctx.logs.recent({ types: ['error'], limit: 2 }))).toEqual(['e2', 'e3'])
    expect(contents(ctx.logs.recent({ plugin: 'e1', types: ['error'], since: 1, limit: 1 }))).toEqual(['e3'])
  })

  it('hands out copies, to callers and to llob/log listeners alike', () => {
    ctx.on('llob/log', (record) => {
      record.content = 'changed by a listener'
      record.plugin!.title = 'changed by a listener'
    })
    write(1, 'echo', { owner: 'echo' })
    const first = ctx.logs.recent()
    expect(first[0]).toMatchObject({ content: 'echo', plugin: OWNERS.echo })
    first[0].content = 'changed'
    first[0].plugin!.title = 'changed'
    first.push({ ...first[0] })
    first.length = 0
    expect(ctx.logs.recent()).toEqual([expect.objectContaining({ content: 'echo', plugin: OWNERS.echo })])
    expect(ctx.logs.recent()).not.toBe(ctx.logs.recent())
  })
})

describe('ctx.logs on the host', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'llbot-logs-'))
  const fibers: Fiber[] = []
  afterEach(async () => {
    for (const fiber of fibers.splice(0).reverse()) await fiber.dispose()
    globalThis.__logsTest = undefined
    rmSync(tmp, { recursive: true, force: true })
  })

  it('is up without the WebUI and reaches a third-party plugin that injects logs', async () => {
    const root = path.join(tmp, 'plugins')
    mkdirSync(path.join(root, 'reader'), { recursive: true })
    writeFileSync(path.join(root, 'reader', 'package.json'), JSON.stringify({
      name: 'reader', version: '1.0.0', type: 'module', main: 'index.js',
      llbot: { service: { required: ['logs'] } },
    }))
    writeFileSync(path.join(root, 'reader', 'index.js'), [
      `export const inject = ['logs']`,
      `export function apply(ctx) {`,
      `  ctx.logger('reader').info('ready')`,
      `  globalThis.__logsTest = ctx.logs.recent({ plugin: 'reader' })`,
      `}`,
    ].join('\n'))
    // As main.ts starts the host, with no builtins at all: no WebUI
    ctx = new Context()
    for (const p of [Log, TimerService]) {
      const f = ctx.use(p)
      fibers.push(f)
      await f
    }
    const ps = ctx.use(PluginService, { file: path.join(tmp, 'plugins.json'), roots: [root], resolver: false, trust: true })
    fibers.push(ps)
    await ps
    expect(ctx.get('webuiServer')).toBeUndefined()
    const id = ctx.plugins.list().find(status => status.name === 'reader')!.id
    await ctx.plugins.enable(id, { trust: true })
    await expect.poll(() => ctx.plugins.get(id).state).toBe('active')
    expect(globalThis.__logsTest).toEqual([expect.objectContaining({ content: 'ready', source: 'reader', plugin: expect.objectContaining({ id, name: 'reader' }) })])
    expect(contents(ctx.logs.recent({ plugin: id }))).toEqual(['ready'])
    // llbot.service.required: the bot provides it, so there is no entry to point at
    expect(ctx.plugins.dependencies(id).dependencies).toEqual([{ name: 'logs', required: true, available: true, provider: undefined, candidates: [] }])
  })
})
