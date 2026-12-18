import { createServer, IncomingHttpHeaders, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { Context } from 'cordis'
import Http, { HttpError } from '@cordisjs/http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { unload } from '@/universal/cordis'

interface Seen {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: string
}

const BINARY = Buffer.from([0, 1, 2, 3, 255])

let server: Server
let base: string
let seen: Seen[]
let ctx: Context

function leafCause(error: unknown): { code?: string; message?: string } {
  let cause = error as { code?: string; message?: string; cause?: unknown } | undefined
  while (cause?.cause) cause = cause.cause as typeof cause
  return cause ?? {}
}

beforeEach(async () => {
  seen = []
  server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', chunk => chunks.push(chunk))
    request.on('end', () => {
      seen.push({ method: request.method!, url: request.url!, headers: request.headers, body: Buffer.concat(chunks).toString() })
      const path = request.url!.split('?')[0]
      if (path === '/json') return response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end('{"a":1}')
      if (path === '/text') return response.writeHead(200, { 'content-type': 'text/plain' }).end('plain')
      if (path === '/bytes') return response.writeHead(200, { 'content-type': 'application/octet-stream' }).end(BINARY)
      if (path === '/missing') return response.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"no such thing"}')
      if (path === '/slow') return setTimeout(() => response.writeHead(200).end('late'), 2000)
      response.writeHead(200, { 'content-type': 'text/plain' }).end(`${request.method} ${request.url}`)
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  ctx = new Context()
  await ctx.use(Http)
})

afterEach(async () => {
  await unload(ctx, Http)
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
})

describe('std:http', () => {
  it('reads answers by their type, or as told', async () => {
    expect(await ctx.std.http.get(`${base}/json`)).toEqual({ a: 1 })
    expect(await ctx.std.http.get(`${base}/text`)).toBe('plain')
    const bytes = await ctx.std.http.get(`${base}/bytes`)
    expect(bytes).toBeInstanceOf(ArrayBuffer)
    expect(Buffer.from(bytes).equals(BINARY)).toBe(true)
    expect(await ctx.std.http.get(`${base}/json`, { responseType: 'text' })).toBe('{"a":1}')
    expect(await ctx.std.http.get(`${base}/text`, { responseType: 'arraybuffer' })).toBeInstanceOf(ArrayBuffer)
    expect((await ctx.std.http.head(`${base}/text`)).get('content-type')).toBe('text/plain')
    expect(await ctx.std.http.get('data:text/plain,a%20b', { responseType: 'text' })).toBe('a b')
    expect((await ctx.std.http(`${base}/missing`)).status).toBe(404)
  })

  it('sends data, query parameters, base URL and headers', async () => {
    const client = ctx.std.http.extend({ baseUrl: `${base}/api/`, headers: { 'x-a': '1', 'x-b': '1' } })
    expect(client.config).toMatchObject({ baseUrl: `${base}/api/`, headers: { 'x-a': '1', 'x-b': '1' } })
    await client.post('items', { name: '名' }, { params: { q: 'a b', skip: undefined, n: 2 } })
    await ctx.std.http.patch(`${base}/v1/models`, new URLSearchParams({ k: 'v' }))
    await ctx.std.http.delete(`${base}/gone`)
    expect(seen.map(({ method, url, body }) => ({ method, url, body }))).toEqual([
      { method: 'POST', url: '/api/items?q=a+b&n=2', body: '{"name":"名"}' },
      { method: 'PATCH', url: '/v1/models', body: 'k=v' },
      { method: 'DELETE', url: '/gone', body: '' },
    ])
    expect(seen[0].headers).toMatchObject({ 'content-type': 'application/json', 'x-a': '1', 'x-b': '1' })
  })

  it('throws HttpError for answers that are not 2xx and for no answer at all', async () => {
    const missing = await ctx.std.http.get(`${base}/missing`).catch(error => error)
    expect(HttpError.is(missing)).toBe(true)
    expect(missing).toMatchObject({ code: 'STATUS_ERROR' })
    expect(missing.response.status).toBe(404)

    const closed = createServer()
    await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve))
    const port = (closed.address() as AddressInfo).port
    await new Promise(resolve => closed.close(resolve))
    const offline = await ctx.std.http.get(`http://127.0.0.1:${port}/`).catch(error => error)
    expect(HttpError.is(offline)).toBe(true)
    expect(leafCause(offline).code).toBe('ECONNREFUSED')
  })

  it('gives up after the timeout, and keeps the caller abort as the cause', async () => {
    const timedOut = await ctx.std.http.get(`${base}/slow`, { timeout: 100 }).catch(error => error)
    expect(HttpError.is(timedOut)).toBe(true)
    expect(timedOut.code).toBe('TIMEOUT')
    const controller = new AbortController()
    const reason = new Error('mine')
    setTimeout(() => controller.abort(reason), 100)
    const aborted = await ctx.std.http.get(`${base}/slow`, { signal: controller.signal, timeout: 10_000 }).catch(error => error)
    expect(HttpError.is(aborted)).toBe(true)
    expect(aborted.cause).toBe(reason)
  })

  it('passes every request by http/fetch with the settings it goes by, and plain fetch() never', async () => {
    const calls: { url: string; config: Record<string, unknown> }[] = []
    ctx.on('http/fetch', (url, init, config, next) => {
      calls.push({ url: url.href, config })
      ;(init.headers as Headers).set('x-hooked', '1')
      return next()
    })
    await ctx.std.http.extend({ baseUrl: `${base}/api/`, headers: { 'x-a': '1' } }).get('one', { timeout: 5000 })
    await ctx.std.http(`${base}/two`, { headers: { 'x-b': '2' } })
    await fetch(`${base}/plain`)
    expect(calls.map(call => call.url)).toEqual([`${base}/api/one`, `${base}/two`])
    expect(calls[0].config).toMatchObject({ baseUrl: `${base}/api/`, headers: { 'x-a': '1' }, timeout: 5000 })
    expect(calls[1].config).toMatchObject({ headers: { 'x-b': '2' } })
    expect(seen.map(call => [call.url, call.headers['x-hooked']])).toEqual([['/api/one', '1'], ['/two', '1'], ['/plain', undefined]])
    expect(seen[0].headers['x-a']).toBe('1')
    expect(seen[1].headers['x-b']).toBe('2')
  })
})
