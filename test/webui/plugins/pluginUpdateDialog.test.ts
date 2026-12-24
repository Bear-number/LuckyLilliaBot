import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { compareSemver, filterNewerChangelogs, parseChangelogMarkdown } from '@/common/utils/changelog'
import PluginUpdateDialog from '@/plugin/internal/service/webui/FE/components/plugins/PluginUpdateDialog'

vi.mock('@/plugin/internal/service/webui/FE/components/common', () => ({
  Portal: ({ children }: { children: ReactNode }) => createElement('div', { 'data-portal': '' }, children),
}))

describe('plugin changelog semver filtering and update dialog', () => {
  it('compares multi-digit and prerelease SemVer versions accurately', () => {
    const unordered = ['1.2.0', '1.10.0', '1.0.0-rc.2', '1.0.0', '1.0.0-rc.10', '1.0.0-alpha.1', '0.9.5']
    const sorted = [...unordered].sort((a, b) => compareSemver(b, a))
    expect(sorted).toEqual(['1.10.0', '1.2.0', '1.0.0', '1.0.0-rc.10', '1.0.0-rc.2', '1.0.0-alpha.1', '0.9.5'])
    expect(compareSemver('v1.3.0+build.1', '1.3.0+build.9')).toBe(0)
  })

  it('keeps only versions strictly greater than installedVersion across multiple releases', () => {
    const entries = [
      { version: '1.4.0', body: '- 尚未审批的新版' },
      { version: '1.2.0', date: '2026-12-10', body: '- 中间版本 A' },
      { version: '1.3.1', date: '2026-12-21', body: '- 目标版本' },
      { version: '1.3.0', date: '2026-12-18', body: '- 中间版本 B' },
      { version: '1.1.0', date: '2026-12-01', body: '- 当前已装版本' },
      { version: '1.0.0', date: '2026-11-20', body: '- 更早版本' },
    ]
    const filtered = filterNewerChangelogs(entries, '1.1.0', '1.3.1')
    expect(filtered.map(item => item.version)).toEqual(['1.3.1', '1.3.0', '1.2.0'])
  })

  it('parses local CHANGELOG.md in descending SemVer order', () => {
    const parsed = parseChangelogMarkdown([
      '# Changelog',
      '## [1.2.0] - 2026-12-15',
      '- feature 1.2',
      '## [1.10.0] - 2026-12-22',
      '- feature 1.10',
    ].join('\n'))
    expect(parsed.map(item => item.version)).toEqual(['1.10.0', '1.2.0'])
  })

  it('renders multiple newer versions with Markdown formatting and hides installed/older versions', () => {
    const html = renderToStaticMarkup(createElement(PluginUpdateDialog, {
      prompt: {
        name: '@luckylillia-dev/plugin-onebot11',
        title: 'OneBot 11 适配器',
        installedVersion: '1.2.0',
        targetVersion: '1.3.1',
        repository: 'https://github.com/LuckyLilliaDev/lucky-lillia-plugin-onebot11',
        changelogs: [
          { version: '1.3.1', date: '2026-12-21', body: '### 修复\n- 修复 **base64** 日志正则溢出（`redact`）' },
          { version: '1.3.0', date: '2026-12-18', body: '- 升级 `@luckylillia-dev/plugin-sdk` 1.3.0' },
          { version: '1.2.0', date: '2026-12-05', body: '- 已安装版本的旧说明不应显示' },
          { version: '1.1.0', date: '2026-11-25', body: '- 更旧版本的说明不应显示' },
        ],
        onConfirm: vi.fn(),
      },
      onClose: vi.fn(),
    }))

    expect(html).toContain('OneBot 11 适配器 更新说明')
    expect(html).toContain('v1.2.0 → v1.3.1')
    expect(html).toContain('共包含 2 个新版本的更新内容：')
    expect(html).toContain('v1.3.1')
    expect(html).toContain('v1.3.0')
    expect(html).not.toContain('已安装版本的旧说明不应显示')
    expect(html).not.toContain('更旧版本的说明不应显示')
    // Markdown rendered into semantic tags
    expect(html).toContain('<h3')
    expect(html).toContain('>base64</strong>')
    expect(html).toContain('<code')
    expect(html).toContain('更新到 v1.3.1')
  })

  it('shows a fallback prompt when no changelog exists for the target update', () => {
    const html = renderToStaticMarkup(createElement(PluginUpdateDialog, {
      prompt: {
        name: 'demo-plugin',
        title: '示例插件',
        installedVersion: '1.0.0',
        targetVersion: '1.0.1',
        changelogs: [{ version: '1.0.0', body: '- 当前版本说明' }],
        onConfirm: vi.fn(),
      },
      onClose: vi.fn(),
    }))
    expect(html).toContain('该版本暂未提供更新说明。')
    expect(html).toContain('更新到 v1.0.1')
  })
})
