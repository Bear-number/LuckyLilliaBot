/** One log line, as the WebUI log page shows it. */
export interface LogRecord {
  /** When it was written, in milliseconds. */
  timestamp: number
  /** The level: `error`, `warn`, `info` or `debug`. */
  type: string
  /** The logger's name, the `xxx` of `ctx.logger('xxx')`. */
  source: string
  /** The plugin entry that wrote it; absent for the bot's own lines. `name` is the entry's package, or `builtin:<name>`. */
  plugin?: { id: string; name: string; title: string }
  /** The message, without time, level or logger name. */
  content: string
  /** Local time, `yyyy-MM-dd hh:mm:ss`. */
  dateTimeStr: string
}

/** What `ctx.logs.recent()` keeps; every field left out lets everything through. */
export interface LogQuery {
  /** A plugin entry's id, or its package name (`builtin:<name>` for a builtin). */
  plugin?: string
  /** Only these levels. */
  types?: string[]
  /** Only what was written after this timestamp, not at it. */
  since?: number
  /** At most this many, the newest. */
  limit?: number
}

/** `ctx.logs`: the host's recent log lines. Up from startup, the WebUI on or off. */
export interface Logs {
  /** The latest records kept in memory (at most 800), oldest first. Copies: changing them changes nothing. */
  recent(query?: LogQuery): LogRecord[]
}

declare module 'cordis' {
  interface Context {
    logs: Logs
  }
  interface Events {
    /** @mode parallel. Each new log line, as it is written. */
    'llob/log'(record: LogRecord): void
  }
}
