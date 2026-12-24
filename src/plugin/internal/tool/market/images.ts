export type CatalogScreenshot = string | { readonly src: string; readonly caption?: string }

function imagePath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 2048 && value === value.trim()
    && !value.startsWith('/') && !/[:\\\u0000-\u001f\u007f]/.test(value)
    && !value.split('/').includes('..') && /\.(?:png|jpe?g|gif|webp|svg)$/i.test(value)
}

function imageWebUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048 || !/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(value)
    || /[\s\\\u0000-\u001f\u007f]/.test(value)) return false
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) && !!url.hostname && !url.username && !url.password
  } catch {
    return false
  }
}

export function isImageSource(value: unknown): value is string {
  return imagePath(value) || imageWebUrl(value)
}

export function isScreenshot(value: unknown): value is CatalogScreenshot {
  if (isImageSource(value)) return true
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as Record<string, unknown>
  if (!Object.keys(item).every(key => ['src', 'caption'].includes(key)) || !isImageSource(item.src)) return false
  return !Object.hasOwn(item, 'caption') || typeof item.caption === 'string' && item.caption.length > 0
    && item.caption.length <= 200 && item.caption === item.caption.trim() && !/[\u0000-\u001f\u007f]/.test(item.caption)
}

const GITHUB_REPO_PATTERN = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)$/
const encodeSegment = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)

export interface ImagePluginMeta {
  readonly name: string
  readonly version: string
  readonly repository?: string
  readonly github?: { readonly tag?: string } | unknown
}

/**
 * Resolves a package-relative image through jsDelivr's GitHub (`cdn + gh`) endpoint (`@<tag>` or `@v<version>`),
 * used directly for CNB / GitHub-hosted packages and as an automatic fallback when `/npm/` 404s.
 */
export function githubImageUrl(plugin: ImagePluginMeta, source: unknown): string | undefined {
  if (imageWebUrl(source)) return source
  if (!imagePath(source) || typeof plugin.repository !== 'string') return undefined
  const match = GITHUB_REPO_PATTERN.exec(plugin.repository.trim())
  if (!match) return undefined
  const [, owner, repo] = match
  const gh = plugin.github && typeof plugin.github === 'object' ? plugin.github as { tag?: unknown } : undefined
  const ref = typeof gh?.tag === 'string' && gh.tag.trim() ? gh.tag.trim() : `v${plugin.version}`
  try {
    const file = source.split('/').filter(part => part && part !== '.').map(encodeSegment).join('/')
    return `https://cdn.jsdelivr.net/gh/${encodeSegment(owner)}/${encodeSegment(repo)}@${encodeSegment(ref)}/${file}`
  } catch {
    return undefined
  }
}

/** Names and versions have already passed catalog validation; each filename remains a literal URL segment. */
export function imageUrl(plugin: ImagePluginMeta, source: unknown): string | undefined {
  if (imageWebUrl(source)) return source
  if (!imagePath(source)) return undefined
  if (plugin.github) return githubImageUrl(plugin, source)
  try {
    const file = source.split('/').filter(part => part && part !== '.').map(encodeSegment).join('/')
    return `https://cdn.jsdelivr.net/npm/${plugin.name}@${encodeSegment(plugin.version)}/${file}`
  } catch {
    return undefined
  }
}

export function previewImages(plugin: ImagePluginMeta & { screenshots?: readonly CatalogScreenshot[] }): { url: string; caption?: string }[] {
  const images: { url: string; caption?: string }[] = []
  for (const item of plugin.screenshots ?? []) {
    const url = imageUrl(plugin, typeof item === 'string' ? item : item.src)
    if (!url) continue
    const caption = typeof item === 'string' ? undefined : item.caption
    images.push({ url, ...(caption ? { caption } : {}) })
  }
  return images
}
