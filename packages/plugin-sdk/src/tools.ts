import type Schema from 'schemastery'

// `ctx.tools` / `ctx.tool()` (builtin:tools): the tools plugins offer an AI. The bot only keeps them; whoever drives a
// model (harness, an MCP server) lists them, decides who may run which, and runs them.

/**
 * `allow` runs it; `ask` waits for the owner's approval (harness: /y); `deny` refuses it. A caller's settings may
 * override it per tool.
 */
export type ToolPolicy = 'allow' | 'ask' | 'deny'

/** What a tool's result may hold besides text. */
export type ToolContentPart =
  | { type: 'text'; text: string }
  /** An http(s) or data: URL. QQ image links expire and refuse other sites, so send QQ images as data */
  | { type: 'image'; url: string }
  /** Sent along as a data: URL; the type is read from the bytes when left out */
  | { type: 'image'; data: ArrayBuffer | Uint8Array; mime?: string }

/** What a model is sent of a tool. */
export interface ToolSpec {
  name: string
  description: string
  /** JSON Schema of the arguments, an object */
  parameters: Record<string, unknown>
}

/** A model's call of a tool. */
export interface ToolCall {
  /** Pairs the call with its result */
  id: string
  name: string
  /** The raw JSON string the model wrote, not always valid: the caller parses and checks it */
  arguments: string
}

/**
 * Who a tool runs for. Harness passes its agent session; another caller makes its own, e.g. an MCP server with
 * `{ id: 'mcp:<client>', chat: 'mcp:<client>', byOwner: true }`. Only `chat` is always there: a tool that needs more
 * (a workspace, someone to send progress to) checks for it and refuses without.
 */
export interface ToolSession {
  /** Unique among the caller's sessions */
  readonly id?: string
  /** `<platform>:<selfId>/<channelId>` for a chat; another caller's own name otherwise, e.g. `mcp:<client>` */
  readonly chat: string
  /** The directory the caller works in (harness: the plugins under development) */
  readonly workspace?: string
  /**
   * Whether every message the running turn answers came from a bot owner, as `ctx.commands.isOwner()` (the command
   * settings' owners) has it. Missing: treat it as not an owner
   */
  readonly byOwner?: boolean
  /** The user id of the message being answered now, on the chat's platform */
  readonly userId?: string
  /** Sends a message to the chat at once, e.g. progress; missing where there is no chat */
  send?(text: string): Promise<void>
}

export interface ToolContext {
  session: ToolSession
  /** The model's call; missing when the tool is run otherwise */
  call?: ToolCall
  signal: AbortSignal
  /** Progress for whoever watches the run (harness: the owner's /status), not for the model */
  progress?(text: string): void
}

export interface ToolResult {
  /** For the model; the caller may cut it to its limit */
  content: string | ToolContentPart[]
  /** For logs and pages */
  details?: unknown
  isError?: boolean
}

export interface ToolDefinition<A = any> {
  /** `a-z A-Z 0-9 _ -`, at most 64 characters, unique; snake_case by convention */
  name: string
  /** For the model: what it does, what the parameters mean, what it returns and when not to use it */
  description: string
  /** Turned into JSON Schema at registration: object, string, number / natural / integer, boolean, array, dict, a union of constants */
  parameters: Schema<any, A>
  /** Default: `allow` for a read-only tool, `ask` otherwise */
  policy?: ToolPolicy
  /** Reads only: may run in parallel with other read-only calls */
  readonly?: boolean
  /** Milliseconds, default 60 seconds */
  timeout?: number
  /** Harness: `/y!` may allow it for the rest of the session; default true */
  sessionApproval?: boolean
  /** When policy is `ask`, return false to auto-allow safe calls (e.g. whitelisted read-only exec commands) */
  needsApproval?(args: A, context: ToolContext): boolean | Promise<boolean>
  /** What the owner is asked to approve; default: the name and the arguments */
  preview?(args: A, context: ToolContext): string | Promise<string>
  /** `args` are parsed and checked against `parameters` by the caller */
  execute(args: A, context: ToolContext): Promise<ToolResult>
}

export interface Tools {
  /** Throws for an invalid tool or a name in use. Returns its disposal; the registering plugin's disposal removes it anyway */
  register<A>(tool: ToolDefinition<A>): () => void
  /** The same as `ctx.tool()` and register() */
  tool<A>(tool: ToolDefinition<A>): () => void
  /** By name */
  list(filter?: (tool: ToolDefinition) => boolean): ToolDefinition[]
  get(name: string): ToolDefinition | undefined
  /** What a model is sent, by name; each call gets its own copy */
  specs(filter?: (tool: ToolDefinition) => boolean): ToolSpec[]
}

declare module 'cordis' {
  interface Context {
    tools: Tools
    /** Registers a tool for the AI; needs `tools` in `inject` */
    tool<A>(tool: ToolDefinition<A>): () => void
  }
}
