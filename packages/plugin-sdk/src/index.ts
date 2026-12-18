// Runtime values here must be the host's own copies. The host pins these specifiers to its
// node_modules at import time, so build plugins with all of them marked external.
import type { Component } from 'cordis'
import type { TimerService } from '@cordisjs/timer'
import type {} from '@cordisjs/http'

// SDK 1.x had plugins inject `timer`; the bot still provides it under that name, and under cordis 4's `std:timer`
declare module 'cordis' {
  interface Context {
    timer: TimerService
  }
}

export { Context, Fiber, Inject, Service } from 'cordis'
export type { Component, Disposable, Effect, Events } from 'cordis'
/** The shape of a plugin; cordis renamed it from `Plugin` in 4.0.0-rc.13 */
export type Plugin<T = any> = Component<T>
export { default as Schema } from 'schemastery'
export { default as h } from '@satorijs/element'
export type * as Universal from '@satorijs/protocol'
export type { Database, Tables } from '@cordisjs/database'
export type { TimerService } from '@cordisjs/timer'
export type { LaunchSetting, LLBotManifest, PluginCategory } from './manifest.js'
export type * from './universal.js'
export type * from './commands.js'
export type * from './http.js'
export type * from './ffmpeg.js'
export { internalOf } from './internal.js'
export type { LuckyLilliaInternal, NTQQInternal, NTQQNativeAPI, PlatformInternals, QQGroupInternal, QQGuildInternal, QQInternal } from './internal.js'
export type * from './server.js'
export type * from './satori.js'
export type * from './storage.js'
export type * from './config.js'
