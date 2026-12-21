import { Context, Service, type Fiber } from 'cordis'
import type { Http } from '@cordisjs/http'

/** Passes a standard fetch-style request through the callable `std:http` client. */
export function fetchThrough(http: Http, url: string, init: RequestInit = {}): Promise<Response> {
  const headers = init.headers instanceof Headers
    ? Object.fromEntries(init.headers.entries())
    : Array.isArray(init.headers)
      ? Object.fromEntries(init.headers)
      : (init.headers as Http.RequestConfig['headers'])
  return http(url, {
    method: init.method,
    headers,
    ...(init.body !== undefined && init.body !== null ? { data: init.body } : {}),
    signal: init.signal ?? undefined,
    redirect: init.redirect,
  })
}

const TIMER_METHODS = ['timeout', 'interval', 'throttle', 'debounce', 'setTimeout', 'setInterval'] as const

function hasInject(fiber: Fiber, name: string): boolean {
  for (let cur = fiber; ; cur = cur.parent.fiber) {
    if (name in cur.inject) return true
    if (cur.parent.fiber === cur) return false
  }
}

function resolveLegacyUrl(url: string | URL, base?: string): string {
  if (url instanceof URL) return url.href
  if (!base) return String(url)
  return new URL(url, base.endsWith('/') ? base : `${base}/`).href
}

function sniffImageMime(bytes: Uint8Array): string | undefined {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b)
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp'
  if (starts(0x42, 0x4d)) return 'image/bmp'
}

function filenameFromResponse(headers: Headers, rawUrl: string): string | undefined {
  const disposition = headers.get('content-disposition') ?? ''
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  if (encoded) return decodeURIComponent(encoded)
  const plain = disposition.match(/filename="?([^";]+)"?/i)?.[1]
  if (plain) return plain
  try {
    const last = new URL(rawUrl).pathname.split('/').pop()
    return last ? decodeURIComponent(last) : undefined
  } catch {
    return undefined
  }
}

function normalizeHeaders(headers: unknown): Record<string, string> {
  if (!headers) return {}
  if (headers instanceof Headers) return Object.fromEntries(headers.entries())
  if (Array.isArray(headers)) return Object.fromEntries(headers)
  return { ...(headers as Record<string, string>) }
}

async function decodeLegacyBody(response: Response, responseType?: string): Promise<unknown> {
  if (responseType === 'stream') return response.body
  if (responseType === 'arraybuffer') return response.arrayBuffer()
  if (responseType === 'text') return response.text()
  if (responseType === 'json') return response.json()
  const ct = response.headers.get('content-type') ?? ''
  if (ct.includes('json')) {
    const text = await response.text()
    try {
      return text ? JSON.parse(text) : undefined
    } catch {
      return text
    }
  }
  if (/^text\/|xml|javascript|urlencoded/.test(ct)) return response.text()
  return response.arrayBuffer()
}

function createLegacyHttpFacade(ctx: Context, stdHttp: Http, defaults: Record<string, any> = {}): Record<string, any> {
  const merged = (cfg: Record<string, any> = {}): Record<string, any> => {
    const out: Record<string, any> = { ...defaults }
    for (const [k, v] of Object.entries(cfg)) {
      if (v !== undefined) out[k] = v
    }
    const baseHeaders = normalizeHeaders(defaults.headers)
    const extraHeaders = normalizeHeaders(cfg.headers)
    if (Object.keys(baseHeaders).length || Object.keys(extraHeaders).length) {
      out.headers = { ...baseHeaders, ...extraHeaders }
    }
    return out
  }

  const resolveUrl = (url: string | URL, cfg?: Record<string, any>) =>
    resolveLegacyUrl(url, cfg?.baseURL ?? cfg?.baseUrl ?? defaults.baseURL ?? defaults.baseUrl)

  const facade: Record<string, any> = {
    config: defaults,
    fetch(url: string | URL, init: RequestInit = {}, options: Record<string, any> = {}) {
      const m = merged({
        ...options,
        method: init.method ?? options.method,
        headers: { ...normalizeHeaders(options.headers), ...normalizeHeaders(init.headers) },
        ...(init.body !== undefined && init.body !== null ? { data: init.body } : {}),
        redirect: init.redirect ?? options.redirect,
        signal: init.signal ?? options.signal ?? undefined,
      })
      const { baseURL: _b1, baseUrl: _b2, ...reqCfg } = m
      return stdHttp(resolveUrl(url, m), reqCfg)
    },
    async request(method: string, url: string | URL, cfg: Record<string, any> = {}) {
      const m = merged({ ...cfg, method })
      const target = resolveUrl(url, m)
      const { baseURL: _b1, baseUrl: _b2, responseType, validateStatus, ...reqCfg } = m
      const response = await stdHttp(target, reqCfg)
      let data: unknown
      if (method.toUpperCase() !== 'HEAD') {
        try {
          data = await decodeLegacyBody(response, responseType)
        } catch (error) {
          if (response.ok) {
            const err = new Error(`${method} ${target} answered something that is not JSON`, { cause: error })
            Object.assign(err, { name: 'HttpError' })
            throw err
          }
        }
      }
      const result = {
        url: response.url,
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
        data,
      }
      const ok = validateStatus ? validateStatus(response.status) : response.ok
      if (!ok) {
        const err = new Error(`${method} ${target} answered ${response.status}`)
        Object.assign(err, { name: 'HttpError', response: result })
        throw err
      }
      return result
    },
    async get(url: string | URL, cfg?: Record<string, any>) {
      return (await facade.request('GET', url, cfg)).data
    },
    async delete(url: string | URL, cfg?: Record<string, any>) {
      return (await facade.request('DELETE', url, cfg)).data
    },
    async head(url: string | URL, cfg?: Record<string, any>) {
      return (await facade.request('HEAD', url, cfg)).headers
    },
    async post(url: string | URL, data?: unknown, cfg?: Record<string, any>) {
      return (await facade.request('POST', url, { ...cfg, data })).data
    },
    async put(url: string | URL, data?: unknown, cfg?: Record<string, any>) {
      return (await facade.request('PUT', url, { ...cfg, data })).data
    },
    async patch(url: string | URL, data?: unknown, cfg?: Record<string, any>) {
      return (await facade.request('PATCH', url, { ...cfg, data })).data
    },
    async file(url: string | URL, cfg?: Record<string, any>) {
      const raw = String(url)
      if (raw.startsWith('data:')) {
        const comma = raw.indexOf(',')
        const meta = raw.slice(5, comma)
        const bytes = Buffer.from(decodeURIComponent(raw.slice(comma + 1)), meta.includes(';base64') ? 'base64' : 'utf8')
        const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
        return { data, type: meta.split(';')[0] || sniffImageMime(bytes) || 'application/octet-stream' }
      }
      const res = await facade.request('GET', url, { ...cfg, responseType: 'arraybuffer' })
      const given = res.headers.get('content-type')?.split(';')[0]?.trim()
      const type = given && given !== 'application/octet-stream'
        ? given
        : sniffImageMime(new Uint8Array(res.data)) ?? given ?? 'application/octet-stream'
      return { data: res.data, type, filename: filenameFromResponse(res.headers, res.url || resolveUrl(url, cfg)) }
    },
    proxy(url: string | URL, more?: Record<string, any>) {
      const cfg = merged(more)
      const resolved = resolveUrl(url, cfg)
      const out = { url: '' }
      const parsed = new URL(resolved.replace(/^ws(s?):/i, 'http$1:'))
      const ret = ctx.bail('http/proxy' as never, parsed, out, cfg) as string | undefined
      return ret ?? out.url
    },
    extend(extra: Record<string, any> = {}) {
      return createLegacyHttpFacade(ctx, stdHttp, merged(extra))
    },
    ws(url: string | URL, cfg?: Record<string, any>) {
      const m = merged(cfg)
      const { baseURL: _b1, baseUrl: _b2, ...reqCfg } = m
      return stdHttp.ws(resolveUrl(url, m), reqCfg)
    },
  }
  return facade
}

