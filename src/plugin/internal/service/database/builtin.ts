import type { BuiltinPlugin } from '../../../host'
import * as DatabasePlugin from '.'

export const builtin: BuiltinPlugin = {
  // Every plugin keeping data injects `database`: switching it off would stop them all
  name: 'builtin:database',
  title: '数据库',
  plugin: DatabasePlugin,
  core: true,
  manifest: {
    category: 'service',
    icon: 'database',
    service: { implements: ['database', 'model'], labels: { database: '数据库' } },
    description: {
      zh: '为插件提供本地 SQLite 数据库存储，当前实例下所有账号共用',
      en: 'Provides local SQLite storage for plugins, shared across all accounts in the instance',
    },
  },
}
