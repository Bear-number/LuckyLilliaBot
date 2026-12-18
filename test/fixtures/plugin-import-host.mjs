import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Context } from 'cordis'
import Timers from '../../src/universal/timer.ts'
import PluginService from '../../src/plugin/host/index.ts'

await fs.mkdir(path.resolve('output'), { recursive: true })
const root = await fs.mkdtemp(path.resolve('output/import-host-'))
const plugins = path.join(root, 'plugins')
const file = path.join(root, 'plugins.json')
await fs.mkdir(plugins)
globalThis.__importSmoke = []
async function fixture(name, files, dependencies = {}) {
  const dir = path.join(plugins, name)
  await fs.mkdir(dir)
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', type: 'module',
    main: 'index.js', exports: { '.': './index.js', './helpers': './helpers.js' }, llbot: { dependencies } }))
  for (const [name, content] of Object.entries(files)) await fs.writeFile(path.join(dir, name), content)
}
await fixture('provider', {
  'helpers.js': 'export const state = { value: 1 }',
  'index.js': `import { state } from './helpers.js'; export function apply(ctx) { state.value = 42; globalThis.__importSmoke.push('provider:' + state.value) }`,
})
await fixture('consumer', {
  'index.js': `import { state } from 'provider/helpers'; import { captured } from 'middle/helpers'; export function apply(ctx) { globalThis.__importSmoke.push('consumer:' + state.value + ':' + captured) }`,
}, { provider: '^1.0.0', middle: '^1.0.0' })
await fixture('middle', {
  'helpers.js': `import { state } from 'provider/helpers'; export const captured = state.value`,
  'index.js': `export { captured } from './helpers.js'; export function apply() {}`,
}, { provider: '^1.0.0' })
await fs.writeFile(file, JSON.stringify({ version: 1, entries: [], trusted: ['provider', 'consumer', 'middle'] }))
const ctx = new Context()
const timers = ctx.use(Timers)
await timers
let host
try {
  host = ctx.use(PluginService, { file, roots: [plugins] })
  await host
  const service = ctx.plugins
  const find = name => service.list().find(p => p.name === name)
  await service.enable(find('provider').id)
  await service.enable(find('middle').id)
  await service.enable(find('consumer').id)
  assert.equal(find('consumer').state, 'active')
  assert.deepEqual(globalThis.__importSmoke, ['provider:42', 'consumer:42:42'])
  await fs.writeFile(path.join(plugins, 'provider/index.js'), `import { state } from './helpers.js'; export function apply(ctx) { state.value = 84; globalThis.__importSmoke.push('provider:' + state.value) }`)
  await service.reload(find('provider').id)
  assert.deepEqual(globalThis.__importSmoke, ['provider:42', 'consumer:42:42', 'provider:84', 'consumer:84:84'])
  console.log('Host startup and provider/consumer reload passed without dependency links')
} finally {
  await host?.dispose()
  await timers.dispose()
  await fs.rm(root, { recursive: true, force: true })
}
