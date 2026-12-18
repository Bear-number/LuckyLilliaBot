import { Context, Service } from 'cordis'
import type { Schema, ToolDefinition, Tools, ToolSpec } from '@luckylillia-dev/plugin-sdk'

// The registry of the tools plugins offer an AI (builtin:tools): `ctx.tool()` and `ctx.tools`. It only keeps them and
// their JSON Schema; running a call (arguments, policies, approval, timeouts) is up to whoever drives the model, such
// as harness or an MCP server.

export const TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/

type JsonSchema = Record<string, unknown>

interface Entry {
  def: ToolDefinition
  spec: ToolSpec
}

export class ToolService extends Service implements Tools {
  private readonly entries = new Map<string, Entry>()

  constructor(ctx: Context) {
    super(ctx, 'tools')
    // reflect.mixin: ctx.mixin is gone in later cordis releases
    ctx.reflect.mixin('tools', ['tool'])
  }

  tool<A>(def: ToolDefinition<A>): () => void {
    return this.register(def)
  }

  /** this.ctx is the caller's context here, so the tool goes when the plugin that registered it does */
  register<A>(def: ToolDefinition<A>): () => void {
    const spec = specOf(def)
    if (this.entries.has(def.name)) throw new Error(`a tool named ${def.name} is registered already`)
    const entry: Entry = { def, spec }
    const dispose = this.ctx.effect(() => {
      if (this.entries.has(def.name)) throw new Error(`a tool named ${def.name} is registered already`)
      this.entries.set(def.name, entry)
      return () => {
        if (this.entries.get(def.name) === entry) this.entries.delete(def.name)
      }
    }, `ctx.tool(${JSON.stringify(def.name)})`)
    return () => void dispose()
  }

  list(filter?: (tool: ToolDefinition) => boolean): ToolDefinition[] {
    const all = this.sorted().map(entry => entry.def)
    return filter ? all.filter(filter) : all
  }

  get(name: string): ToolDefinition | undefined {
    return this.entries.get(name)?.def
  }

  specs(filter?: (tool: ToolDefinition) => boolean): ToolSpec[] {
    const all = this.sorted()
    return (filter ? all.filter(entry => filter(entry.def)) : all).map(entry => copy(entry.spec))
  }

  private sorted(): Entry[] {
    return [...this.entries.values()].sort((a, b) => a.def.name < b.def.name ? -1 : a.def.name > b.def.name ? 1 : 0)
  }
}

/** Every caller gets its own copy: one that edits a schema for its model must not change it for the others */
function copy<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copy) as T
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, copy(inner)])) as T
  }
  return value
}

function specOf(def: ToolDefinition): ToolSpec {
  if (!def || typeof def !== 'object') throw new TypeError('a tool is an object')
  if (typeof def.name !== 'string' || !TOOL_NAME.test(def.name)) throw new TypeError(`tool name ${JSON.stringify(def.name)} must match ${TOOL_NAME}`)
  if (typeof def.description !== 'string' || !def.description.trim()) throw new TypeError(`tool ${def.name} needs a description`)
  if (typeof def.execute !== 'function') throw new TypeError(`tool ${def.name} needs execute()`)
  if (typeof def.parameters !== 'function' || def.parameters.type !== 'object') throw new TypeError(`the parameters of tool ${def.name} must be a Schema.object()`)
  const parameters = toJsonSchema(def.parameters, def.name)
  delete parameters.default
  delete parameters.description
  return { name: def.name, description: def.description.trim(), parameters }
}

/**
 * The subset of schemastery a tool's parameters may use, as JSON Schema: object, string, number / natural /
 * integer, boolean, array, dict and a union of constants, with their description and default. Anything else throws,
 * so a tool fails when it is registered rather than when the model calls it.
 */
export function toJsonSchema(schema: Schema, path = 'parameters'): JsonSchema {
  const meta = schema.meta ?? {}
  const result = convert(schema, path)
  const description = typeof meta.description === 'string' ? meta.description
    : meta.description && typeof meta.description === 'object' ? (meta.description as Record<string, string>).zh ?? Object.values(meta.description)[0]
      : undefined
  if (description) result.description = description
  if (meta.default !== undefined && typeof meta.default !== 'function') result.default = meta.default
  return result
}

function convert(schema: Schema, path: string): JsonSchema {
  const meta = schema.meta ?? {}
  switch (schema.type) {
    case 'string': {
      const result: JsonSchema = { type: 'string' }
      if (meta.pattern) result.pattern = meta.pattern.source
      if (meta.min !== undefined) result.minLength = meta.min
      if (meta.max !== undefined) result.maxLength = meta.max
      return result
    }
    case 'number': {
      // natural() is number().step(1).min(0)
      const result: JsonSchema = { type: meta.step === 1 ? 'integer' : 'number' }
      if (meta.min !== undefined) result.minimum = meta.min
      if (meta.max !== undefined) result.maximum = meta.max
      return result
    }
    case 'boolean':
      return { type: 'boolean' }
    case 'const':
      return { enum: [schema.value] }
    case 'array': {
      const result: JsonSchema = { type: 'array', items: toJsonSchema(schema.inner!, `${path}[]`) }
      if (meta.min !== undefined) result.minItems = meta.min
      if (meta.max !== undefined) result.maxItems = meta.max
      return result
    }
    case 'dict':
      return { type: 'object', additionalProperties: toJsonSchema(schema.inner!, `${path}{}`) }
    case 'object': {
      const properties: Record<string, JsonSchema> = {}
      const required: string[] = []
      for (const [key, inner] of Object.entries(schema.dict ?? {})) {
        properties[key] = toJsonSchema(inner, `${path}.${key}`)
        if (inner.meta?.required) required.push(key)
      }
      return { type: 'object', properties, ...required.length ? { required } : {}, additionalProperties: false }
    }
    case 'union': {
      const values = (schema.list ?? []).map((item) => {
        if (item.type !== 'const') throw new TypeError(`${path}: only a union of constants is supported, got ${item.type}`)
        return item.value
      })
      if (!values.length) throw new TypeError(`${path}: an empty union`)
      const types = [...new Set(values.map(value => typeof value))]
      return types.length === 1 && ['string', 'number', 'boolean'].includes(types[0]) ? { type: types[0], enum: values } : { enum: values }
    }
    default:
      throw new TypeError(`${path}: schemastery type ${schema.type} cannot be given to a model`)
  }
}
