import { Config, ResConfig } from '../../types'

export type EnvLock = ResConfig['envLocked'][number]

/** What the WebUI page saves: where it listens, less what a flag or a variable pins. */
export function webuiPatch(webui: Pick<Config['webui'], 'host' | 'port'>, locked: EnvLock[]): Partial<Config['webui']> {
  const patch: Partial<Config['webui']> = { host: webui.host, port: webui.port }
  for (const { path } of locked) {
    if (path === 'webui.host') delete patch.host
    if (path === 'webui.port') delete patch.port
  }
  return patch
}

/** "已由…锁定，无法在此修改" for a pinned field */
export function lockedBy(lock: EnvLock): string {
  return lock.by.startsWith('-') ? `已由启动参数 ${lock.by} 锁定，无法在此修改` : `已由环境变量 ${lock.by} 锁定，无法在此修改`
}
