import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from 'cordis'
import Database from '@cordisjs/database'
import SQLiteDriver from '@cordisjs/database-sqlite'
import Fs from '@cordisjs/fs'
import NodeFs from '@cordisjs/fs-node'
import { configPaths } from '@/common/configPaths'

export const name = 'database'

/**
 * `ctx.database` for the plugins: one SQLite file in the instance directory, up from the start, whichever account
 * logs in or none. The QQ account keeps its own tables in a database of its own (builtin:nt-protocol).
 */
export function apply(ctx: Context) {
  const file = configPaths.database()
  mkdirSync(path.dirname(file), { recursive: true })
  // The driver resolves the location of its file through std:fs
  ctx.use(Fs)
  ctx.use(NodeFs)
  ctx.use(Database)
  ctx.use(SQLiteDriver, { path: pathToFileURL(file).href })
}
