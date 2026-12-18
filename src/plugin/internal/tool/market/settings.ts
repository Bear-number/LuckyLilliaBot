import Schema from 'schemastery'
import type { BuiltinConfig } from '../../../host'
import { MARKET_PACKAGE } from './catalog'
import { isPackageName } from './registry'
import { DEFAULT_GITHUB_MIRRORS, isGitHubMirror } from './github-source'

export interface MarketSettings {
  registry: string
  mirrors: string[]
  catalog: string
  githubMirrors?: string[]
}

export const CNB_REGISTRY = 'https://npm.cnb.cool/luckylillia/i/-/packages'
const LEGACY_MIRRORS = [
  'https://registry.npmmirror.com',
  'https://mirrors.huaweicloud.com/repository/npm',
  'https://mirrors.cloud.tencent.com/npm',
]
export const DEFAULT_MIRRORS = [...LEGACY_MIRRORS, CNB_REGISTRY]

/** Some older configs saved the whole default list. Custom lists, including [], stay authoritative. */
function currentMirrors(mirrors: string[]): string[] {
  return mirrors.length === LEGACY_MIRRORS.length
    && mirrors.every((url, index) => sameUrl(url, LEGACY_MIRRORS[index])) ? [...DEFAULT_MIRRORS] : mirrors
}

export const MarketSchema: Schema<MarketSettings> = Schema.object({
  registry: Schema.string().role('link').default('https://registry.npmjs.org')
    .description('主源：优先用于获取插件目录和检查更新（默认 npm 官方源 https://registry.npmjs.org）；不可用时回退至镜像源并取最新版本'),
  mirrors: Schema.array(Schema.string().role('link')).default(DEFAULT_MIRRORS)
    .description('下载候选源：包含 npm 镜像及 LuckyLillia CNB 制品库。安装插件和依赖时按顺序查找所需版本，未命中时回退主源；自定义列表需保留 CNB 才能安装仅在 CNB 发布的包'),
  catalog: Schema.string().default(MARKET_PACKAGE)
    .description('提供插件列表和已审核版本的 npm 目录包，无特殊需求保持默认即可'),
  githubMirrors: Schema.array(Schema.string().role('link')).default(DEFAULT_GITHUB_MIRRORS)
    .description('GitHub 下载镜像前缀，按顺序尝试，最后直连 GitHub。支持 /github/ 等路径；留空仅直连'),
})

/** Every registry to use: the main one first, then the mirrors (Registries orders them per lookup) */
export const registriesOf = (settings: MarketSettings): string[] => [settings.registry, ...currentMirrors(settings.mirrors ?? [])]

const sameUrl = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '')

const isWebUrl = (value: string) => {
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) && !!url.hostname
  } catch {
    return false
  }
}

export const marketSettings: BuiltinConfig<MarketSettings> = {
  normalize(value) {
    const registry = value.registry?.trim()
    // Absent stays absent, so the default mirrors apply
    let mirrors: string[] | undefined
    if (Array.isArray(value.mirrors)) {
      mirrors = []
      // Blank rows the form leaves behind, repeats and the main registry itself add nothing; the schema then
      // rejects anything that is no string
      for (const raw of value.mirrors as unknown[]) {
        const mirror = typeof raw === 'string' ? raw.trim() : raw
        if (mirror === '') continue
        if (typeof mirror === 'string' && ((registry && sameUrl(mirror, registry)) || mirrors.some(other => sameUrl(other, mirror)))) continue
        mirrors.push(mirror as string)
      }
      if (mirrors.every(mirror => typeof mirror === 'string')) mirrors = currentMirrors(mirrors)
    }
    const githubMirrors = Array.isArray(value.githubMirrors)
      ? [...new Set(value.githubMirrors.map(raw => typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') + '/' : raw).filter(raw => raw !== '/'))]
      : undefined
    return { registry, mirrors, catalog: value.catalog?.trim(), ...(githubMirrors === undefined ? {} : { githubMirrors }) } as MarketSettings
  },
  check(value) {
    const issues: { path: string[]; message: string }[] = []
    if (!isWebUrl(value.registry)) issues.push({ path: ['registry'], message: '请填写 http:// 或 https:// 开头的有效地址' })
    for (const [index, mirror] of (value.mirrors ?? []).entries()) {
      if (!isWebUrl(mirror)) issues.push({ path: ['mirrors', String(index)], message: '请填写 http:// 或 https:// 开头的有效地址' })
    }
    if (!isPackageName(value.catalog)) issues.push({ path: ['catalog'], message: '请填写有效的 npm 包名，不能包含版本、URL 或文件路径' })
    for (const [index, mirror] of (value.githubMirrors ?? []).entries()) {
      if (!isGitHubMirror(mirror)) issues.push({ path: ['githubMirrors', String(index)], message: '请填写不含凭据、查询参数和片段的 HTTPS 镜像前缀，可包含路径' })
    }
    return issues
  },
}
