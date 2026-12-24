import React, { useEffect, useState } from 'react'
import type { PluginChangelogEntry } from '@luckylillia-dev/plugin-sdk/webui'
import { ArrowUpCircle, ExternalLink, X } from 'lucide-react'
import { filterNewerChangelogs } from '@shared/utils/changelog'
import { Portal } from '../common'
import { Lightbox, LightboxImage } from '../common/Lightbox'
import { Markdown } from '../common/Markdown'
import PluginIcon from './PluginIcon'

export interface PluginUpdatePrompt {
  name: string
  title: string
  installedVersion?: string
  targetVersion: string
  icon?: string
  iconUrl?: string
  fallbackIconUrl?: string
  repository?: string
  changelogs?: readonly PluginChangelogEntry[]
  onConfirm: () => void
}

/** Confirmation dialog shown before updating an installed plugin, displaying Markdown changelogs strictly newer than the installed version. */
const PluginUpdateDialog: React.FC<{ prompt: PluginUpdatePrompt; onClose(): void }> = ({ prompt, onClose }) => {
  const [viewing, setViewing] = useState<{ images: LightboxImage[]; index: number } | null>(null)
  const entries = filterNewerChangelogs(prompt.changelogs, prompt.installedVersion, prompt.targetVersion)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const handleConfirm = () => {
    const confirm = prompt.onConfirm
    onClose()
    confirm()
  }

  return (
    <Portal>
      <div className="fixed inset-0 scrim flex items-center justify-center p-3 sm:p-4" style={{ zIndex: 9000 }}>
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${prompt.title} 更新日志`}
          className="glass glass-thick r-window glass-pop w-full max-w-2xl max-h-[85vh] flex flex-col"
        >
          <div className="flex shrink-0 items-start gap-3 p-4 sm:gap-4 sm:p-6 hairline-b">
            <PluginIcon
              plugin={{ iconUrl: prompt.iconUrl, fallbackIconUrl: prompt.fallbackIconUrl, manifest: { icon: prompt.icon } }}
              className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl"
              fill="gradient-primary-br text-white"
              size={24}
            />
            <div className="flex-1 min-w-0">
              <h3 className="text-lg font-semibold text-theme break-words [overflow-wrap:anywhere]">
                {prompt.title} 更新说明
              </h3>
              <p className="text-xs text-theme-hint font-mono mt-0.5 break-all">
                {prompt.name}
                {prompt.installedVersion
                  ? ` · v${prompt.installedVersion} → v${prompt.targetVersion}`
                  : ` · v${prompt.targetVersion}`}
              </p>
            </div>
            <button
              type="button"
              title="关闭"
              aria-label="关闭"
              onClick={onClose}
              className="p-2 -m-2 shrink-0 text-theme-hint hover:text-theme transition-colors"
            >
              <X size={22} />
            </button>
          </div>

          <div className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-4">
            {entries.length > 1 && (
              <p className="text-xs text-theme-secondary">
                共包含 {entries.length} 个新版本的更新内容：
              </p>
            )}

            {entries.length > 0 ? (
              entries.map(entry => (
                <div
                  key={entry.version}
                  className="rounded-xl border border-theme-divider bg-black/[0.02] dark:bg-white/[0.03] p-3.5 sm:p-4 space-y-2.5"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-theme font-mono">v{entry.version}</span>
                    {entry.version === prompt.targetVersion && entries.length > 1 && (
                      <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-pink-100 dark:bg-pink-900/40 text-pink-700 dark:text-pink-300">
                        最新版本
                      </span>
                    )}
                    {entry.date && <span className="text-xs text-theme-hint font-mono">{entry.date}</span>}
                  </div>
                  <Markdown
                    source={entry.body}
                    className="text-sm"
                    onImage={(url, alt) => setViewing({ images: [{ url, caption: alt || undefined }], index: 0 })}
                  />
                </div>
              ))
            ) : (
              <p className="text-sm text-theme-muted py-4">该版本暂未提供更新说明。</p>
            )}
          </div>

          <div className="shrink-0 px-4 py-3 sm:px-6 sm:py-4 hairline-t flex flex-wrap items-center justify-between gap-3">
            {prompt.repository ? (
              <a
                href={prompt.repository}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-pink-500 hover:underline inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <ExternalLink size={15} />前往仓库查看
              </a>
            ) : <span />}

            <div className="flex items-center gap-2 ml-auto shrink-0">
              <button type="button" onClick={onClose} className="btn-glass text-sm whitespace-nowrap shrink-0">
                取消
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className="btn-primary text-sm inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <ArrowUpCircle size={16} />更新到 v{prompt.targetVersion}
              </button>
            </div>
          </div>
        </div>
      </div>

      {viewing && (
        <Lightbox
          images={viewing.images}
          index={viewing.index}
          onIndex={index => setViewing(prev => prev && { ...prev, index })}
          onClose={() => setViewing(null)}
        />
      )}
    </Portal>
  )
}

export default PluginUpdateDialog
