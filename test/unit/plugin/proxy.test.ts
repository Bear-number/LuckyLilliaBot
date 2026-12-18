import { createServer as createHttpServer, Server } from 'node:http'
import { AddressInfo, connect, createServer, Socket } from 'node:net'
import { Context } from 'cordis'
import Http, { HttpError } from '@cordisjs/http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as Proxy from '@/plugin/internal/service/proxy'
import { proxySettings } from '@/plugin/internal/service/proxy/settings'
import { Registries } from '@/plugin/internal/tool/market/registry'
import { fetchThrough } from '@/common/utils/http'
import { unload } from '@/universal/cordis'
import { startConnectProxy } from '../examples/fakeAi'

let target: Server
let port: number
/** Only a proxy reaches it (they all tunnel to 127.0.0.1); going direct fails on the name */
let far: string
/** Reached directly: local, so the address set in the builtin proxy skips it */
let near: string
let hits: string[]
let ctx: Context

/** A SOCKS5 server without authentication, enough for CONNECT; like startConnectProxy, it ends at 127.0.0.1 */
async function startSocks5() {
  const targets: string[] = []
  const server = createServer((client: Socket) => {
    client.once('data', () => {
      client.write(Buffer.from([5, 0]))
      client.once('data', (request) => {
        let host: string
        let offset: number
        if (request[3] === 1) {
          host = [...request.subarray(4, 8)].join('.')
          offset = 8
        } else {
          host = request.subarray(5, 5 + request[4]).toString()
          offset = 5 + request[4]
        }
        const targetPort = request.readUInt16BE(offset)
        targets.push(`${host}:${targetPort}`)
        const upstream = connect(targetPort, '127.0.0.1', () => {
          client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
          upstream.pipe(client)
          client.pipe(upstream)
        })
        upstream.on('error', () => client.destroy())
      })
    })
    client.on('error', () => {})
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `socks5://127.0.0.1:${(server.address() as AddressInfo).port}`,
    targets,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

function causeChain(error: unknown): { code?: string; message?: string }[] {
  const chain: { code?: string; message?: string }[] = []
  for (let cause = error as { code?: string; message?: string; cause?: unknown } | undefined; cause; cause = cause.cause as typeof cause) {
    chain.push(cause)
  }
  return chain
}

const messagesOf = (error: unknown) => causeChain(error).map(item => item.message ?? '').join('\n')

const text = (url: string, config?: { proxyAgent?: string }) => ctx.std.http.get<string>(url, { responseType: 'text', ...config })

beforeEach(async () => {
  hits = []
  target = createHttpServer((request, response) => {
    hits.push(request.url!)
    response.writeHead(request.url === '/204' ? 204 : 200)
    response.end(request.url === '/204' ? undefined : 'hello')
  })
  await new Promise<void>(resolve => target.listen(0, '127.0.0.1', resolve))
  port = (target.address() as AddressInfo).port
  far = `http://far.invalid:${port}`
  near = `http://127.0.0.1:${port}`
  ctx = new Context()
  await ctx.use(Http)
})

afterEach(async () => {
  await unload(ctx, Proxy)
  await unload(ctx, Http)
  target.closeAllConnections()
  await new Promise(resolve => target.close(resolve))
})

describe('the builtin proxy', () => {
  it('applies its address to std:http, skipping local hosts and honoring requests going direct', async () => {
    const proxy = await startConnectProxy()
    try {
      const url = new URL(proxy.url)
      url.username = 'me'
      url.password = 'secret'
      await ctx.use(Proxy, { proxyAgent: url.href })
      expect(await text(`${far}/via`)).toBe('hello')
      expect(proxy.tunnels).toEqual([{ target: `far.invalid:${port}`, authorization: `Basic ${Buffer.from('me:secret').toString('base64')}` }])
      expect(await text(`${near}/local`)).toBe('hello')
      const direct = await text(`${far}/direct`, { proxyAgent: '' }).catch(error => error)
      expect(HttpError.is(direct)).toBe(true)
      const extended = await ctx.std.http.extend({ proxyAgent: '' }).get(`${far}/direct-extended`, { responseType: 'text' }).catch(error => error)
      expect(HttpError.is(extended)).toBe(true)
      await expect(fetch(`${far}/plain`)).rejects.toThrow()
      expect(proxy.tunnels).toHaveLength(1)
      expect(hits).toEqual(['/via', '/local'])
    } finally {
      await proxy.close()
    }
  })

  it('rejects malformed proxy addresses without falling back to a direct connection', async () => {
    const invalid = 'http://fixture:never-print@exa mple:9'
    await ctx.use(Proxy, { proxyAgent: invalid })
    const invalidConfig = await text(`${far}/bad`).catch(error => error)
    expect(messagesOf(invalidConfig)).toContain('Invalid proxy address')
    await unload(ctx, Proxy)
    await ctx.use(Proxy, { proxyAgent: 'http://fixture:%ZZ@127.0.0.1:9' })
    const badCredentials = await text(`${far}/bad`).catch(error => error)
    expect(messagesOf(badCredentials)).toContain('Invalid proxy address')
    await unload(ctx, Proxy)
    await ctx.use(Proxy, { proxyAgent: 'ftp://127.0.0.1:9' })
    const badScheme = await text(`${far}/bad`).catch(error => error)
    expect(messagesOf(badScheme)).toContain('Invalid proxy address')

    const perRequest = await text(`${far}/bad`, { proxyAgent: invalid }).catch(error => error)
    expect(perRequest).toBeInstanceOf(Error)
    const unsupported = await text(`${far}/bad`, { proxyAgent: 'ftp://127.0.0.1:9' }).catch(error => error)
    expect(unsupported.message).toContain('Cannot resolve proxy agent ftp:')
    expect(hits).toEqual([])
  })

  it('takes http, https and socks5 addresses, or none', () => {
    const issues = (proxyAgent: string) => proxySettings.check!(proxySettings.normalize!({ proxyAgent }), true)
    expect(issues('')).toEqual([])
    expect(issues(' http://127.0.0.1:7890 ')).toEqual([])
    expect(issues('socks5://user:pass@127.0.0.1:1080')).toEqual([])
    expect(issues('127.0.0.1:7890')).toEqual([{ path: ['proxyAgent'], message: '需以 http://、https:// 或 socks5:// 开头' }])
    expect(issues('ftp://127.0.0.1:21')).toEqual([{ path: ['proxyAgent'], message: '需以 http://、https:// 或 socks5:// 开头' }])
    expect(issues('http://exa mple:80')).toEqual([{ path: ['proxyAgent'], message: '代理地址格式无效' }])
  })

  it('tells local hosts', () => {
    const local = (url: string) => Proxy.isLocal(new URL(url))
    for (const url of ['http://localhost:11434', 'http://127.0.0.1', 'http://[::1]:80', 'http://10.1.2.3', 'http://172.16.0.1', 'http://192.168.1.10', 'http://app.localhost']) {
      expect(local(url), url).toBe(true)
    }
    for (const url of ['https://api.openai.com', 'http://172.32.0.1', 'http://8.8.8.8', 'http://192.169.0.1', 'http://10.example.com']) {
      expect(local(url), url).toBe(false)
    }
  })

  it('leaves std:http alone without an address', async () => {
    await ctx.use(Proxy, { proxyAgent: '' })
    expect(await text(`${near}/x`)).toBe('hello')
    const direct = await text(`${far}/x`).catch(error => error)
    expect(HttpError.is(direct)).toBe(true)
    expect(hits).toEqual(['/x'])
  })

  it('takes the address a request names, without itself having one', async () => {
    const proxy = await startConnectProxy()
    try {
      await ctx.use(Proxy, { proxyAgent: '' })
      const client = ctx.std.http.extend({ proxyAgent: proxy.url })
      expect(await client.get(`${far}/named`, { responseType: 'text' })).toBe('hello')
      // Named, it applies to local hosts too
      expect(await client.get(`${near}/named-local`, { responseType: 'text' })).toBe('hello')
      expect(proxy.tunnels.map(tunnel => tunnel.target)).toEqual([`far.invalid:${port}`, `127.0.0.1:${port}`])
      // An address no proxy can be made of fails the request instead of letting it go out directly
      const bad = await text(`${near}/bad`, { proxyAgent: 'nonsense' }).catch(error => error)
      expect(bad).toBeInstanceOf(Error)
      expect(hits).toEqual(['/named', '/named-local'])
    } finally {
      await proxy.close()
    }
  })

  it('goes through a socks5 proxy', async () => {
    const socks = await startSocks5()
    try {
      await ctx.use(Proxy, { proxyAgent: socks.url })
      expect(await text(`${far}/socks`)).toBe('hello')
      const client = ctx.std.http.extend({ proxyAgent: socks.url })
      expect(await client.get(`${far}/socks-explicit`, { responseType: 'text' })).toBe('hello')
      expect(socks.targets).toEqual([`far.invalid:${port}`, `far.invalid:${port}`])
    } finally {
      await socks.close()
    }
  })

  it('stops when switched off', async () => {
    const proxy = await startConnectProxy()
    try {
      await ctx.use(Proxy, { proxyAgent: proxy.url })
      expect(await text(`${far}/on`)).toBe('hello')
      await unload(ctx, Proxy)
      const off = await text(`${far}/off`).catch(error => error)
      expect(HttpError.is(off)).toBe(true)
      expect(proxy.tunnels).toHaveLength(1)
    } finally {
      await proxy.close()
    }
  })

  it('tests the address its settings page holds, saved or not, with the entry off too', async () => {
    const proxy = await startConnectProxy()
    try {
      const routes = Proxy.createProxyRoutes()
      const test = async (body: unknown) => {
        const response = await routes.request('/proxy/test', { method: 'POST', body: JSON.stringify(body) })
        return { status: response.status, ...await response.json() as { data?: any; message?: string } }
      }
      // Through the proxy even to a local address
      expect(await test({ url: `${near}/204`, proxyAgent: proxy.url })).toMatchObject({ status: 200, data: { ok: true, status: 204, proxy: proxy.url } })
      expect(await test({ url: `${far}/204`, proxyAgent: proxy.url })).toMatchObject({ data: { ok: true, status: 204 } })
      expect(proxy.tunnels.map(tunnel => tunnel.target)).toEqual([`127.0.0.1:${port}`, `far.invalid:${port}`])
      // No address: straight there
      expect(await test({ url: `${near}/204`, proxyAgent: '' })).toMatchObject({ data: { ok: true, status: 204, proxy: '' } })
      expect(proxy.tunnels).toHaveLength(2)
      const closed = new URL(near)
      closed.port = '9'
      expect(await test({ url: closed.href, proxyAgent: proxy.url })).toMatchObject({ data: { ok: false, error: expect.any(String) } })
      expect(await test({ url: 'ftp://x' })).toMatchObject({ status: 400 })
      expect(await test({ proxyAgent: '127.0.0.1:7890' })).toMatchObject({ status: 400, message: expect.stringContaining('http://') })
    } finally {
      await proxy.close()
    }
  })

  it('hints to check proxy settings without leaking credentials when a proxied request or registry check fails', async () => {
    const closed = createServer()
    await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve))
    const closedPort = (closed.address() as AddressInfo).port
    await new Promise(resolve => closed.close(resolve))

    await ctx.use(Proxy, { proxyAgent: `http://myuser:mysecret@127.0.0.1:${closedPort}` })

    const httpErr = await text(`${far}/fail`).catch(error => error)
    expect(httpErr).toMatchObject({ name: 'HttpError', code: 'ECONNREFUSED', proxy: `http://127.0.0.1:${closedPort}` })
    expect(httpErr.message).toContain(`（经代理 http://127.0.0.1:${closedPort}，请检查代理设置）`)
    expect(httpErr.message).not.toContain('myuser')
    expect(httpErr.message).not.toContain('mysecret')

    const registries = new Registries(
      ['https://mirror-a.invalid', 'https://mirror-b.invalid'],
      (url, init) => fetchThrough(ctx.std.http, url, init),
    )
    const regErr = await registries.packument('@luckylillia-dev/market').catch(error => error)
    expect(regErr.message).toBe(
      `package @luckylillia-dev/market: cannot reach https://mirror-a.invalid: ECONNREFUSED; `
      + `package @luckylillia-dev/market: cannot reach https://mirror-b.invalid: ECONNREFUSED`
      + `（经代理 http://127.0.0.1:${closedPort}，请检查代理设置）`,
    )

    // Direct failures (no proxy) do not tell the user to check proxy settings
    const directErr = await text(`${far}/direct`, { proxyAgent: '' }).catch(error => error)
    expect(messagesOf(directErr)).not.toContain('请检查代理设置')
  })
})
