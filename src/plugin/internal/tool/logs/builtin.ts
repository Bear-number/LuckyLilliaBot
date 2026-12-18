import type { BuiltinPlugin } from '../../../host'
import { Logs } from '.'

export const builtin: BuiltinPlugin = {
  name: 'builtin:logs',
  title: '日志',
  plugin: Logs,
  manifest: {
    category: 'tool',
    icon: 'scroll-text',
    description: { zh: '实时查看、筛选运行日志并管理日志文件设置', en: 'View and filter live logs and manage log file settings' },
  },
}
