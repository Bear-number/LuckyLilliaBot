import type { BuiltinPlugin } from '../../../host'
import * as Tools from '.'

export const builtin: BuiltinPlugin = {
  // Plugins register their tools whenever they start: switching it off would drop them all
  name: 'builtin:tools',
  title: 'AI 工具',
  plugin: Tools,
  core: true,
  manifest: {
    category: 'service',
    icon: 'wrench',
    service: { implements: ['tools'], labels: { tools: 'AI 工具' } },
    description: {
      zh: '收集各插件提供给 AI 的工具，供 Harness、MCP 服务等调用',
      en: 'Collects the tools plugins offer to AI, for Harness, MCP servers and other callers',
    },
  },
}
