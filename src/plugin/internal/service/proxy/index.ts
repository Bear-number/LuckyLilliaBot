import { Context } from 'cordis'
import { Hono } from 'hono'
import { HttpError } from '@cordisjs/http'
import { fetch as undiciFetch, ProxyAgent } from 'undici'
import { proxyUrlProblem, ProxySchema, type ProxySettings } from './settings'

/** Answers 204 when it is reachable: the usual test that a proxy gets out */
export const DEFAULT_TEST_URL = 'https://www.google.com/generate_204'

/** Loopback and private-network hosts: a proxy elsewhere cannot reach them, so the address set here skips them */
export function isLocal(url: URL): boolean {
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') return true
  const ip = host.split('.').map(Number)
  if (ip.length !== 4 || ip.some(part => !Number.isInteger(part))) return false
  const [a, b] = ip
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 169 && b === 254)
}

function withoutPassword(url: string): string {
  const parsed = new URL(url)
  if (parsed.password) parsed.password = '***'
  return parsed.href.replace(/\/$/, '')
}

/** "fetch failed" says nothing: the reason is down its cause chain (ECONNREFUSED, a refused CONNECT...) */
function reasonOf(error: unknown): string {
  const messages: string[] = []
  for (let cause = error as { message?: string; code?: string; cause?: unknown } | undefined; cause; cause = cause.cause as typeof cause) {
    const text = cause.code && !cause.message?.includes(cause.code) ? `${cause.message} (${cause.code})` : cause.message
    if (text) messages.push(text)
  }
  return messages.at(-1) ?? String(error)
}

/**
 * The settings page's test, with the address its form holds, saved or not. It sets up that proxy itself rather
 * than going through the entry, so an address can be tried before the entry is switched on, and a local test
 * address goes through it too.
 */
