import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Plus, RefreshCw, X } from 'lucide-react'
import type {
  BotTargetKind,
  BotTargetOption,
  TargetInputProps,
  TargetMultiInputProps,
} from '@luckylillia-dev/plugin-sdk/webui'
import {
  findTargetMatch,
  formatTargetLabel,
  normalizeTargetId,
  normalizeTargetPlatform,
  useBotTargets,
} from '../../stores/targetsStore'
import { PLATFORM_LABEL } from '../plugins/meta'

const GAP = 4
const MAX_HEIGHT = 280

function matchesQuery(item: BotTargetOption, query: string): boolean {
  if (!query) return true
  const q = query.toLowerCase()
  return item.id.toLowerCase().includes(q)
    || !!item.name?.toLowerCase().includes(q)
    || !!item.remark?.toLowerCase().includes(q)
    || `${item.platform}:${item.id}`.toLowerCase().includes(q)
}

function splitTokens(raw: string): string[] {
  return raw.split(/[\s,，]+/).map(part => part.trim()).filter(Boolean)
}

function useDropdownPosition(
  open: boolean,
  anchorRef: React.RefObject<HTMLElement | null>,
  panelRef: React.RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  const [place, setPlace] = useState<React.CSSProperties>({})
  const [down, setDown] = useState(true)

  const measure = () => {
    const anchor = anchorRef.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      onClose()
      return
    }
    const below = window.innerHeight - rect.bottom - GAP * 2
    const above = rect.top - GAP * 2
    const fitsBelow = below >= 180 || below >= above
    setDown(fitsBelow)
    const left = Math.max(GAP, rect.left)
    const width = Math.min(Math.max(rect.width, 260), window.innerWidth - left - GAP)
    setPlace({
      left,
      width,
      maxWidth: Math.max(0, window.innerWidth - left - GAP),
      maxHeight: Math.min(MAX_HEIGHT, Math.max(120, fitsBelow ? below : above)),
      ...(fitsBelow ? { top: rect.bottom + GAP } : { bottom: window.innerHeight - rect.top + GAP }),
    })
  }

  useLayoutEffect(() => {
    if (open) measure()
  }, [open])

  useEffect(() => {
    if (!open) return
    const inside = (target: EventTarget | null) =>
      !!anchorRef.current?.contains(target as Node) || !!panelRef.current?.contains(target as Node)
    const onPointerDown = (e: PointerEvent) => {
      if (!inside(e.target)) onClose()
    }
    const onScroll = (e: Event) => {
      if (!panelRef.current?.contains(e.target as Node)) measure()
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', measure)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', measure)
    }
  }, [open])

  return { place, down }
}

const DropdownHeader: React.FC<{
  kind: BotTargetKind
  count: number
  loading: boolean
  partial: boolean
  onRefresh(): void
}> = ({ kind, count, loading, partial, onRefresh }) => (
  <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-theme-divider text-[11px] text-theme-muted">
    <span className="truncate">
      {loading
        ? `正在获取${kind === 'guild' ? '群' : '用户'}列表…`
        : `${kind === 'guild' ? '可选群' : '可选用户'} ${count} 个${partial ? '（部分账号拉取失败）' : ''}`}
    </span>
    <button
      type="button"
      onClick={e => {
        e.preventDefault()
        e.stopPropagation()
        onRefresh()
      }}
      disabled={loading}
      title="刷新列表"
      aria-label="刷新列表"
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-theme-secondary hover:text-theme hover:bg-theme-item disabled:opacity-50 transition-colors shrink-0"
    >
      <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
      <span>刷新</span>
    </button>
  </div>
)

const TargetOptionRow: React.FC<{
  id: string
  item: BotTargetOption
  active: boolean
  selected: boolean
  showPlatform: boolean
  onHover(): void
  onSelect(): void
}> = ({ id, item, active, selected, showPlatform, onHover, onSelect }) => {
  const displayName = formatTargetLabel(item)
  const hasSeparateName = displayName !== item.id
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      onMouseEnter={onHover}
      onClick={onSelect}
      className={`flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none transition-colors ${
        selected
          ? 'text-pink-600 dark:text-pink-400 font-medium'
          : 'text-theme'
      } ${active ? 'bg-pink-500/12' : ''}`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="truncate text-sm">{displayName}</span>
          {showPlatform && (
            <span className="px-1.5 py-0.5 rounded bg-theme-item text-[10px] font-normal text-theme-muted shrink-0">
              {PLATFORM_LABEL[item.platform] ?? item.platform}
            </span>
          )}
          {item.source === 'seen' && (
            <span className="px-1.5 py-0.5 rounded bg-theme-item text-[10px] font-normal text-theme-hint shrink-0">
              近期
            </span>
          )}
        </div>
        {hasSeparateName && (
          <div className="text-[11px] font-mono text-theme-muted truncate">{item.id}</div>
        )}
      </div>
      {selected && <Check size={14} className="shrink-0 text-pink-500" />}
    </div>
  )
}

