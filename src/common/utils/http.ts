import type { Http } from '@cordisjs/http'

/** Passes a standard fetch-style request through the callable `std:http` client. */
export function fetchThrough(http: Http, url: string, init: RequestInit = {}): Promise<Response> {
  return http(url, {
    method: init.method,
    headers: init.headers as Http.RequestConfig['headers'],
    signal: init.signal ?? undefined,
    redirect: init.redirect,
  })
}
