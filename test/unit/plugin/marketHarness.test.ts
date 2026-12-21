import { Context, Service } from 'cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerMarketHarnessTools } from '@/plugin/internal/tool/market/harness'
import type { InstallOutcome, Market, MarketTaskProgress } from '@/plugin/internal/tool/market'

interface RegisteredTool {
  name: string
  description: string
  readonly?: boolean
  policy?: string
  sessionApproval?: boolean
  parameters: (args: unknown) => any
  preview?(args: any, call: any): string | Promise<string>
  execute(args: any, call: any): Promise<{ content: string; isError?: boolean; details?: unknown }>
}

function createStubMarket() {
  const progressListeners = new Set<(tasks: Record<string, MarketTaskProgress>) => void>()
  const market = {
    search: vi.fn(async () => ({
      total: 2,
      categories: { protocol: 0, adapter: 0, chat: 1, tool: 1, theme: 0, other: 0 },
      items: [
        {
          name: '@luckylillia-dev/plugin-stickers',
          version: '1.2.0',
          title: '表情包库',
          description: '可视化表情包管理与 Harness 工具',
          category: 'chat' as const,
          author: { name: 'linyuchen' },
          repository: 'https://github.com/LuckyLilliaDev/lucky-lillia-plugin-stickers',
          installed: '1.1.0',
        },
        {
          name: 'luckylillia-plugin-remote-deploy',
          version: '0.1.0',
          title: '远程部署',
          description: '通过 SSH 部署远程 CLI',
          category: 'tool' as const,
          author: { name: 'chail233' },
          repository: 'https://github.com/chail233/LLBotRemoteDeploy',
        },
      ],
    })),
    installed: vi.fn(() => [
      { name: '@luckylillia-dev/plugin-stickers', title: '表情包库', version: '1.1.0', managed: true, root: '/plugins' },
      { name: '@luckylillia-dev/plugin-chat-recorder', title: '聊天记录', version: '1.1.0', managed: true, root: '/plugins' },
    ]),
    updates: vi.fn(async () => ({
      '@luckylillia-dev/plugin-stickers': { latest: '1.2.0', update: '1.2.0' },
      '@luckylillia-dev/plugin-chat-recorder': { latest: '1.1.0' },
    })),
    install: vi.fn(async (name: string, version?: string): Promise<InstallOutcome> => {
      for (const listener of progressListeners) {
        listener({ [name]: { phase: 'downloading', percent: 50, detail: '正在下载' } })
      }
      return {
        name,
        version: version ?? '1.2.0',
        previous: name === '@luckylillia-dev/plugin-stickers' ? '1.1.0' : undefined,
        root: '/plugins',
        entries: ['entry-1'],
        enable: name === '@luckylillia-dev/plugin-stickers' ? undefined : { status: 'enabled', state: 'active' },
        reload: name === '@luckylillia-dev/plugin-stickers' ? { status: 'reloaded' } : undefined,
        dependencies: name === 'luckylillia-plugin-remote-deploy'
          ? []
          : [{ name: '@luckylillia-dev/plugin-aiprovider', version: '1.2.0', root: '/plugins', entries: ['ai-1'] }],
      }
    }),
    uninstall: vi.fn(async () => ({ removed: ['entry-1'], instances: [] })),
    onProgress: vi.fn((listener: (tasks: Record<string, MarketTaskProgress>) => void) => {
      progressListeners.add(listener)
      return () => { progressListeners.delete(listener) }
    }),
  }
  return market
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()!()
  }
})

