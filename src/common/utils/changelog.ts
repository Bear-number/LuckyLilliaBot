export interface ChangelogEntry {
  readonly version: string
  readonly date?: string
  readonly body: string
}

const MAX_CHANGELOG_ENTRIES = 10
const MAX_CHANGELOG_BODY = 8000
const HEADING_PATTERN = /^(#{1,3})\s+(.+?)\s*$/gm
const SEMVER_PATTERN = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

export function normalizeSemver(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined
  const cleaned = raw.trim().replace(/^[vV]/, '')
  return SEMVER_PATTERN.test(cleaned) ? cleaned : undefined
}

/** SemVer 2.0.0 comparison (returns <0 when a < b, 0 when equal, >0 when a > b). */
export function compareSemver(a: string, b: string): number {
  const parse = (raw: string) => {
    const cleaned = raw.trim().replace(/^[vV]/, '')
    const [withoutBuild] = cleaned.split('+', 1)
    const dashIndex = withoutBuild.indexOf('-')
    const core = dashIndex >= 0 ? withoutBuild.slice(0, dashIndex) : withoutBuild
    const pre = dashIndex >= 0 ? withoutBuild.slice(dashIndex + 1) : ''
    return {
      nums: core.split('.').map(part => Number(part) || 0),
      pre: pre ? pre.split('.') : [],
    }
  }
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] - pb.nums[i]
  }
  if (!pa.pre.length && !pb.pre.length) return 0
  if (!pa.pre.length) return 1
  if (!pb.pre.length) return -1
  const len = Math.max(pa.pre.length, pb.pre.length)
  for (let i = 0; i < len; i++) {
    const sa = pa.pre[i]
    const sb = pb.pre[i]
    if (sa === undefined) return -1
    if (sb === undefined) return 1
    if (sa === sb) continue
    const na = /^\d+$/.test(sa) ? Number(sa) : undefined
    const nb = /^\d+$/.test(sb) ? Number(sb) : undefined
    if (na !== undefined && nb !== undefined) return na - nb
    if (na !== undefined) return -1
    if (nb !== undefined) return 1
    return sa < sb ? -1 : 1
  }
  return 0
}

/** Merge changelog lists by SemVer version (primary wins on duplicate versions) and sort newest-first. */
export function mergeChangelogs(
  primary?: readonly ChangelogEntry[],
  secondary?: readonly ChangelogEntry[],
): ChangelogEntry[] {
  const byVersion = new Map<string, ChangelogEntry>()
  for (const list of [secondary ?? [], primary ?? []]) {
    for (const item of list) {
      const version = normalizeSemver(item?.version)
      const body = item?.body?.trim()
      if (!version || !body) continue
      const prev = byVersion.get(version)
      const date = item.date ?? prev?.date
      byVersion.set(version, { version, ...(date ? { date } : {}), body })
    }
  }
  return [...byVersion.values()].sort((a, b) => compareSemver(b.version, a.version))
}

/**
 * Filter changelog entries strictly newer than `installedVersion` (`version > installedVersion`)
 * and at most `targetVersion` (`version <= targetVersion`), sorted newest-first across multiple versions.
 */
export function filterNewerChangelogs(
  entries?: readonly ChangelogEntry[],
  installedVersion?: string,
  targetVersion?: string,
): ChangelogEntry[] {
  const merged = mergeChangelogs(entries)
  if (!merged.length) return []
  const current = normalizeSemver(installedVersion)
  const target = normalizeSemver(targetVersion)
  return merged.filter(entry => {
    if (current && compareSemver(entry.version, current) <= 0) return false
    if (target && compareSemver(entry.version, target) > 0) return false
    return true
  })
}

function normalizeDate(raw?: string): string | undefined {
  if (!raw) return undefined
  const m = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/.exec(raw.trim())
  if (!m) return undefined
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined
  return `${m[1]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function parseVersionHeading(headingText: string): { version: string; date?: string } | undefined {
  const plain = headingText.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim()
  if (/^\[?unreleased\]?$/i.test(plain) || /^未发布/.test(plain)) return undefined
  const match = /^(?:@[a-z0-9._-]+\/[a-z0-9._-]+@|[a-z0-9._-]+@)?\[?[vV]?([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)\]?(?:\s*[-–—(（]?\s*(\d{4}[./-]\d{1,2}[./-]\d{1,2})\s*[)）]?)?/i.exec(plain)
  if (!match || !SEMVER_PATTERN.test(match[1])) return undefined
  const date = normalizeDate(match[2])
  return { version: match[1], ...(date ? { date } : {}) }
}

/** Parses standard Keep-a-Changelog / Changesets / Conventional-Changelog Markdown into versioned sections. */
export function parseChangelogMarkdown(markdown: string): ChangelogEntry[] {
  if (typeof markdown !== 'string' || !markdown.trim()) return []
  const source = markdown.replace(/\r\n?/g, '\n')
  const matches: { level: number; start: number; bodyStart: number; version: string; date?: string }[] = []
  for (const match of source.matchAll(HEADING_PATTERN)) {
    const parsed = parseVersionHeading(match[2])
    if (!parsed) continue
    matches.push({
      level: match[1].length,
      start: match.index!,
      bodyStart: match.index! + match[0].length,
      ...parsed,
    })
  }
  if (!matches.length) return []

  const targetLevel = Math.min(...matches.map(item => item.level))
  const versionHeadings = matches.filter(item => item.level === targetLevel)
  const allTopHeadings = [...source.matchAll(HEADING_PATTERN)]
    .filter(m => m[1].length <= targetLevel)
    .map(m => m.index!)

  const entries: ChangelogEntry[] = []
  const seen = new Set<string>()
  for (const current of versionHeadings) {
    if (seen.has(current.version)) continue
    const nextBoundary = allTopHeadings.find(idx => idx > current.start) ?? source.length
    let body = source
      .slice(current.bodyStart, nextBoundary)
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
      .trim()
    if (!body) continue
    if (body.length > MAX_CHANGELOG_BODY) body = `${body.slice(0, MAX_CHANGELOG_BODY - 1).trimEnd()}…`
    seen.add(current.version)
    entries.push({
      version: current.version,
      ...(current.date ? { date: current.date } : {}),
      body,
    })
    if (entries.length >= MAX_CHANGELOG_ENTRIES) break
  }
  return entries.sort((a, b) => compareSemver(b.version, a.version))
}
