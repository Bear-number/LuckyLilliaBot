import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { Context } from 'cordis'
import Http from '@cordisjs/http'
import TimerService from '@cordisjs/timer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerLegacyStdAliases } from '@/common/utils/http'
import * as ProxyPlugin from '@/plugin/internal/service/proxy'
import PluginService from '@/plugin/host'

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')

let ctx: Context | undefined
let server: Server | undefined
let tmpDir: string | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
  if (server) {
    await new Promise<void>(resolve => server!.close(() => resolve()))
    server = undefined
  }
  if (tmpDir) {
    rmSync(tmpDir, { recursive: true, force: true })
    tmpDir = undefined
  }
})

async function startServer(): Promise<string> {
  server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://127.0.0.1')
    if (url.pathname === '/v1/echo') {
      const chunks: Buffer[] = []
      req.on('data', c => chunks.push(c))
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          method: req.method,
          q: url.searchParams.get('q'),
          header: req.headers['x-custom'],
          body: Buffer.concat(chunks).toString('utf8'),
        }))
      })
      return
    }
    if (url.pathname === '/fail') {
      res.writeHead(422, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ reason: 'bad input' }))
      return
    }
    if (url.pathname === '/img') {
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment; filename="pic.png"',
      })
      res.end(PNG_1X1)
      return
    }
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('ok')
  })
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return `http://127.0.0.1:${port}`
}

describe('legacy http and timer compatibility aliases', () => {
  it('lets legacy plugins inject timer and use both ctx.timeout/interval and ctx.timer.*, scoped to their fiber', async () => {
    ctx = new Context()
    await ctx.use(TimerService)
    await ctx.use(Http)
    await registerLegacyStdAliases(ctx)

    let leaked = 0
    const disposed = ctx.use({
      name: 'legacy-disposed',
      inject: ['timer'],
      apply(c: any) {
        c.timeout(() => { leaked += 1 }, 25)
        c.timer.setTimeout(() => { leaked += 10 }, 25)
        c.interval(() => { leaked += 100 }, 15)
      },
    })
    await disposed
    await disposed.dispose()

    let fired = 0
    await ctx.use({
      name: 'legacy-live',
      inject: ['timer'],
      apply(c: any) {
        c.timeout(() => { fired += 1 }, 5)
        c.timer.setTimeout(() => { fired += 10 }, 5)
        c.use({ apply(child: any) { child.timeout(() => { fired += 100 }, 5) } })
      },
    })
    await ctx.use({
      name: 'modern-live',
      inject: ['std:timer'],
      apply(c) {
        c.timeout(() => { fired += 1000 }, 5)
      },
    })

    // A plugin injecting neither must still fail pointing at std:timer
    await expect(ctx.use({
      name: 'uninjected',
      apply(c) { c.timeout(() => {}, 5) },
    })).rejects.toThrow(/std:timer/)

    await vi.waitFor(() => expect(fired).toBe(1111))
    await new Promise(resolve => setTimeout(resolve, 40))
    expect(leaked).toBe(0)
  })

  it('bridges legacy ctx.http methods, baseURL, HttpError, file sniffing, and proxy queries onto std:http', async () => {
    const base = await startServer()
    ctx = new Context()
    await ctx.use(TimerService)
    await ctx.use(Http)
    await registerLegacyStdAliases(ctx)
    await ctx.use(ProxyPlugin, { proxyAgent: 'http://127.0.0.1:7890' })

    const http = (ctx as any).http
    const api = http.extend({ baseURL: `${base}/v1`, headers: { 'x-custom': 'yes' } })

    const got = await api.get('echo', { params: { q: 'hi' } })
    expect(got).toMatchObject({ method: 'GET', q: 'hi', header: 'yes' })

    const posted = await api.post('echo', { a: 1 })
    expect(posted).toMatchObject({ method: 'POST', header: 'yes', body: '{"a":1}' })

    const fetched = await http.fetch(`${base}/plain`)
    expect(await fetched.text()).toBe('ok')

    const streamRes = await http.request('GET', `${base}/plain`, { responseType: 'stream' })
    expect(streamRes.data).toBeInstanceOf(ReadableStream)
    await (streamRes.data as ReadableStream).cancel()

    await expect(http.get(`${base}/fail`)).rejects.toMatchObject({
      name: 'HttpError',
      response: { status: 422, data: { reason: 'bad input' } },
    })

    const file = await http.file(`${base}/img`)
    expect(file.type).toBe('image/png')
    expect(file.filename).toBe('pic.png')
    expect(Buffer.from(file.data)).toEqual(PNG_1X1)

    const dataFile = await http.file(`data:;base64,${PNG_1X1.toString('base64')}`)
    expect(dataFile.type).toBe('image/png')
    expect(Buffer.from(dataFile.data)).toEqual(PNG_1X1)

    // Proxy queries: external host gets proxy, localhost stays direct, explicit empty proxyAgent overrides
    expect(http.proxy('https://example.com/path')).toBe('http://127.0.0.1:7890')
    expect(http.proxy('http://127.0.0.1:8080/local')).toBe('')
    expect(http.proxy('https://example.com/path', { proxyAgent: '' })).toBe('')
  })

  it('logs a single deprecation warning when an external plugin injects legacy http or timer', async () => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'llbot-legacy-warn-'))
    const plugDir = path.join(tmpDir, 'plugins', 'legacy-demo')
    mkdirSync(plugDir, { recursive: true })
    writeFileSync(path.join(plugDir, 'package.json'), JSON.stringify({
      name: 'legacy-demo',
      version: '1.0.0',
      type: 'module',
      main: 'index.js',
      llbot: { service: { required: ['http', 'timer'] } },
    }))
    writeFileSync(path.join(plugDir, 'index.js'), [
      `export const inject = ['http', 'timer']`,
      `export function apply(ctx) {`,
      `  if (typeof ctx.http?.get !== 'function') throw new Error('missing ctx.http')`,
      `  const stop = ctx.timeout(() => {}, 1000)`,
      `  stop()`,
      `}`,
    ].join('\n'))

    ctx = new Context()
    const warnings: string[] = []
    ctx.logger.exporter({
      levels: { default: 2 },
      export(message) {
        if (message.type === 'warn') warnings.push(String(message.args[0]))
      },
    })
    await ctx.use(TimerService)
    await ctx.use(Http)
    await registerLegacyStdAliases(ctx)
    await ctx.use(PluginService, {
      file: path.join(tmpDir, 'plugins.json'),
      roots: [path.join(tmpDir, 'plugins')],
      resolver: false,
      trust: true,
    })

    const id = ctx.plugins.list().find(p => p.name === 'legacy-demo')!.id
    await ctx.plugins.enable(id, { trust: true })
    const st = ctx.plugins.get(id)
    expect(st).toMatchObject({ state: 'active', missingDeps: [] })
    expect(st.error).toBeUndefined()
    // Reloading the same plugin must not spam duplicate deprecation warnings
    await ctx.plugins.reload(id)
    expect(ctx.plugins.get(id).state).toBe('active')

    const deprecationWarns = warnings.filter(w => w.includes('legacy-demo') && w.includes('std:http') && w.includes('std:timer'))
    expect(deprecationWarns).toHaveLength(1)
  })
})
