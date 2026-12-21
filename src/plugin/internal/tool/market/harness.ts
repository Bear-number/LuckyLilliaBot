import type { Context } from 'cordis'
import Schema from 'schemastery'
import type { PluginCategory } from '@luckylillia-dev/plugin-sdk'
import { PLUGIN_CATEGORIES } from '../../../host/manifest'
import type { PluginOrigin } from './origin'
import type { InstallOutcome, Market } from '.'

// Minimal Harness tool contract so builtin:market does not depend on @luckylillia-dev/plugin-harness.
interface HarnessSessionLike {
  readonly chat?: string
  readonly byOwner?: boolean
  readonly userId?: string
}

interface HarnessToolContext {
  session?: HarnessSessionLike
  signal?: AbortSignal
  progress?(text: string): void
}

interface HarnessToolResult {
  content: string
  details?: unknown
  isError?: boolean
}

interface HarnessToolDefinition<A = any> {
  name: string
  description: string
  parameters: Schema<any, A>
  policy?: 'allow' | 'ask' | 'deny'
  readonly?: boolean
  timeout?: number
  sessionApproval?: boolean
  preview?(args: NoInfer<A>, call: HarnessToolContext): string | Promise<string>
  execute(args: NoInfer<A>, call: HarnessToolContext): Promise<HarnessToolResult>
}

interface HarnessToolsService {
  register<A>(tool: HarnessToolDefinition<A>): () => void
}

const HARNESS_PACKAGE = '@luckylillia-dev/plugin-harness'

const ok = (content: string, details?: unknown): HarnessToolResult => ({ content, details })
const fail = (content: string): HarnessToolResult => ({ content, isError: true })
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

const CATEGORY_SCHEMA = Schema.union([
  Schema.const('all'),
  ...PLUGIN_CATEGORIES.map(cat => Schema.const(cat)),
]).default('all').description(`分类筛选（all 或 ${PLUGIN_CATEGORIES.join(' / ')}）`)

const ORIGIN_SCHEMA = Schema.union([
  Schema.const('all'),
  Schema.const('builtin'),
  Schema.const('third-party'),
]).default('all').description('来源筛选（all 全部、builtin 内置包、third-party 第三方插件）')

function formatInstallOutcome(outcome: InstallOutcome): string {
  const lines: string[] = []
  const verb = outcome.previous ? `已更新 ${outcome.name}（${outcome.previous} -> ${outcome.version}）` : `已安装 ${outcome.name}@${outcome.version}`
  lines.push(verb)

  if (outcome.dependencies?.length) {
    const depList = outcome.dependencies.map(dep => `${dep.name}@${dep.version}`).join('、')
    lines.push(`同时安装的依赖插件：${depList}`)
  }

  if (outcome.enable) {
    if (outcome.enable.status === 'enabled') {
      lines.push(`自动启用：成功（状态 ${outcome.enable.state ?? 'active'}）`)
    } else {
      lines.push(`自动启用：失败（${outcome.enable.error ?? '未知错误'}）`)
    }
  } else if (outcome.reload) {
    if (outcome.reload.status === 'reloaded') {
      lines.push('热重载：已完成，新版本已生效')
    } else if (outcome.reload.status === 'failed') {
      lines.push(`热重载失败：${outcome.reload.reason}`)
    } else {
      lines.push(`重载状态：${outcome.reload.status}`)
    }
  }

  if (outcome.entries?.length) {
    lines.push(`关联条目 ID：${outcome.entries.join('、')}`)
  }

  if (outcome.instances?.some(item => item.status === 'failed')) {
    const failed = outcome.instances.filter(item => item.status === 'failed').map(item => `${item.instance}: ${item.reason}`).join('；')
    lines.push(`部分实例应用失败：${failed}`)
  }

  return lines.join('\n')
}

/**
 * Registers market tools (`market_search`, `market_updates`, `market_install`, `market_uninstall`) into Harness's
 * optional `tools` service. When Harness is not installed, nothing is registered.
 */
