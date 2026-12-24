import React from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useBots } from '../../stores/botsStore'
import { EntryScope, IdFilter, ScopeCombinator } from '../../types/plugins'
import { TargetMultiInput } from '../common/TargetPicker'
import { PLATFORM_LABEL, scopeSummary } from './meta'

interface ScopeEditorProps {
  value: EntryScope | undefined
  onChange: (scope: EntryScope | undefined) => void
}

type FilterMode = 'all' | IdFilter['mode']

const MODES: { value: FilterMode; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'allow', label: '仅限指定' },
  { value: 'deny', label: '排除指定' },
]

const COMBINATORS: { value: ScopeCombinator; label: string; hint: string }[] = [
  { value: 'or', label: '满足任一规则（OR）', hint: '任意一条规则命中即生效' },
  { value: 'and', label: '满足全部规则（AND）', hint: '所有规则同时满足才生效' },
]

function flatFieldsOf(scope: EntryScope | undefined): EntryScope {
  if (!scope) return {}
  const flat: EntryScope = {}
  if (scope.platforms?.length) flat.platforms = scope.platforms
  if (scope.bots?.length) flat.bots = scope.bots
  if (scope.guilds) flat.guilds = scope.guilds
  if (scope.users) flat.users = scope.users
  if (scope.direct === false) flat.direct = false
  return flat
}

/** Drops what lets everything through, as the bot does; undefined when nothing is left. For saving the draft. */
export function cleanScope(scope: EntryScope | undefined): EntryScope | undefined {
  if (!scope) return
  const result: EntryScope = {}
  if (scope.platforms?.length) result.platforms = scope.platforms
  if (scope.bots?.length) result.bots = scope.bots
  if (scope.guilds && (scope.guilds.mode === 'allow' || scope.guilds.ids.length)) result.guilds = scope.guilds
  if (scope.users && (scope.users.mode === 'allow' || scope.users.ids.length)) result.users = scope.users
  if (scope.direct === false) result.direct = false
  const hasFlat = Object.keys(result).length > 0

  if (scope.rules?.length) {
    const cleanedRules = scope.rules
      .map(rule => cleanScope(rule))
      .filter((rule): rule is EntryScope => rule !== undefined)
    if (cleanedRules.length === 1 && !hasFlat) {
      return cleanedRules[0]
    }
    if (cleanedRules.length >= 1) {
      result.match = scope.match === 'and' ? 'and' : 'or'
      result.rules = cleanedRules
    }
  }
  return Object.keys(result).length ? result : undefined
}

const toggled = (list: string[] | undefined, item: string, on: boolean) => {
  const rest = (list ?? []).filter(other => other !== item)
  return on ? [...rest, item] : rest
}

