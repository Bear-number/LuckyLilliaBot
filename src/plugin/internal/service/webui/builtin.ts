import type { BuiltinPlugin } from '../../../host'
import { WebUI } from './BE'

export const builtin: BuiltinPlugin = {
  // The way to manage everything else, so it has no switch; nor a restart, which would end the request asking for it
  name: 'builtin:webui',
  title: '页面设置',
  plugin: WebUI,
  manifest: {
    category: 'service',
    icon: 'globe',
    service: { implements: ['webuiServer'] },
    description: {
      zh: '提供 WebUI 管理界面、插件管理与扩展插槽，承载各插件的页面与接口',
      en: 'Provides the WebUI management interface, plugin management and extension slots for plugin pages and APIs',
    },
  },
  core: true,
}
