import type { PluginStatus } from '../../types/plugins'
import type { LocalInstalledPlugin } from './LocalInstallDialog'

export interface PostInstallToast {
  message: string
  type: 'success' | 'error'
  jumpName: string
}

/** Summarizes an online catalog install after the plugin list refreshes. */
export function catalogInstallToast(
  plugins: readonly PluginStatus[],
  entry: { name: string; title?: string },
  reinstall: boolean,
): PostInstallToast {
  const label = entry.title || entry.name
  const installed = plugins.filter(plugin => plugin.name === entry.name || plugin.packageName === entry.name)
  const enabled = installed.find(plugin => !plugin.disabled)
  const jumpName = installed[0]?.name ?? entry.name
  if (enabled?.state === 'failed') {
    return {
      message: `${reinstall ? '已重新安装' : '已安装'} ${label}，但启用后运行出错：${enabled.error ?? '未知错误'}`,
      type: 'error',
      jumpName,
    }
  }
  if (enabled) {
    return {
      message: `${reinstall ? '已重新安装并启用' : '已安装并启用'} ${label}`,
      type: 'success',
      jumpName,
    }
  }
  return {
    message: `${reinstall ? '已重新安装' : '已安装'} ${label}`,
    type: 'success',
    jumpName,
  }
}

export type LocalInstallAction =
  | { kind: 'toast'; toast: PostInstallToast }
  | { kind: 'enable'; plugin: PluginStatus; label: string; jumpName: string }

/** Chooses whether a local package upload should immediately enter the enable flow or just announce completion. */
export function planLocalInstallAction(
  plugins: readonly PluginStatus[],
  installed: LocalInstalledPlugin,
): LocalInstallAction {
  const label = installed.title || installed.name
  const entries = plugins.filter(plugin => (
    installed.entries?.length ? installed.entries.includes(plugin.id) : plugin.name === installed.name
  ))
  const jumpName = entries[0]?.name ?? installed.name
  if (installed.updated) {
    return {
      kind: 'toast',
      toast: {
        message: `已更新 ${label}${installed.version ? ` 至 v${installed.version}` : ''}`,
        type: 'success',
        jumpName,
      },
    }
  }
  const target = entries.length && entries.every(plugin => plugin.disabled) ? entries[0] : undefined
  if (!target) {
    return {
      kind: 'toast',
      toast: { message: `已安装 ${label}`, type: 'success', jumpName },
    }
  }
  return { kind: 'enable', plugin: target, label, jumpName }
}

/** Selects newly scanned packages whose entries are still all disabled so they enter the enable + trust flow. */
export function selectScannedEnableTargets(
  plugins: readonly PluginStatus[],
  addedNames: readonly string[],
): PluginStatus[] {
  const seen = new Set<string>()
  const targets: PluginStatus[] = []
  for (const name of addedNames) {
    if (seen.has(name)) continue
    seen.add(name)
    const entries = plugins.filter(plugin => plugin.name === name)
    if (entries.length && entries.every(plugin => plugin.disabled)) targets.push(entries[0])
  }
  return targets
}

/** Whether enabling this plugin must pause for the manual trust confirmation dialog first. */
export function requiresTrustPrompt(plugin: Pick<PluginStatus, 'builtin' | 'trusted'>): boolean {
  return !plugin.builtin && plugin.trusted === false
}
