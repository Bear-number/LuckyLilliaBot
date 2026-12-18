import type {} from '@cordisjs/http'

// The host provides @cordisjs/http as `std:http`; inject `'std:http'` and use `ctx.std.http`.
export type { Http, HttpError } from '@cordisjs/http'
