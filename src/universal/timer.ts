import { Service } from 'cordis'
import type { Context } from 'cordis'
import TimerService from '@cordisjs/timer'
import type { Scheduled, TimerService as StdTimer } from '@cordisjs/timer'

declare module 'cordis' {
  interface Context {
    /** The timers of the calling plugin, as plugins written against SDK 1.x inject them */
    timer: StdTimer
  }
}

/**
 * `timer`, the service name `@cordisjs/plugin-timer` 1 registered. Plugins written against SDK 1.x inject it and
 * call `ctx.timer`; `@cordisjs/timer` 2 registers `std:timer` instead. Each call goes to the `std:timer` of the
 * calling plugin's context, so the timers it sets end with that plugin.
 */
class TimerAlias extends Service {
  static inject = ['std:timer']

  constructor(ctx: Context) {
    super(ctx, 'timer')
  }

  /** @deprecated use `ctx.timeout()` instead */
  setTimeout(callback: () => void, delay: number): () => void {
    return this.ctx.std.timer.timeout(callback, delay)
  }

  /** @deprecated use `ctx.interval()` instead */
  setInterval(callback: () => void, delay: number): () => void {
    return this.ctx.std.timer.interval(callback, delay)
  }

  timeout(callback: () => void, delay: number): () => void
  timeout(delay: number): Promise<void>
  timeout(...args: unknown[]): unknown {
    return (this.ctx.std.timer.timeout as (...args: unknown[]) => unknown)(...args)
  }

  interval(callback: () => void, delay: number): () => void
  interval(delay: number): AsyncIterableIterator<void>
  interval(...args: unknown[]): unknown {
    return (this.ctx.std.timer.interval as (...args: unknown[]) => unknown)(...args)
  }

  throttle<F extends (...args: any[]) => any>(callback: F, delay: number, noTrailing?: boolean): Scheduled<F> {
    return this.ctx.std.timer.throttle(callback, delay, noTrailing)
  }

  debounce<F extends (...args: any[]) => any>(callback: F, delay: number): Scheduled<F> {
    return this.ctx.std.timer.debounce(callback, delay)
  }
}

/** The timers the bot runs on: `std:timer`, and `timer` for the plugins that still inject it */
const Timers = {
  name: 'timers',
  async apply(ctx: Context) {
    await ctx.use(TimerService)
    await ctx.use(TimerAlias)
  },
}

export default Timers
