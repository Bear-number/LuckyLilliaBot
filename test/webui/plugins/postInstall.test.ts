import { describe, expect, it } from 'vitest'
import {
  catalogInstallToast, planLocalInstallAction, requiresTrustPrompt, selectScannedEnableTargets,
} from '@/plugin/internal/service/webui/FE/components/plugins/postInstall'
import type { PluginStatus } from '@/plugin/internal/service/webui/FE/types/plugins'

const plugin = (overrides: Partial<PluginStatus> = {}): PluginStatus => ({
  id: 'entry-1',
  name: '@example/plugin-demo',
  disabled: true,
  trusted: false,
  state: 'disposed',
  manifest: {},
  missingDeps: [],
  reloadCount: 0,
  service: { required: [], optional: [], implements: [] },
  ...overrides,
})

describe('post-install enable and trust decisions', () => {
  it('announces online installs and reinstalls as enabled without requiring manual trust', () => {
    const active = plugin({ disabled: false, trusted: true, state: 'active' })
    expect(requiresTrustPrompt(active)).toBe(false)
    expect(catalogInstallToast([active], { name: active.name, title: '示例插件' }, false)).toEqual({
      message: '已安装并启用 示例插件',
      type: 'success',
      jumpName: active.name,
    })
    expect(catalogInstallToast([active], { name: active.name, title: '示例插件' }, true)).toEqual({
      message: '已重新安装并启用 示例插件',
      type: 'success',
      jumpName: active.name,
    })

    const pending = plugin({ disabled: false, trusted: true, state: 'pending', missingDeps: ['app'] })
    expect(catalogInstallToast([pending], { name: pending.name }, false)).toEqual({
      message: `已安装并启用 ${pending.name}`,
      type: 'success',
      jumpName: pending.name,
    })
  })

  it('reports startup failures from auto-enabled online installs and falls back when still disabled', () => {
    const failed = plugin({ disabled: false, trusted: true, state: 'failed', error: 'init boom' })
    expect(catalogInstallToast([failed], { name: failed.name, title: '故障插件' }, false)).toEqual({
      message: '已安装 故障插件，但启用后运行出错：init boom',
      type: 'error',
      jumpName: failed.name,
    })
    expect(catalogInstallToast([failed], { name: failed.name, title: '故障插件' }, true)).toEqual({
      message: '已重新安装 故障插件，但启用后运行出错：init boom',
      type: 'error',
      jumpName: failed.name,
    })

    const disabled = plugin({ disabled: true, trusted: false })
    expect(catalogInstallToast([disabled], { name: disabled.name, title: '示例插件' }, false)).toEqual({
      message: '已安装 示例插件',
      type: 'success',
      jumpName: disabled.name,
    })
  })

  it('matches renamed catalog packages by packageName when summarizing online installs', () => {
    const renamed = plugin({
      name: '@luckylillia-dev/plugin-demo',
      packageName: '@luckylillia/plugin-demo',
      disabled: false,
      trusted: true,
      state: 'active',
    })
    expect(catalogInstallToast([renamed], { name: '@luckylillia/plugin-demo', title: '示例' }, false)).toEqual({
      message: '已安装并启用 示例',
      type: 'success',
      jumpName: '@luckylillia-dev/plugin-demo',
    })
  })

  it('routes new local uploads into the enable flow with trust confirmation', () => {
    const local = plugin({ id: 'local-1', name: 'local-plugin', disabled: true, trusted: false })
    const plan = planLocalInstallAction([local], {
      name: 'local-plugin', title: '本地插件', version: '1.0.0', updated: false, entries: ['local-1'],
    })
    expect(plan).toEqual({
      kind: 'enable',
      plugin: local,
      label: '本地插件',
      jumpName: 'local-plugin',
    })
    expect(plan.kind === 'enable' && requiresTrustPrompt(plan.plugin)).toBe(true)
  })

  it('matches renamed local uploads via entry ids and skips enable prompts for updates or already-enabled entries', () => {
    const renamed = plugin({ id: 'renamed-1', name: '@luckylillia-dev/plugin-demo', disabled: true, trusted: false })
    expect(planLocalInstallAction([renamed], {
      name: '@luckylillia/plugin-demo', title: '示例', version: '1.0.0', updated: false, entries: ['renamed-1'],
    })).toEqual({
      kind: 'enable',
      plugin: renamed,
      label: '示例',
      jumpName: '@luckylillia-dev/plugin-demo',
    })

    expect(planLocalInstallAction([renamed], {
      name: '@luckylillia/plugin-demo', title: '示例', version: '2.0.0', updated: true, entries: ['renamed-1'],
    })).toEqual({
      kind: 'toast',
      toast: { message: '已更新 示例 至 v2.0.0', type: 'success', jumpName: '@luckylillia-dev/plugin-demo' },
    })

    const running = plugin({ id: 'running-1', name: 'local-plugin', disabled: false, trusted: true, state: 'active' })
    expect(planLocalInstallAction([running], {
      name: 'local-plugin', title: '本地插件', version: '1.0.0', updated: false, entries: ['running-1'],
    })).toEqual({
      kind: 'toast',
      toast: { message: '已安装 本地插件', type: 'success', jumpName: 'local-plugin' },
    })
  })

  it('selects newly scanned local plugins for the enable and trust confirmation flow', () => {
    const first = plugin({ id: 'a-1', name: 'local-a', disabled: true, trusted: false })
    const firstSecondInstance = plugin({ id: 'a-2', name: 'local-a', disabled: true, trusted: false })
    const alreadyOn = plugin({ id: 'b-1', name: 'local-b', disabled: false, trusted: true, state: 'active' })
    const second = plugin({ id: 'c-1', name: 'local-c', disabled: true, trusted: false })

    const targets = selectScannedEnableTargets(
      [first, firstSecondInstance, alreadyOn, second],
      ['local-a', 'local-b', 'local-a', 'local-c', 'missing'],
    )
    expect(targets).toEqual([first, second])
    expect(targets.every(requiresTrustPrompt)).toBe(true)
    expect(requiresTrustPrompt(plugin({ builtin: true, trusted: false }))).toBe(false)
  })
})
