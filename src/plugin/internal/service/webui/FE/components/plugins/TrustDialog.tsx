import React from 'react'
import { ShieldAlert } from 'lucide-react'
import { Portal } from '../common'
import { PluginStatus } from '../../types/plugins'
import { pluginTitle, SERVICE_LABEL } from './meta'

interface TrustDialogProps {
  plugin: PluginStatus
  onConfirm: () => void
  onCancel: () => void
}

/** Asked before a third-party package first runs: its code has the bot's rights. */
const TrustDialog: React.FC<TrustDialogProps> = ({ plugin, onConfirm, onCancel }) => {
  const services = plugin.service?.required ?? []
  return (
    <Portal>
      <div className="fixed inset-0 scrim flex items-center justify-center p-3 sm:p-4" style={{ zIndex: 9000 }} onClick={onCancel}>
        <div className="glass glass-thick r-window glass-pop w-full max-w-md max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
          <div className="p-4 sm:p-6 space-y-4">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center flex-shrink-0">
                <ShieldAlert size={20} />
              </div>
              <h3 className="text-base sm:text-lg font-semibold text-theme min-w-0 break-words [overflow-wrap:anywhere]">启用第三方插件 {pluginTitle(plugin)}？</h3>
            </div>
            <p className="text-sm text-theme-secondary">
              第三方插件与 Bot 运行在同一进程中，拥有相同的账号消息、文件读写与网络访问权限。请仅启用可信来源的插件。
            </p>
            {services.length > 0 && (
              <p className="text-sm text-theme-secondary break-words">
                所需服务：{services.map(service => (SERVICE_LABEL[service] ? `${SERVICE_LABEL[service]}（${service}）` : service)).join('、')}
              </p>
            )}
            <p className="text-xs text-theme-muted break-all">
              {plugin.name}{plugin.version ? ` · v${plugin.version}` : ''}。确认信任后不再重复询问。
            </p>
          </div>
          <div className="flex justify-end gap-2.5 sm:gap-3 p-4 sm:p-6 hairline-t">
            <button type="button" onClick={onCancel} className="px-4 sm:px-6 py-2 sm:py-2.5 text-theme-secondary hover:bg-theme-item rounded-xl font-medium transition-colors whitespace-nowrap shrink-0">取消</button>
            <button type="button" onClick={onConfirm} className="btn-primary whitespace-nowrap shrink-0">信任并启用</button>
          </div>
        </div>
      </div>
    </Portal>
  )
}

export default TrustDialog
