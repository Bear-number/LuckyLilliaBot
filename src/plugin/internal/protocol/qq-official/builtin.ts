import type { BuiltinPlugin } from '../../../host'
import * as QQOfficial from '.'
import { qqOfficialSettings } from './settings'
import { QQSetupRoutes } from './setupRoutes'

export const builtin: BuiltinPlugin = {
  name: 'builtin:qq-official',
  title: 'QQ 官方机器人',
  plugin: QQOfficial,
  standby: QQSetupRoutes,
  config: qqOfficialSettings,
  manifest: {
    category: 'protocol',
    icon: 'bot',
    description: {
      zh: '接入 QQ 开放平台官方机器人，支持扫码或 AppID 配置',
      en: 'Connects a QQ Open Platform official bot via QR code or AppID credentials',
    },
  },
}