/**
 * Registers runtime-only legacy `http` and `timer` aliases backed by `std:http` and `std:timer`,
 * without exposing them in `@luckylillia-dev/plugin-sdk` types:
 * - Pre-built plugins targeting SDK <= 1.2 (including third-party Market plugins) keep working unchanged.
 * - New plugins written against the current SDK only see `std:http` and `std:timer` at compile time.
 */
export async function registerLegacyStdAliases(ctx: Context): Promise<void> {
  class LegacyTimerAlias extends Service {
    static inject = ['std:timer']

    constructor(c: Context) {
      super(c, 'timer')
      // Allow legacy plugins that inject `timer` (without `std:timer`) to keep calling `ctx.interval`/`ctx.timeout`,
      // while leaving plugins that inject neither to fail with the standard `std:timer` missing-inject error.
      const props = (c.reflect as unknown as {
        props: Record<string, { type: string; get?: (this: Context, receiver?: unknown, error?: Error) => unknown }>
      }).props
      for (const key of TIMER_METHODS) {
        const prev = props[key]
        if (!prev || prev.type !== 'accessor' || !prev.get) continue
        const prevGet = prev.get
        c.effect(() => {
          props[key] = {
            ...prev,
            get(this: Context, receiver?: unknown, error?: Error) {
              if (!hasInject(this.fiber, 'std:timer') && hasInject(this.fiber, 'timer')) {
                const target = (this as unknown as Record<string, any>)['timer']
                const fn = target?.[key]
                return typeof fn === 'function' ? fn.bind(target) : fn
              }
              return prevGet.call(this, receiver, error)
            },
          }
          return () => {
            if (props[key] !== prev) props[key] = prev
          }
        })
      }
    }

    // `this.ctx.get('std:timer')` binds TimerService's `ctx.effect` to the calling plugin's fiber.
    private std() {
      return this.ctx.get('std:timer')!
    }

    setTimeout(callback: () => void, delay: number) {
      return this.std().setTimeout(callback, delay)
    }

    setInterval(callback: () => void, delay: number) {
      return this.std().setInterval(callback, delay)
    }

    timeout(...args: [any, ...any[]]) {
      return (this.std().timeout as (...a: any[]) => any)(...args)
    }

    interval(...args: [any, ...any[]]) {
      return (this.std().interval as (...a: any[]) => any)(...args)
    }

    throttle(...args: [any, ...any[]]) {
      return (this.std().throttle as (...a: any[]) => any)(...args)
    }

    debounce(...args: [any, ...any[]]) {
      return (this.std().debounce as (...a: any[]) => any)(...args)
    }
  }

  await ctx.use(LegacyTimerAlias)
  await ctx.use({
    name: 'legacy-http-alias',
    inject: ['std:http'],
    apply(c: Context) {
      c.provide('http' as never)
      c.set('http' as never, createLegacyHttpFacade(c, c.std.http))
    },
  })
}