export function createProxyRoutes(): Hono {
  const routes = new Hono()
  routes.post('/proxy/test', async (c) => {
    const body = await c.req.json().catch(() => ({})) as { url?: unknown; proxyAgent?: unknown }
    const target = typeof body.url === 'string' && body.url.trim() ? body.url.trim() : DEFAULT_TEST_URL
    if (!/^https?:\/\//.test(target)) return c.json({ success: false, message: '测试地址需以 http:// 或 https:// 开头' }, 400)
    const address = typeof body.proxyAgent === 'string' ? body.proxyAgent.trim() : ''
    const problem = proxyUrlProblem(address)
    if (problem) return c.json({ success: false, message: problem === '代理地址格式无效' ? problem : `代理地址${problem}` }, 400)
    const agent = address ? new ProxyAgent(address) : undefined
    const proxy = address ? withoutPassword(address) : ''
    const started = Date.now()
    try {
      // Use undici's own fetch: Node's built-in fetch may carry an older undici that rejects this dispatcher.
      const response = await undiciFetch(target, { redirect: 'manual', signal: AbortSignal.timeout(15_000), dispatcher: agent })
      await response.body?.cancel()
      return c.json({ success: true, data: { ok: true, status: response.status, latency: Date.now() - started, proxy } })
    } catch (e) {
      return c.json({ success: true, data: { ok: false, error: reasonOf(e), latency: Date.now() - started, proxy } })
    } finally {
      agent?.close().catch(() => {})
    }
  })
  return routes
}

/** The standby part of builtin:proxy: the settings page tries an address before the entry is switched on */
export const ProxyTestRoutes = {
  name: 'webui-proxy-routes',
  inject: ['webuiServer'],
  apply(ctx: Context) {
    ctx.webuiServer.route('/api/proxy', new Hono().route('/api', createProxyRoutes()))
  },
}

export const name = 'proxy'
export const Config = ProxySchema
export const inject = ['std:http']

function safeProxyOrigin(raw: string): string {
  try {
    const parsed = new URL(raw)
    return `${parsed.protocol}//${parsed.host}`
  } catch {
    return ''
  }
}

function leafCause(error: unknown): { code?: string; message?: string } {
  let cause = error as { message?: string; code?: string; cause?: unknown } | undefined
  while (cause?.cause) cause = cause.cause as typeof cause
  return cause ?? {}
}

/**
 * Puts a proxy into the requests of `ctx.std.http`: the one a request names (`proxyAgent`, `''` for none), else the
 * address set here. Plain fetch() never passes here, so the bot's own connections stay direct. undici's ProxyAgent
 * covers http, https and socks5 proxies; one per address, so connections to a proxy are reused.
 */
export function apply(ctx: Context, config: ProxySettings) {
  const agents = new Map<string, ProxyAgent>()
  const addressOf = (address: string): string => {
    if (!address) return ''
    // Never expose a credential-bearing URL in validation errors.
    if (typeof address !== 'string' || proxyUrlProblem(address)) throw new Error('Invalid proxy address')
    try {
      const parsed = new URL(address)
      decodeURIComponent(parsed.username)
      decodeURIComponent(parsed.password)
    } catch { throw new Error('Invalid proxy address') }
    return address
  }
  const agentOf = (address: string) => {
    let agent = agents.get(address)
    if (!agent) agents.set(address, agent = new ctx.std.http.undici.ProxyAgent(address))
    return agent
  }
  ctx.effect(() => () => {
    for (const agent of agents.values()) agent.close().catch(() => {})
    agents.clear()
  })

  // Requests naming their own proxyAgent are resolved by @cordisjs/http; registering the extra schemes allows
  // socks5 proxies there too.
  ctx.std.http.proxy(['socks5', 'socks', 'socks5h'], url => agentOf(url.href))

  const toHttpUrl = (raw: URL | string): URL => {
    const parsed = raw instanceof URL ? new URL(raw.href) : new URL(String(raw))
    if (parsed.protocol === 'wss:') parsed.protocol = 'https:'
    else if (parsed.protocol === 'ws:') parsed.protocol = 'http:'
    return parsed
  }

  ctx.on('http/proxy' as never, ((url: URL | string, out?: { url?: string }, http?: { proxyAgent?: string }) => {
    const httpUrl = toHttpUrl(url)
    const raw = http?.proxyAgent !== undefined ? http.proxyAgent : (isLocal(httpUrl) ? '' : config.proxyAgent)
    const addr = addressOf(raw)
    if (out && typeof out === 'object') out.url = addr
    return addr
  }) as never)

  ctx.on('http/fetch-init' as never, ((url: URL | string, init: { dispatcher?: unknown }, http?: { proxyAgent?: string }) => {
    const httpUrl = toHttpUrl(url)
    if (http?.proxyAgent !== undefined || isLocal(httpUrl)) return
    const addr = addressOf(config.proxyAgent)
    if (addr) init.dispatcher = agentOf(addr)
  }) as never)

  ctx.on('http/websocket' as never, ((url: URL, init: { dispatcher?: unknown }, http: { proxyAgent?: string }, next: () => WebSocket) => {
    const httpUrl = toHttpUrl(url)
    if (http?.proxyAgent === undefined && !isLocal(httpUrl)) {
      const addr = addressOf(config.proxyAgent)
      if (addr) init.dispatcher = agentOf(addr)
    }
    return next()
  }) as never)

  ctx.on('http/fetch', async (url, init, http, next) => {
    if (init.body instanceof FormData) {
      const headers = init.headers instanceof Headers ? init.headers : new Headers(init.headers as HeadersInit | undefined)
      if (!headers.has('content-type')) {
        const encoded = new Response(init.body)
        const ct = encoded.headers.get('content-type')
        if (ct) headers.set('content-type', ct)
        init.headers = headers
        init.body = await encoded.arrayBuffer()
      }
    }
    if (http.proxyAgent !== undefined || isLocal(url)) return next()
    const address = addressOf(config.proxyAgent)
    if (!address) return next()
    ;(init as RequestInit & { dispatcher?: unknown }).dispatcher = agentOf(address)
    return next().catch((error) => {
      if (HttpError.is(error) || init.signal?.aborted) throw error
      const proxy = safeProxyOrigin(address)
      const cause = leafCause(error)
      const reason = cause.code ?? cause.message ?? String(error)
      const hint = proxy ? `（经代理 ${proxy}，请检查代理设置）` : ''
      const wrapped = new HttpError(`cannot reach ${url.origin}: ${reason}${hint}`)
      Object.assign(wrapped, { name: 'HttpError', code: cause.code, cause: error, proxy })
      throw wrapped
    })
  })
}