/**
 * Editable single-target selector: users can type an arbitrary ID or search and pick a guild/user by name.
 */
export const TargetInput: React.FC<TargetInputProps> = ({
  kind,
  value,
  onChange,
  platforms,
  bots,
  placeholder,
  disabled,
  className = '',
  ariaLabel,
  ariaInvalid,
}) => {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [filtering, setFiltering] = useState(false)
  const [active, setActive] = useState(-1)
  const anchorRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const { items, allItems, partial, loading, refresh } = useBotTargets(kind, {
    platforms,
    bots,
    enabled: open || !!value.trim(),
  })

  const matched = useMemo(() => findTargetMatch(allItems, value, platforms), [allItems, value, platforms])
  const matchedName = matched ? formatTargetLabel(matched) : undefined
  const showInlineHint = !open && matchedName && matchedName !== value.trim()

  const query = filtering ? value.trim() : ''
  const filtered = useMemo(
    () => items.filter(item => matchesQuery(item, query)),
    [items, query],
  )
  const showPlatform = useMemo(
    () => new Set(filtered.map(item => item.platform)).size > 1,
    [filtered],
  )

  const close = () => {
    setOpen(false)
    setFiltering(false)
    setActive(-1)
  }

  const { place, down } = useDropdownPosition(open, anchorRef, panelRef, close)

  useEffect(() => {
    if (!open) return
    const list = listRef.current
    const row = list?.children[active] as HTMLElement | undefined
    if (!list || !row) return
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
    }
  }, [open, active])

  const selectItem = (item: BotTargetOption) => {
    onChange(item.id)
    close()
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        if (!open) {
          setOpen(true)
          setActive(filtered.length ? 0 : -1)
        } else if (filtered.length) {
          setActive(index => Math.min(filtered.length - 1, index + 1))
        }
        break
      case 'ArrowUp':
        if (!open || !filtered.length) return
        e.preventDefault()
        setActive(index => Math.max(0, index - 1))
        break
      case 'Enter':
        if (open && active >= 0 && active < filtered.length) {
          e.preventDefault()
          selectItem(filtered[active])
        } else if (open) {
          close()
        }
        break
      case 'Escape':
        if (!open) return
        e.preventDefault()
        e.stopPropagation()
        close()
        break
      case 'Tab':
        if (open) close()
        break
    }
  }

  return (
    <>
      <div
        ref={anchorRef}
        className={`input-field flex items-center gap-1.5 min-w-0 px-2.5 sm:px-2 py-1.5 ${disabled ? 'opacity-60 pointer-events-none' : ''} ${className}`}
      >
        <input
          ref={inputRef}
          value={value}
          disabled={disabled}
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-controls={open ? `${id}-list` : undefined}
          aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
          aria-label={ariaLabel}
          aria-invalid={ariaInvalid}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          onFocus={() => {
            if (disabled) return
            setOpen(true)
            setFiltering(false)
          }}
          onChange={e => {
            onChange(e.target.value)
            setOpen(true)
            setFiltering(true)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
          className="flex-1 min-w-0 bg-transparent outline-none text-sm text-theme placeholder:text-theme-hint"
        />
        {showInlineHint && (
          <span
            title={`${matchedName} (${value.trim()})`}
            className="hidden sm:inline-block max-w-[9rem] truncate text-xs text-theme-muted shrink-0"
          >
            {matchedName}
          </span>
        )}
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label={open ? '收起列表' : '展开列表'}
          onMouseDown={e => e.preventDefault()}
          onClick={() => {
            if (open) {
              close()
            } else {
              setOpen(true)
              setFiltering(false)
              inputRef.current?.focus()
            }
          }}
          className="p-0.5 text-theme-hint hover:text-theme transition-colors shrink-0"
        >
          <ChevronDown size={15} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {open && createPortal(
        <div
          ref={panelRef}
          onMouseDown={e => e.preventDefault()}
          style={{ ...place, zIndex: 10100 }}
          className={`fixed flex flex-col overflow-hidden glass glass-thick r-control glass-pop ${down ? 'origin-top' : 'origin-bottom'}`}
        >
          <DropdownHeader kind={kind} count={filtered.length} loading={loading} partial={partial} onRefresh={refresh} />
          <div ref={listRef} id={`${id}-list`} role="listbox" className="overflow-y-auto py-1 flex-1 min-h-0">
            {filtered.map((item, index) => (
              <TargetOptionRow
                key={`${item.platform}:${item.id}`}
                id={`${id}-${index}`}
                item={item}
                active={index === active}
                selected={value.trim() === item.id || normalizeTargetId(value.trim()) === `${item.platform}:${item.id}`}
                showPlatform={showPlatform}
                onHover={() => setActive(index)}
                onSelect={() => selectItem(item)}
              />
            ))}
            {filtered.length === 0 && (
              <div className="px-3 py-3 text-xs text-theme-muted text-center">
                {loading
                  ? '加载中…'
                  : query
                    ? `未找到匹配项，可直接保留手动输入 “${query}”`
                    : `暂无可选${kind === 'guild' ? '群' : '用户'}，可直接手动输入 ID`}
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}

/**
 * Editable multi-target selector: combines chips with name lookup, searchable dropdown selection,
 * arbitrary manual entry, and multi-line/comma-separated paste.
 */
export const TargetMultiInput: React.FC<TargetMultiInputProps> = ({
  kind,
  value,
  onChange,
  platforms,
  bots,
  prefixPlatform = false,
  placeholder,
  disabled,
  className = '',
  ariaLabel,
}) => {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [active, setActive] = useState(-1)
  const anchorRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const { items, allItems, partial, loading, refresh } = useBotTargets(kind, {
    platforms,
    bots,
    enabled: open || value.length > 0,
  })

  const query = draft.trim()
  const filtered = useMemo(
    () => items.filter(item => matchesQuery(item, query)),
    [items, query],
  )
  const showPlatform = useMemo(
    () => new Set(filtered.map(item => item.platform)).size > 1,
    [filtered],
  )

  const close = () => {
    setOpen(false)
    setActive(-1)
  }

  const { place, down } = useDropdownPosition(open, anchorRef, panelRef, close)

  useEffect(() => {
    if (!open) return
    const list = listRef.current
    const row = list?.children[active] as HTMLElement | undefined
    if (!list || !row) return
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
    }
  }, [open, active])

  const addTokens = (raw: string) => {
    const tokens = splitTokens(raw)
    if (!tokens.length) return
    const seen = new Set(value.map(normalizeTargetId))
    const next = [...value]
    for (const token of tokens) {
      const normalized = normalizeTargetId(token)
      if (!seen.has(normalized)) {
        seen.add(normalized)
        next.push(token)
      }
    }
    if (next.length !== value.length) onChange(next)
  }

  const isSelected = (item: BotTargetOption) => {
    const prefixed = `${normalizeTargetPlatform(item.platform)}:${item.id}`
    return value.some(entry => {
      const normalized = normalizeTargetId(entry)
      return normalized === item.id || normalized === prefixed
    })
  }

  const toggleItem = (item: BotTargetOption) => {
    const prefixed = `${normalizeTargetPlatform(item.platform)}:${item.id}`
    if (isSelected(item)) {
      onChange(value.filter(entry => {
        const normalized = normalizeTargetId(entry)
        return normalized !== item.id && normalized !== prefixed
      }))
    } else {
      const stored = prefixPlatform ? prefixed : item.id
      onChange([...value, stored])
    }
    setDraft('')
    setActive(-1)
    inputRef.current?.focus()
  }

  const removeAt = (index: number) => {
    onChange(value.filter((_, i) => i !== index))
  }

  const commitDraft = () => {
    if (!draft.trim()) {
      setDraft('')
      return
    }
    addTokens(draft)
    setDraft('')
    setActive(-1)
  }

  const exactOptionExists = query
    ? filtered.some(item => item.id === query || `${item.platform}:${item.id}` === normalizeTargetId(query))
    : false
  const canAddManual = !!query && !exactOptionExists

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        if (!open) {
          setOpen(true)
          setActive(filtered.length ? 0 : -1)
        } else if (filtered.length) {
          setActive(index => Math.min(filtered.length - 1, index + 1))
        }
        break
      case 'ArrowUp':
        if (!open || !filtered.length) return
        e.preventDefault()
        setActive(index => Math.max(0, index - 1))
        break
      case 'Enter':
        e.preventDefault()
        if (open && active >= 0 && active < filtered.length) {
          toggleItem(filtered[active])
        } else if (draft.trim()) {
          commitDraft()
        }
        break
      case ',':
      case '，':
        if (draft.trim()) {
          e.preventDefault()
          commitDraft()
        }
        break
      case 'Backspace':
        if (!draft && value.length > 0) {
          e.preventDefault()
          removeAt(value.length - 1)
        }
        break
      case 'Escape':
        if (!open) return
        e.preventDefault()
        e.stopPropagation()
        close()
        break
      case 'Tab':
        commitDraft()
        if (open) close()
        break
    }
  }

  return (
    <>
      <div
        ref={anchorRef}
        onClick={() => {
          if (disabled) return
          setOpen(true)
          inputRef.current?.focus()
        }}
        className={`input-field min-h-[2.5rem] flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 cursor-text ${disabled ? 'opacity-60 pointer-events-none' : ''} ${className}`}
      >
        {value.map((entry, index) => {
          const match = findTargetMatch(allItems, entry, platforms)
          const label = match ? formatTargetLabel(match) : undefined
          const hasName = !!label && label !== entry && label !== match?.id
          return (
            <span
              key={`${entry}-${index}`}
              title={hasName ? `${label} (${entry})` : entry}
              className="inline-flex items-center gap-1 max-w-full rounded-lg bg-theme-item px-2 py-0.5 text-xs text-theme"
            >
              {hasName && <span className="truncate max-w-[11rem]">{label}</span>}
              <span className={`font-mono truncate max-w-[11rem] ${hasName ? 'text-theme-muted text-[11px]' : ''}`}>
                {entry}
              </span>
              {!disabled && (
                <button
                  type="button"
                  aria-label={`移除 ${entry}`}
                  onMouseDown={e => e.preventDefault()}
                  onClick={e => {
                    e.stopPropagation()
                    removeAt(index)
                  }}
                  className="text-theme-hint hover:text-red-500 transition-colors shrink-0"
                >
                  <X size={12} />
                </button>
              )}
            </span>
          )
        })}
        <div className="flex items-center gap-1 flex-1 min-w-[9rem]">
          <input
            ref={inputRef}
            value={draft}
            disabled={disabled}
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            aria-controls={open ? `${id}-list` : undefined}
            aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
            aria-label={ariaLabel}
            placeholder={value.length ? '继续输入或下拉选择…' : placeholder}
            autoComplete="off"
            spellCheck={false}
            onFocus={() => {
              if (!disabled) setOpen(true)
            }}
            onBlur={e => {
              if (panelRef.current?.contains(e.relatedTarget as Node)) return
              commitDraft()
            }}
            onChange={e => {
              const raw = e.target.value
              if (/[\n,，]/.test(raw)) {
                addTokens(raw)
                setDraft('')
              } else {
                setDraft(raw)
              }
              setOpen(true)
              setActive(-1)
            }}
            onPaste={e => {
              const pasted = e.clipboardData.getData('text')
              if (/[\s,，]/.test(pasted)) {
                e.preventDefault()
                addTokens(draft + ' ' + pasted)
                setDraft('')
                setActive(-1)
              }
            }}
            onKeyDown={onKeyDown}
            className="flex-1 min-w-0 bg-transparent outline-none text-sm text-theme placeholder:text-theme-hint"
          />
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label={open ? '收起列表' : '展开列表'}
            onMouseDown={e => e.preventDefault()}
            onClick={e => {
              e.stopPropagation()
              if (open) close()
              else {
                setOpen(true)
                inputRef.current?.focus()
              }
            }}
            className="p-0.5 text-theme-hint hover:text-theme transition-colors shrink-0"
          >
            <ChevronDown size={15} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>
      {open && createPortal(
        <div
          ref={panelRef}
          onMouseDown={e => e.preventDefault()}
          style={{ ...place, zIndex: 10100 }}
          className={`fixed flex flex-col overflow-hidden glass glass-thick r-control glass-pop ${down ? 'origin-top' : 'origin-bottom'}`}
        >
          <DropdownHeader kind={kind} count={filtered.length} loading={loading} partial={partial} onRefresh={refresh} />
          <div ref={listRef} id={`${id}-list`} role="listbox" aria-multiselectable="true" className="overflow-y-auto py-1 flex-1 min-h-0">
            {canAddManual && (
              <div
                role="option"
                aria-selected={false}
                onClick={commitDraft}
                className="flex items-center gap-2 px-3 py-2 cursor-pointer text-sm text-pink-600 dark:text-pink-400 hover:bg-pink-500/12 border-b border-theme-divider/60"
              >
                <Plus size={14} className="shrink-0" />
                <span className="truncate">手动添加 <span className="font-mono">{query}</span></span>
              </div>
            )}
            {filtered.map((item, index) => (
              <TargetOptionRow
                key={`${item.platform}:${item.id}`}
                id={`${id}-${index}`}
                item={item}
                active={index === active}
                selected={isSelected(item)}
                showPlatform={showPlatform}
                onHover={() => setActive(index)}
                onSelect={() => toggleItem(item)}
              />
            ))}
            {filtered.length === 0 && !canAddManual && (
              <div className="px-3 py-3 text-xs text-theme-muted text-center">
                {loading
                  ? '加载中…'
                  : `暂无可选${kind === 'guild' ? '群' : '用户'}，可直接输入 ID 按回车或粘贴多个 ID`}
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
