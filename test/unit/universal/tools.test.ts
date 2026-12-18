import { Context } from 'cordis'
import Schema from 'schemastery'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ToolContext, ToolDefinition } from '@luckylillia-dev/plugin-sdk'
import { ToolService, toJsonSchema } from '@/universal/tools'
import * as ToolsPlugin from '@/plugin/internal/service/tools'
import { builtinPlugins } from '@/plugin/internal'

let ctx: Context
let service: { dispose(): unknown }

const echo = (name: string, extra: Partial<ToolDefinition> = {}): ToolDefinition<{ text: string }> => ({
  name,
  description: `  echoes ${name}  `,
  parameters: Schema.object({ text: Schema.string().required().description('what to echo') }),
  readonly: true,
  async execute({ text }) {
    return { content: text }
  },
  ...extra,
})

const plugin = (apply: (ctx: Context) => void) => ({ inject: ['tools'], apply })

beforeEach(async () => {
  ctx = new Context()
  service = ctx.use(ToolService)
  await service
})

afterEach(async () => {
  await service.dispose()
})

describe('the tools service', () => {
  it('keeps tools by name and gives the model their JSON Schema', async () => {
    const dispose = ctx.tools.register(echo('zeta'))
    ctx.tool(echo('alpha'))
    expect(ctx.tools.list().map(tool => tool.name)).toEqual(['alpha', 'zeta'])
    expect(ctx.tools.list(tool => tool.name === 'zeta').map(tool => tool.name)).toEqual(['zeta'])
    expect(ctx.tools.get('alpha')!.description).toBe('  echoes alpha  ')
    expect(ctx.tools.get('missing')).toBeUndefined()
    expect(ctx.tools.specs()).toEqual([
      {
        name: 'alpha',
        description: 'echoes alpha',
        parameters: {
          type: 'object', properties: { text: { type: 'string', description: 'what to echo' } }, required: ['text'], additionalProperties: false,
        },
      },
      expect.objectContaining({ name: 'zeta' }),
    ])
    expect(ctx.tools.specs(tool => tool.name === 'zeta').map(spec => spec.name)).toEqual(['zeta'])

    const context: ToolContext = { session: { chat: 'mcp:test' }, signal: new AbortController().signal }
    expect(await ctx.tools.get('zeta')!.execute({ text: 'hi' }, context)).toEqual({ content: 'hi' })

    dispose()
    expect(ctx.tools.list().map(tool => tool.name)).toEqual(['alpha'])
  })

  it('hands each caller its own copy of the specs', () => {
    ctx.tool(echo('alpha'))
    const [spec] = ctx.tools.specs()
    delete (spec.parameters.properties as Record<string, unknown>).text
    spec.parameters.additionalProperties = true
    expect(ctx.tools.specs()[0].parameters).toMatchObject({ properties: { text: { type: 'string' } }, additionalProperties: false })
  })

  it('refuses a second tool of the same name until the first is gone', () => {
    const dispose = ctx.tool(echo('same'))
    expect(() => ctx.tool(echo('same'))).toThrow('a tool named same is registered already')
    dispose()
    ctx.tool(echo('same'))
    expect(ctx.tools.list()).toHaveLength(1)
  })

  it('removes the tools of a plugin when it stops', async () => {
    const fiber = ctx.use(plugin((ctx) => {
      ctx.tool(echo('mine'))
      ctx.tools.register(echo('also_mine'))
    }))
    await fiber
    ctx.tool(echo('host'))
    expect(ctx.tools.list().map(tool => tool.name)).toEqual(['also_mine', 'host', 'mine'])
    await fiber.dispose()
    expect(ctx.tools.list().map(tool => tool.name)).toEqual(['host'])
  })

  it('checks a tool when it is registered', () => {
    const cases: [unknown, string][] = [
      [undefined, 'a tool is an object'],
      [echo('bad name'), 'must match'],
      [echo('x'.repeat(65)), 'must match'],
      [echo('blank', { description: '  ' }), 'tool blank needs a description'],
      [echo('lazy', { execute: undefined as never }), 'tool lazy needs execute()'],
      [echo('flat', { parameters: Schema.string() as never }), 'the parameters of tool flat must be a Schema.object()'],
      [echo('plain', { parameters: { type: 'object' } as never }), 'the parameters of tool plain must be a Schema.object()'],
      [echo('fancy', { parameters: Schema.object({ when: Schema.any() }) }), 'fancy.when: schemastery type any cannot be given to a model'],
      [echo('picky', { parameters: Schema.object({ when: Schema.union([Schema.const(1), Schema.number()]) }) }), 'picky.when: only a union of constants is supported, got number'],
    ]
    for (const [def, message] of cases) expect(() => ctx.tools.register(def as ToolDefinition)).toThrow(message)
    expect(ctx.tools.list()).toEqual([])
  })

  it('converts the schemastery types a model understands', () => {
    const parameters = Schema.object({
      query: Schema.string().pattern(/^\w+$/).min(1).max(20).description('词'),
      limit: Schema.natural().max(50).default(10),
      ratio: Schema.number().min(0),
      deep: Schema.boolean(),
      tags: Schema.array(Schema.string()).max(3),
      meta: Schema.dict(Schema.number()),
      mode: Schema.union(['fast', 'slow']).required(),
      mixed: Schema.union([Schema.const(1), Schema.const('one')]),
    }).description({ zh: '参数', en: 'parameters' } as never)
    expect(toJsonSchema(parameters)).toEqual({
      type: 'object',
      description: '参数',
      default: {},
      properties: {
        query: { type: 'string', pattern: '^\\w+$', minLength: 1, maxLength: 20, description: '词' },
        limit: { type: 'integer', minimum: 0, maximum: 50, default: 10 },
        ratio: { type: 'number', minimum: 0 },
        deep: { type: 'boolean' },
        // schemastery's own defaults for an array and a dict
        tags: { type: 'array', items: { type: 'string' }, maxItems: 3, default: [] },
        meta: { type: 'object', additionalProperties: { type: 'number' }, default: {} },
        mode: { type: 'string', enum: ['fast', 'slow'] },
        mixed: { enum: [1, 'one'] },
      },
      required: ['mode'],
      additionalProperties: false,
    })
    // The top level's description and default are not part of a tool's spec
    ctx.tool(echo('described', { parameters: parameters.default({ mode: 'fast' }) }))
    expect(ctx.tools.specs()[0].parameters).not.toHaveProperty('description')
    expect(ctx.tools.specs()[0].parameters).not.toHaveProperty('default')
  })
})

describe('builtin:tools', () => {
  it('is a core builtin providing the tools service', async () => {
    const builtin = builtinPlugins.find(item => item.name === 'builtin:tools')!
    expect(builtin).toMatchObject({
      core: true, title: 'AI 工具', manifest: { category: 'service', service: { implements: ['tools'] } },
      npm: { name: '@luckylillia-dev/plugin-tools' },
    })
    expect(builtin.config).toBeUndefined()

    const app = new Context()
    const fiber = app.use(ToolsPlugin)
    await fiber
    expect(app.get('tools')).toBeDefined()
    await app.use(plugin(ctx => ctx.tool(echo('from_plugin'))))
    expect(app.tools.list().map(tool => tool.name)).toEqual(['from_plugin'])
    await fiber.dispose()
    expect(app.get('tools')).toBeUndefined()
  })
})
