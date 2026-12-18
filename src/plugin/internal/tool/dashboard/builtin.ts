import type { BuiltinPlugin } from '../../../host'
import { Dashboard } from '.'

export const builtin: BuiltinPlugin = {
  name: 'builtin:dashboard',
  title: '状态面板',
  plugin: Dashboard,
  manifest: {
    category: 'tool',
    icon: 'layout-dashboard',
    description: {
      zh: '展示运行时间、进程与系统资源占用，并汇总各插件的状态卡片',
      en: 'Displays uptime, process and system resource usage, and status cards contributed by plugins',
    },
  },
}