const FilterInput: React.FC<{
  kind: 'guild' | 'user'
  label: string
  hint: string
  platforms?: readonly string[]
  bots?: readonly string[]
  prefixPlatform?: boolean
  value: IdFilter | undefined
  onChange(value: IdFilter | undefined): void
}> = ({ kind, label, hint, platforms, bots, prefixPlatform, value, onChange }) => {
  const mode: FilterMode = value?.mode ?? 'all'
  const currentIds = value?.ids ?? []
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-sm text-theme w-12 flex-shrink-0">{label}</span>
        <div className="flex flex-wrap gap-1.5">
          {MODES.map(option => (
            <button
              key={option.value}
              type="button"
              onClick={() => onChange(option.value === 'all' ? undefined : { mode: option.value, ids: currentIds })}
              className={`px-3 py-1 rounded-full text-xs whitespace-nowrap transition-colors ${mode === option.value ? 'gradient-primary text-white' : 'bg-theme-item text-theme-secondary hover:text-theme'}`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {mode !== 'all' && (
        <TargetMultiInput
          kind={kind}
          value={currentIds}
          onChange={ids => onChange({ mode: mode as IdFilter['mode'], ids })}
          platforms={platforms}
          bots={bots}
          prefixPlatform={prefixPlatform}
          placeholder={hint}
          ariaLabel={`${label}筛选列表`}
        />
      )}
    </div>
  )
}

const RuleFields: React.FC<{ value: EntryScope; onChange(next: EntryScope): void }> = ({ value, onChange }) => {
  const bots = useBots(state => state.bots) ?? []
  const set = (patch: Partial<EntryScope>) => onChange({ ...value, ...patch })
  const platforms = [...new Set(['ntqq', 'qq', ...bots.map(bot => bot.platform), ...value.platforms ?? []])]
  const accounts = [...new Set([...bots.map(bot => bot.sid), ...value.bots ?? []])]
  const chip = (on: boolean) => `px-3 py-1 rounded-full text-xs whitespace-nowrap max-w-full truncate transition-colors ${on ? 'gradient-primary text-white' : 'bg-theme-item text-theme-secondary hover:text-theme'}`

  return (
    <div className="space-y-3.5">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-sm text-theme w-12 flex-shrink-0">平台</span>
        <div className="flex gap-1.5 flex-wrap flex-1 min-w-0 items-center">
          {platforms.map(platform => (
            <button key={platform} type="button" className={chip(!!value.platforms?.includes(platform))}
              onClick={() => set({ platforms: toggled(value.platforms, platform, !value.platforms?.includes(platform)) })}>
              {PLATFORM_LABEL[platform] ?? platform}
            </button>
          ))}
          <span className="text-xs text-theme-hint ml-1">不选则默认全部平台</span>
        </div>
      </div>
      {accounts.length > 1 && (
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-sm text-theme w-12 flex-shrink-0">账号</span>
          <div className="flex gap-1.5 flex-wrap flex-1 min-w-0 items-center">
            {accounts.map(sid => {
              const bot = bots.find(other => other.sid === sid)
              return (
                <button key={sid} type="button" className={chip(!!value.bots?.includes(sid))}
                  onClick={() => set({ bots: toggled(value.bots, sid, !value.bots?.includes(sid)) })}>
                  {bot?.name ? `${bot.name}（${bot.selfId}）` : sid}
                </button>
              )
            })}
            <span className="text-xs text-theme-hint ml-1">不选则默认全部账号</span>
          </div>
        </div>
      )}
      <FilterInput
        kind="guild"
        label="群"
        hint="输入或搜索群名/群号，支持下拉选择或粘贴多个；指定单平台可写 平台:群号"
        platforms={value.platforms}
        bots={value.bots}
        prefixPlatform={new Set(bots.map(bot => bot.platform)).size > 1 && (!value.platforms || value.platforms.length !== 1)}
        value={value.guilds}
        onChange={guilds => set({ guilds })}
      />
      <FilterInput
        kind="user"
        label="用户"
        hint="输入或搜索昵称/备注/QQ号，支持下拉选择或粘贴多个；指定单平台可写 平台:用户ID"
        platforms={value.platforms}
        bots={value.bots}
        prefixPlatform={new Set(bots.map(bot => bot.platform)).size > 1 && (!value.platforms || value.platforms.length !== 1)}
        value={value.users}
        onChange={users => set({ users })}
      />
      <label className="flex flex-wrap items-center gap-x-3 gap-y-1.5 cursor-pointer">
        <span className="text-sm text-theme w-12 flex-shrink-0">私聊</span>
        <input type="checkbox" className="switch-toggle" checked={value.direct !== false} onChange={e => set({ direct: e.target.checked ? undefined : false })} />
        <span className="text-xs text-theme-hint">关闭后不向该插件分发私聊消息</span>
      </label>
    </div>
  )
}

/**
 * Where a plugin takes messages and events from, as a draft: an empty "all but these" stays while its ids are typed.
 * Supports legacy single flat scopes as well as multi-rule AND / OR combinations. Save it through cleanScope().
 */
const ScopeEditor: React.FC<ScopeEditorProps> = ({ value, onChange }) => {
  const scope = value ?? {}
  const isMulti = Array.isArray(scope.rules) && scope.rules.length > 0
  const baseFlat = flatFieldsOf(scope)
  const hasBaseFlat = Object.keys(baseFlat).length > 0
  const match: ScopeCombinator = scope.match === 'and' ? 'and' : 'or'
  const rules = isMulti ? scope.rules! : []

  if (!isMulti) {
    return (
      <div className="space-y-4">
        <RuleFields value={scope} onChange={next => onChange(next)} />
        <div className="pt-1">
          <button
            type="button"
            onClick={() => onChange({ match: 'or', rules: [flatFieldsOf(scope), {}] })}
            className="btn-glass text-xs inline-flex items-center gap-1.5"
          >
            <Plus size={14} />
            添加规则组（AND / OR 组合）
          </button>
        </div>
      </div>
    )
  }

  const updateRule = (index: number, nextRule: EntryScope) => {
    const nextRules = rules.map((item, i) => (i === index ? nextRule : item))
    onChange({ ...baseFlat, match, rules: nextRules })
  }

  const removeRule = (index: number) => {
    const nextRules = rules.filter((_, i) => i !== index)
    if (nextRules.length <= 1 && !hasBaseFlat) {
      onChange(nextRules[0] ?? undefined)
      return
    }
    onChange({ ...baseFlat, match, rules: nextRules })
  }

  const addRule = () => {
    onChange({ ...baseFlat, match, rules: [...rules, {}] })
  }

  const activeCombinator = COMBINATORS.find(item => item.value === match) ?? COMBINATORS[0]

  return (
    <div className="space-y-4">
      {hasBaseFlat && (
        <div className="p-3.5 rounded-xl bg-theme-item/50 border border-theme-divider space-y-3">
          <div className="text-xs font-medium text-theme-secondary">基础公共条件（与下方规则组为 AND 关系）</div>
          <RuleFields
            value={baseFlat}
            onChange={nextFlat => onChange({ ...flatFieldsOf(nextFlat), match, rules })}
          />
        </div>
      )}

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {COMBINATORS.map(option => (
            <button
              key={option.value}
              type="button"
              onClick={() => onChange({ ...baseFlat, match: option.value, rules })}
              className={`px-3 py-1 rounded-full text-xs whitespace-nowrap transition-colors ${match === option.value ? 'gradient-primary text-white' : 'bg-theme-item text-theme-secondary hover:text-theme'}`}
            >
              {option.label}
            </button>
          ))}
          <span className="text-xs text-theme-hint ml-1">{activeCombinator.hint}</span>
        </div>
        <button
          type="button"
          onClick={addRule}
          className="btn-glass text-xs inline-flex items-center gap-1 whitespace-nowrap"
        >
          <Plus size={14} />
          添加规则
        </button>
      </div>

      <div className="space-y-3">
        {rules.map((rule, index) => {
          const preview = scopeSummary(cleanScope(rule))
          return (
            <div key={index} className="p-3.5 rounded-xl bg-theme-item/40 border border-theme-divider space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-semibold text-theme">规则 {index + 1}</span>
                  <span className="text-xs text-theme-hint truncate">{preview ?? '（未填写，保存时将忽略）'}</span>
                </div>
                <button
                  type="button"
                  onClick={() => removeRule(index)}
                  className="inline-flex items-center gap-1 text-xs text-red-500 hover:underline flex-shrink-0"
                  aria-label={`删除规则 ${index + 1}`}
                >
                  <Trash2 size={13} />
                  删除
                </button>
              </div>
              <RuleFields value={rule} onChange={nextRule => updateRule(index, nextRule)} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default ScopeEditor
