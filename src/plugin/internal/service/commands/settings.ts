import Schema from 'schemastery'
import type { BuiltinConfig } from '../../../host'
import { DEFAULT_SETTINGS, type CommandSettings } from '../../../../universal/commands'
import { normalizePlatformId } from '../../../../common/platform'

export const CommandsSchema: Schema<CommandSettings> = Schema.object({
  prefixes: Schema.array(Schema.string()).default(DEFAULT_SETTINGS.prefixes).description('指令前缀：消息以任一前缀开头时按指令匹配'),
  bare: Schema.boolean().default(DEFAULT_SETTINGS.bare).description('允许不带前缀直接触发指令'),
  denyNotice: Schema.boolean().default(true).description('无权限触发指令时回复“你没有权限使用这个指令。”；关闭后静默忽略'),
  owners: Schema.array(Schema.string()).default([])
    .description('主人：拥有全部指令权限。NTQQ 填 QQ 号，QQ 官方机器人填用户 openid；选全部平台时按用户 ID 匹配'),
  permissions: Schema.array(Schema.object({
    owner: Schema.string().default('').description('指令所属的插件条目'),
    command: Schema.string().required().min(1).description('指令原名'),
    authority: Schema.union(['everyone', 'admin', 'owner']).required().description('使用权限'),
  })).default([]).description('指令权限；未单独设置时沿用插件默认权限'),
  aliases: Schema.array(Schema.object({
    owner: Schema.string().default('').description('指令所属的插件条目'),
    command: Schema.string().required().min(1).description('指令原名'),
    aliases: Schema.array(Schema.string()).default([]).description('额外的指令别名'),
  })).default([]).description('为指令添加自定义别名，原名与插件自带别名仍有效'),
}) as Schema<CommandSettings>

function normalizePermissions(rows: CommandSettings['permissions']) {
  const entries = new Map<string, NonNullable<CommandSettings['permissions']>[number]>()
  for (const row of rows ?? []) {
    const owner = row.owner.trim()
    const command = row.command.trim()
    if (command) entries.set(JSON.stringify([owner, command.toLowerCase()]), { owner, command, authority: row.authority })
  }
  return [...entries.values()]
}

function normalizeAliases(rows: CommandSettings['aliases']) {
  // Normalization runs before the schema. Leave malformed input for its field-level validation.
  if (rows != null && (!Array.isArray(rows) || rows.some(row =>
    !row || typeof row !== 'object'
    || (row.owner !== undefined && typeof row.owner !== 'string')
    || (row.command !== undefined && typeof row.command !== 'string')
    || (row.aliases !== undefined && (!Array.isArray(row.aliases) || row.aliases.some(alias => typeof alias !== 'string'))),
  ))) return rows
  const entries = new Map<string, NonNullable<CommandSettings['aliases']>[number]>()
  for (const row of rows ?? []) {
    const owner = (row.owner ?? '').trim()
    const command = (row.command ?? '').trim()
    const key = JSON.stringify([owner, command])
    const entry = entries.get(key) ?? { owner, command, aliases: [] }
    const seen = new Set([command, ...entry.aliases].map(name => name.toLowerCase()))
    for (const raw of row.aliases ?? []) {
      const alias = raw.trim()
      if (!alias || seen.has(alias.toLowerCase())) continue
      entry.aliases.push(alias)
      seen.add(alias.toLowerCase())
    }
    if (entry.aliases.length) entries.set(key, entry)
  }
  return [...entries.values()]
}

export const commandsSettings: BuiltinConfig<CommandSettings> = {
  // A blank row the list leaves behind is no prefix: `bare` says whether none is needed
  normalize: value => ({
    ...value,
    prefixes: (value.prefixes ?? []).map(prefix => prefix.trim()).filter(Boolean),
    owners: [...new Set((value.owners ?? []).map(owner => normalizePlatformId(owner.trim()))
      .filter(owner => owner && owner.indexOf(':') !== owner.length - 1))],
    permissions: normalizePermissions(value.permissions),
    aliases: normalizeAliases(value.aliases),
  }),
  check: value => (value.aliases ?? []).flatMap((row, index) => row.aliases.flatMap((alias, aliasIndex) =>
    /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(alias)
      ? [{ path: ['aliases', String(index), 'aliases', String(aliasIndex)], message: '每个别名只能填写一行，不能包含换行、制表符或其他控制字符' }]
      : [],
  )),
}
