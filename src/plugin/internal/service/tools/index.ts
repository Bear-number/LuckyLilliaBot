import { Context } from 'cordis'
import { ToolService } from '../../../../universal/tools'

export const name = 'tools'

/**
 * `ctx.tools` and `ctx.tool()`: the tools plugins offer an AI, for whatever drives a model (harness, an MCP server)
 * to list and run. It has no settings; running a call, and who may, is up to the caller.
 */
export function apply(ctx: Context) {
  ctx.use(ToolService)
}
