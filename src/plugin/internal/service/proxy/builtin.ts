import type { BuiltinPlugin } from '../../../host'
import * as Proxy from '.'
import { proxySettings } from './settings'

export const builtin: BuiltinPlugin = {
  name: 'builtin:proxy',
  title: '代理',
  plugin: Proxy,
  // The config dialog tries an address before the entry is switched on
  standby: Proxy.ProxyTestRoutes,
  config: proxySettings,
  manifest: {
    category: 'service',
    icon: 'globe',
    description: {
      zh: '为插件网络请求（ctx.std.http）提供 HTTP / SOCKS5 代理；Bot 登录与媒体收发保持直连',
      en: 'HTTP / SOCKS5 proxy for plugin requests via ctx.std.http; bot login and media transfers connect directly',
    },
  },
}