export function registerMarketHarnessTools(ctx: Context, market: Market): void {
  ctx.inject(['tools' as never], (scope) => {
    const tools = ((scope as unknown as { tools?: HarnessToolsService }).tools
      ?? scope.get('tools' as never)) as HarnessToolsService | undefined
    if (!tools || typeof tools.register !== 'function') return
    const logger = scope.logger('market')

    const register = <A>(def: HarnessToolDefinition<A>) => {
      const rawExecute = def.execute
      def.execute = async (args, call) => {
        try {
          return await rawExecute(args, call)
        } catch (error) {
          logger.warn(`${def.name} 失败：${errorText(error)}`)
          return fail(`${def.name} 失败：${errorText(error)}`)
        }
      }
      try {
        scope.effect(() => tools.register(def))
      } catch (error) {
        logger.warn(`AI 工具 ${def.name} 未注册：${errorText(error)}`)
      }
    }

    register({
      name: 'market_search',
      description: '搜索 LuckyLillia 官方插件市场目录（按关键词、分类、来源筛选），返回包名、版本、标题、作者、安装状态与简介。找到包名后可用 market_install 安装或更新。',
      parameters: Schema.object({
        query: Schema.string().max(100).default('').description('搜索关键词（匹配包名、标题、简介、作者，留空列出全部）'),
        category: CATEGORY_SCHEMA,
        origin: ORIGIN_SCHEMA,
        page: Schema.natural().min(1).default(1).description('页码，从 1 开始，每页最多 20 条'),
      }),
      readonly: true,
      policy: 'allow',
      async execute({ query = '', category = 'all', origin = 'all', page = 1 }) {
        const result = await market.search(query.trim(), page, origin as PluginOrigin, category as PluginCategory | 'all')
        if (!result.items.length) {
          return ok(`插件市场中没有匹配「${query || '全部'}」的插件（共 ${result.total} 条）。`)
        }
        const lines = result.items.map((item) => {
          const status = item.installed
            ? item.installed === item.version
              ? `已安装 ${item.installed}`
              : `已安装 ${item.installed}，市场最新 ${item.version}`
            : '未安装'
          const kind = item.builtin ? '内置' : (item.category ?? 'other')
          const desc = item.description ? ` — ${item.description.replace(/\s+/g, ' ').trim().slice(0, 120)}` : ''
          return `- ${item.name}@${item.version} | ${item.title} [${kind}]（${status}，作者 ${item.author.name}）${desc}`
        })
        const shown = (page - 1) * 20 + result.items.length
        const more = shown < result.total ? `\n还有 ${result.total - shown} 个插件，传 page=${page + 1} 查看下一页。` : ''
        return ok(`插件市场共匹配 ${result.total} 个插件（第 ${page} 页，展示 ${result.items.length} 个）：\n${lines.join('\n')}${more}`, {
          total: result.total,
          page,
          items: result.items.map(item => ({ name: item.name, version: item.version, title: item.title, installed: item.installed })),
        })
      },
    })

    register({
      name: 'market_updates',
      description: '检查当前已安装的受管市场插件是否有可用更新（同时显示被阻断或已废弃提示）。',
      parameters: Schema.object({}),
      readonly: true,
      policy: 'allow',
      async execute() {
        const installed = market.installed().filter(pkg => pkg.managed)
        if (!installed.length) return ok('当前没有由插件市场管理的已安装插件。')
        const updates = await market.updates()
        const lines: string[] = []
        let updatable = 0
        for (const pkg of installed) {
          const info = updates[pkg.name]
          if (!info) continue
          if (info.update) {
            updatable++
            lines.push(`- [可更新] ${pkg.name}：${pkg.version} -> ${info.update}${pkg.title ? `（${pkg.title}）` : ''}`)
          } else if (info.blocked) {
            lines.push(`- [不可更新] ${pkg.name}@${pkg.version}：${info.blocked}`)
          } else if (info.error) {
            lines.push(`- [检查失败] ${pkg.name}@${pkg.version}：${info.error}`)
          } else if (info.deprecated) {
            lines.push(`- [已废弃] ${pkg.name}@${pkg.version}：${info.deprecated}`)
          }
        }
        if (!lines.length) {
          return ok(`已检查 ${installed.length} 个受管插件，均已是市场最新版本。`, { installed: installed.length, updatable: 0 })
        }
        return ok(`已检查 ${installed.length} 个受管插件（${updatable} 个可更新）：\n${lines.join('\n')}`, { installed: installed.length, updatable, updates })
      },
    })

    register({
      name: 'market_install',
      description: '从 LuckyLillia 官方插件市场安装或更新一个收录的插件（走官方白名单校验、自动安装缺失插件依赖、自动启用或热重载）。包名请先通过 market_search 确认。需要主人确认。',
      parameters: Schema.object({
        name: Schema.string().required().min(1).description('市场插件完整包名，例如 @luckylillia-dev/plugin-stickers'),
        version: Schema.string().description('可选：指定市场收录的精确版本号，省略则安装市场目录当前版本'),
      }),
      policy: 'ask',
      sessionApproval: false,
      timeout: 300_000,
      preview({ name, version }) {
        const pkgName = name.trim()
        const installed = market.installed().find(pkg => pkg.name === pkgName)
        if (installed) {
          return `从插件市场更新 ${pkgName}（当前 ${installed.version} -> ${version?.trim() || '市场最新版'}），完成后自动热重载`
        }
        return `从插件市场安装 ${pkgName}${version?.trim() ? `@${version.trim()}` : ''}（自动安装依赖并启用）`
      },
      async execute({ name, version }, call) {
        const pkgName = name.trim()
        const ver = version?.trim() || undefined
        const stopProgress = typeof call.progress === 'function'
          ? market.onProgress((tasks) => {
              const task = tasks[pkgName]
              if (!task) return
              const pct = task.percent !== undefined ? ` ${task.percent}%` : ''
              call.progress?.(`${pkgName}: ${task.detail}${pct}`)
            })
          : undefined
        try {
          const outcome = await market.install(pkgName, ver)
          return ok(formatInstallOutcome(outcome), outcome)
        } finally {
          stopProgress?.()
        }
      },
    })

    register({
      name: 'market_uninstall',
      description: '卸载一个已安装的市场第三方插件（内置插件和 Harness 自身不可卸载）。默认保留插件配置以便日后重装恢复。需要主人确认。',
      parameters: Schema.object({
        name: Schema.string().required().min(1).description('要卸载的插件包名'),
        keepConfig: Schema.boolean().default(true).description('是否保留已保存的插件配置，默认 true'),
      }),
      policy: 'ask',
      sessionApproval: false,
      timeout: 120_000,
      preview({ name, keepConfig = true }) {
        return `卸载市场插件 ${name.trim()}（${keepConfig ? '保留配置' : '同时删除配置'}）`
      },
      async execute({ name, keepConfig = true }) {
        const pkgName = name.trim()
        if (pkgName === HARNESS_PACKAGE) {
          return fail('不能通过 Harness 卸载 Harness 自身，请在 WebUI 中操作')
        }
        const result = await market.uninstall(pkgName, { keepConfig })
        const removedText = result.removed.length ? `，移除条目：${result.removed.join('、')}` : ''
        return ok(`已卸载插件 ${pkgName}（${keepConfig ? '已保留配置' : '已清除配置'}${removedText}）`, result)
      },
    })
  })
}