describe('builtin:market Harness tools', () => {
  it('registers nothing without Harness tools service, mounts all 4 tools when provided, and disposes cleanly', async () => {
    const ctx = new Context()
    cleanups.push(async () => { await ctx.stop?.() })

    const market = createStubMarket()
    const tools = new Map<string, RegisteredTool>()
    registerMarketHarnessTools(ctx, market as unknown as Market)
    expect(tools.size).toBe(0)

    class FakeTools extends Service {
      constructor(c: Context) {
        super(c, 'tools')
      }
      register(def: RegisteredTool) {
        tools.set(def.name, def)
        return () => tools.delete(def.name)
      }
    }
    const fork = ctx.plugin(FakeTools)
    await new Promise(resolve => setTimeout(resolve, 10))

    expect([...tools.keys()].sort()).toEqual([
      'market_install',
      'market_search',
      'market_uninstall',
      'market_updates',
    ])
    expect(tools.get('market_search')?.readonly).toBe(true)
    expect(tools.get('market_updates')?.readonly).toBe(true)
    expect(tools.get('market_install')?.policy).toBe('ask')
    expect(tools.get('market_install')?.sessionApproval).toBe(false)
    expect(tools.get('market_uninstall')?.policy).toBe('ask')
    expect(tools.get('market_uninstall')?.sessionApproval).toBe(false)

    await fork.dispose()
    expect(tools.size).toBe(0)
  })

  it('searches catalog, checks updates, installs with progress reporting, and guards uninstall of harness itself', async () => {
    const ctx = new Context()
    cleanups.push(async () => { await ctx.stop?.() })

    const market = createStubMarket()
    const tools = new Map<string, RegisteredTool>()
    class FakeTools extends Service {
      constructor(c: Context) {
        super(c, 'tools')
      }
      register(def: RegisteredTool) {
        tools.set(def.name, def)
        return () => tools.delete(def.name)
      }
    }
    ctx.plugin(FakeTools)
    registerMarketHarnessTools(ctx, market as unknown as Market)
    await new Promise(resolve => setTimeout(resolve, 10))

    const run = async (name: string, args: Record<string, unknown>, progress = vi.fn()) => {
      const def = tools.get(name)!
      return def.execute(def.parameters(args), { session: { byOwner: true }, progress })
    }

    const searchRes = await run('market_search', { query: '表情', category: 'chat' })
    expect(searchRes.isError).toBeFalsy()
    expect(market.search).toHaveBeenCalledWith('表情', 1, 'all', 'chat')
    expect(searchRes.content).toContain('@luckylillia-dev/plugin-stickers@1.2.0')
    expect(searchRes.content).toContain('已安装 1.1.0，市场最新 1.2.0')

    const updatesRes = await run('market_updates', {})
    expect(updatesRes.isError).toBeFalsy()
    expect(updatesRes.content).toContain('[可更新] @luckylillia-dev/plugin-stickers：1.1.0 -> 1.2.0')

    const progress = vi.fn()
    const preview = await tools.get('market_install')!.preview!({ name: '@luckylillia-dev/plugin-stickers' }, {})
    expect(preview).toContain('更新 @luckylillia-dev/plugin-stickers')

    const installRes = await run('market_install', { name: '@luckylillia-dev/plugin-stickers' }, progress)
    expect(installRes.isError).toBeFalsy()
    expect(installRes.content).toContain('已更新 @luckylillia-dev/plugin-stickers（1.1.0 -> 1.2.0）')
    expect(installRes.content).toContain('同时安装的依赖插件：@luckylillia-dev/plugin-aiprovider@1.2.0')
    expect(installRes.content).toContain('热重载：已完成')
    expect(progress).toHaveBeenCalledWith('@luckylillia-dev/plugin-stickers: 正在下载 50%')

    // Refuses to uninstall Harness itself
    const selfUninstall = await run('market_uninstall', { name: '@luckylillia-dev/plugin-harness' })
    expect(selfUninstall.isError).toBe(true)
    expect(selfUninstall.content).toContain('不能通过 Harness 卸载 Harness 自身')
    expect(market.uninstall).not.toHaveBeenCalled()

    // Normal uninstall defaults to keepConfig: true
    const uninstallRes = await run('market_uninstall', { name: '@luckylillia-dev/plugin-stickers' })
    expect(uninstallRes.isError).toBeFalsy()
    expect(market.uninstall).toHaveBeenCalledWith('@luckylillia-dev/plugin-stickers', { keepConfig: true })
    expect(uninstallRes.content).toContain('已保留配置')

    // Market errors become tool errors instead of throwing
    market.install.mockRejectedValueOnce(new Error('not in catalog'))
    const failRes = await run('market_install', { name: 'unlisted-pkg' })
    expect(failRes.isError).toBe(true)
    expect(failRes.content).toContain('market_install 失败：not in catalog')
  })
})
