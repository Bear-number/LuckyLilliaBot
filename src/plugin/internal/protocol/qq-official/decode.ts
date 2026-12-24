import h from '@satorijs/element'
import { Channel } from '@satorijs/protocol'
import type { SatoriEvent } from '../../../../universal/types'
import type { PassiveReplies } from './passive'
import type { UserNames } from './users'
import {
  Attachment, ChatType, ChannelType, GatewayPayload, GroupEvent, GroupMemberEvent, Guild, GuildChannel, GuildMember,
  GuildMessage, Interaction, JoinRequest, Mention, MessageDeletion, MessageElement, MessageReaction, User, UserEvent,
  UserMessage,
} from './types'

export interface DecodeHost {
  readonly selfId: string
  readonly passive: PassiveReplies
  /** How the platform names the bot in mentions; learned from the first mention flagged `is_you` */
  botOpenid?: string
  /** Names seen before, for the events that come without one */
  readonly names?: UserNames
  event(type: string, data: Partial<SatoriEvent>): SatoriEvent
  /** Join requests are answered by their id alone, so where each came from is kept */
  registerJoinRequest?(requestId: string, groupOpenid: string, memberOpenid: string): void
}

export interface GuildDecodeHost {
  readonly selfId: string
  readonly passive: PassiveReplies
  /** The bot's user id in guilds, as READY reports it */
  guildUserId?: string
  readonly names?: UserNames
  event(type: string, data: Partial<SatoriEvent>): SatoriEvent
}

export interface GuildDecodeOptions {
  /** A private bot with every guild message subscribed gets each @ message twice */
  skipAtMessages?: boolean
}

const PRIVATE_PREFIX = 'private:'

export const privateChannel = (openid: string) => PRIVATE_PREFIX + openid

/** The openid of a `private:` channel, or undefined for a group. */
export function privateTarget(channelId: string): string | undefined {
  return channelId.startsWith(PRIVATE_PREFIX) ? channelId.slice(PRIVATE_PREFIX.length) : undefined
}

/** Events of groups, C2C and the bot itself, which the `qq` bot reports; the rest belong to guilds. */
export const GROUP_EVENTS = new Set([
  'GROUP_AT_MESSAGE_CREATE', 'GROUP_MESSAGE_CREATE', 'C2C_MESSAGE_CREATE', 'GROUP_ADD_ROBOT', 'GROUP_DEL_ROBOT',
  'FRIEND_ADD', 'FRIEND_DEL', 'GROUP_MSG_RECEIVE', 'GROUP_MSG_REJECT', 'C2C_MSG_RECEIVE', 'C2C_MSG_REJECT',
  'GROUP_MEMBER_ADD', 'GROUP_MEMBER_UPDATE', 'GROUP_MEMBER_REMOVE', 'GROUP_JOIN_REQUEST',
])

/** Whether an INTERACTION_CREATE comes from a guild */
export const isGuildInteraction = (payload: GatewayPayload) => (payload.d as Interaction | undefined)?.chat_type === ChatType.Channel

export function decodeDispatch(host: DecodeHost, payload: GatewayPayload): SatoriEvent | undefined {
  switch (payload.t) {
    case 'GROUP_AT_MESSAGE_CREATE':
      return decodeGroupMessage(host, payload.d, true)
    case 'GROUP_MESSAGE_CREATE':
      return decodeGroupMessage(host, payload.d, false)
    case 'C2C_MESSAGE_CREATE':
      return decodePrivateMessage(host, payload.d)
    case 'GROUP_ADD_ROBOT':
    case 'GROUP_DEL_ROBOT': {
      const data: GroupEvent = payload.d
      const added = payload.t === 'GROUP_ADD_ROBOT'
      // A welcome message replies to this event
      const referrer = added ? rememberEvent(host, payload, 'group', data.group_openid, data.timestamp) : undefined
      return host.event(added ? 'guild-added' : 'guild-removed', {
        referrer,
        guild: { id: data.group_openid },
        channel: { id: data.group_openid, type: Channel.Type.TEXT },
        operator: data.op_member_openid ? { id: data.op_member_openid } : undefined,
      })
    }
    case 'GROUP_MSG_RECEIVE':
    case 'GROUP_MSG_REJECT': {
      const data: GroupEvent = payload.d
      const receive = payload.t === 'GROUP_MSG_RECEIVE'
      const referrer = receive ? rememberEvent(host, payload, 'group', data.group_openid, data.timestamp) : undefined
      return host.event(receive ? 'group-msg-receive' : 'group-msg-reject', {
        referrer,
        guild: { id: data.group_openid },
        channel: { id: data.group_openid, type: Channel.Type.TEXT },
        operator: data.op_member_openid ? { id: data.op_member_openid } : undefined,
      })
    }
    case 'FRIEND_ADD':
    case 'FRIEND_DEL': {
      const data: UserEvent = payload.d
      const added = payload.t === 'FRIEND_ADD'
      const channelId = privateChannel(data.openid)
      const referrer = added ? rememberEvent(host, payload, 'c2c', channelId, data.timestamp) : undefined
      return host.event(added ? 'friend-added' : 'friend-deleted', {
        referrer,
        user: decodeUser(host, data.openid),
        channel: { id: channelId, type: Channel.Type.DIRECT },
      })
    }
    case 'C2C_MSG_RECEIVE': {
      // Nothing for plugins beyond the internal event, but a reply may cite it
      const data: UserEvent = payload.d
      rememberEvent(host, payload, 'c2c', privateChannel(data.openid), data.timestamp)
      return
    }
    case 'GROUP_MEMBER_ADD':
    case 'GROUP_MEMBER_UPDATE':
    case 'GROUP_MEMBER_REMOVE':
      return decodeGroupMember(host, payload)
    case 'GROUP_JOIN_REQUEST':
      return decodeJoinRequest(host, payload.d)
    case 'INTERACTION_CREATE':
      return decodeInteraction(host, payload)
  }
}

export function decodeGuildDispatch(host: GuildDecodeHost, payload: GatewayPayload, options: GuildDecodeOptions = {}): SatoriEvent | undefined {
  switch (payload.t) {
    case 'AT_MESSAGE_CREATE':
      if (options.skipAtMessages) return
      return decodeGuildMessage(host, payload.d)
    case 'MESSAGE_CREATE':
    case 'DIRECT_MESSAGE_CREATE':
      return decodeGuildMessage(host, payload.d)
    case 'MESSAGE_DELETE':
    case 'PUBLIC_MESSAGE_DELETE':
    case 'DIRECT_MESSAGE_DELETE':
      if (payload.t === 'PUBLIC_MESSAGE_DELETE' && options.skipAtMessages) return
      return decodeDeletion(host, payload.d)
    case 'MESSAGE_REACTION_ADD':
    case 'MESSAGE_REACTION_REMOVE': {
      const data: MessageReaction = payload.d
      // Reactions to posts and comments of forums have no message to point at
      if (data.target?.type !== 'ReactionTargetType_MSG' && data.target?.type !== 0) return
      return host.event(payload.t === 'MESSAGE_REACTION_ADD' ? 'reaction-added' : 'reaction-removed', {
        message: { id: data.target.id, content: `${data.emoji.type}:${data.emoji.id}` },
        user: guildUser(host, { id: data.user_id }),
        channel: { id: data.channel_id, type: Channel.Type.TEXT },
        guild: { id: data.guild_id },
      })
    }
    case 'CHANNEL_CREATE':
    case 'CHANNEL_UPDATE':
    case 'CHANNEL_DELETE': {
      const data: GuildChannel = payload.d
      const type = { CHANNEL_CREATE: 'channel-added', CHANNEL_UPDATE: 'channel-updated', CHANNEL_DELETE: 'channel-deleted' }[payload.t]
      return host.event(type, {
        guild: { id: data.guild_id },
        channel: decodeChannel(data),
        operator: data.op_user_id ? { id: data.op_user_id } : undefined,
      })
    }
    case 'GUILD_CREATE':
    case 'GUILD_UPDATE':
    case 'GUILD_DELETE': {
      const data: Guild = payload.d
      const type = { GUILD_CREATE: 'guild-added', GUILD_UPDATE: 'guild-updated', GUILD_DELETE: 'guild-deleted' }[payload.t]
      return host.event(type, {
        guild: decodeGuild(data),
        operator: data.op_user_id ? { id: data.op_user_id } : undefined,
      })
    }
    case 'GUILD_MEMBER_ADD':
    case 'GUILD_MEMBER_UPDATE':
    case 'GUILD_MEMBER_REMOVE':
    // Undocumented; taken like GUILD_MEMBER_REMOVE
    case 'GUILD_MEMBER_DELETE': {
      const data: GuildMember = payload.d
      const type = payload.t === 'GUILD_MEMBER_ADD' ? 'guild-member-added'
        : payload.t === 'GUILD_MEMBER_UPDATE' ? 'guild-member-updated' : 'guild-member-removed'
      const member = decodeGuildMember(host, data)
      return host.event(type, {
        guild: { id: data.guild_id ?? '' },
        member,
        user: member.user,
        operator: data.op_user_id ? { id: data.op_user_id } : undefined,
      })
    }
    case 'INTERACTION_CREATE': {
      const data: Interaction = payload.d
      const resolved = data.data?.resolved
      if (!resolved || !data.channel_id) return
      const userId = resolved.user_id
      if (payload.id) {
        host.passive.remember({ id: payload.id, kind: 'event', scope: 'guild', channelId: data.channel_id, at: data.timestamp ? parseTime(data.timestamp) : Date.now() })
      }
      return host.event('interaction/button', {
        referrer: payload.id ? { event_id: payload.id } : undefined,
        button: { id: resolved.button_id ?? '', data: resolved.button_data } as SatoriEvent['button'],
        user: userId ? guildUser(host, { id: userId }) : undefined,
        channel: { id: data.channel_id, type: Channel.Type.TEXT },
        guild: data.guild_id ? { id: data.guild_id } : undefined,
      })
    }
  }
}

function decodeGroupMessage(host: DecodeHost, data: UserMessage, atBot: boolean): SatoriEvent | undefined {
  const groupId = data.group_openid ?? data.group_id
  if (!groupId) return
  const at = parseTime(data.timestamp)
  // The platform may push the same message twice
  if (!host.passive.remember({ id: data.id, kind: 'message', scope: 'group', channelId: groupId, at })) return
  rememberRef(host, data)
  learnSelf(host, data.mentions)

  const elements = decodeContent(host, data)
  // GROUP_AT_MESSAGE_CREATE strips the mention of the bot from content; put it back where it was
  if (atBot && !(elements[0]?.type === 'at' && elements[0].attrs.id === host.selfId)) {
    elements.unshift(h.at(host.selfId))
  }
  const quote = decodeQuote(host, data)
  if (quote) elements.unshift(quote)
  rememberWords(host, data)

  const userId = data.author.member_openid ?? data.author.id
  const user = decodeUser(host, userId, data.author.username, data.author.bot)
  return host.event('message-created', {
    referrer: { msg_id: data.id },
    message: { id: data.id, content: elements.join(''), created_at: at },
    user,
    member: {
      user,
      nick: user.name,
      roles: data.author.member_role ? [{ id: data.author.member_role, name: data.author.member_role }] : undefined,
    },
    channel: { id: groupId, type: Channel.Type.TEXT },
    guild: { id: groupId },
  })
}

function decodePrivateMessage(host: DecodeHost, data: UserMessage): SatoriEvent | undefined {
  const userId = data.author.user_openid ?? data.author.id
  const channelId = privateChannel(userId)
  const at = parseTime(data.timestamp)
  if (!host.passive.remember({ id: data.id, kind: 'message', scope: 'c2c', channelId, at })) return
  rememberRef(host, data)

  const elements = decodeContent(host, data)
  const quote = decodeQuote(host, data)
  if (quote) elements.unshift(quote)
  rememberWords(host, data)
  return host.event('message-created', {
    referrer: { msg_id: data.id },
    message: { id: data.id, content: elements.join(''), created_at: at },
    user: decodeUser(host, userId, data.author.username, data.author.bot),
    channel: { id: channelId, type: Channel.Type.DIRECT },
  })
}

function decodeGroupMember(host: DecodeHost, payload: GatewayPayload): SatoriEvent {
  const data: GroupMemberEvent = payload.d
  const type = payload.t === 'GROUP_MEMBER_ADD' ? 'guild-member-added'
    : payload.t === 'GROUP_MEMBER_UPDATE' ? 'guild-member-updated' : 'guild-member-removed'
  const user = decodeUser(host, data.user?.id ?? data.member_openid, data.user?.username ?? data.member?.nick, data.user?.bot)
  return host.event(type, {
    guild: { id: data.group_openid },
    channel: { id: data.group_openid, type: Channel.Type.TEXT },
    user,
    member: {
      user,
      nick: data.member?.nick ?? user.name,
      roles: data.member?.roles?.map(id => ({ id })) ?? [],
      joined_at: data.member?.joined_at ? parseTime(data.member.joined_at) : (data.timestamp ? data.timestamp * 1000 : undefined),
    },
    operator: data.op_member_openid ? { id: data.op_member_openid } : undefined,
  })
}

function decodeJoinRequest(host: DecodeHost, data: JoinRequest): SatoriEvent | undefined {
  if (!data.group_openid) return
  host.registerJoinRequest?.(data.join_request_id, data.group_openid, data.member_openid)
  const verify = data.verify_info
  const content = verify?.verify_message
    ?? verify?.review_qa_list?.map(qa => `${qa.question}: ${qa.answer}`).join('\n')
    ?? ''
  return host.event('guild-member-request', {
    // The request id answers it: handleGuildMemberRequest(messageId, ...)
    message: { id: data.join_request_id, content },
    user: decodeUser(host, data.member_openid, data.username, data.bot),
    guild: { id: data.group_openid },
    channel: { id: data.group_openid, type: Channel.Type.TEXT },
    operator: data.op_member_openid ? { id: data.op_member_openid } : undefined,
    timestamp: data.timestamp ? data.timestamp * 1000 : (data.apply_at ? parseTime(data.apply_at) : Date.now()),
  })
}

function decodeInteraction(host: DecodeHost, payload: GatewayPayload): SatoriEvent | undefined {
  const data: Interaction = payload.d
  const resolved = data.data?.resolved
  // Interactions other than buttons and menus carry no button to report
  if (!resolved) return
  const userId = data.group_member_openid ?? data.user_openid ?? resolved.user_id
  const group = data.chat_type === ChatType.Group ? data.group_openid : undefined
  const channelId = group ?? (data.chat_type === ChatType.Direct && userId ? privateChannel(userId) : undefined)
  if (!channelId) return
  if (payload.id) {
    host.passive.remember({
      id: payload.id,
      kind: 'event',
      scope: group ? 'group' : 'c2c',
      channelId,
      at: data.timestamp ? parseTime(data.timestamp) : Date.now(),
    })
  }
  return host.event('interaction/button', {
    referrer: payload.id ? { event_id: payload.id } : undefined,
    button: { id: resolved.button_id ?? '', data: resolved.button_data } as SatoriEvent['button'],
    user: userId ? decodeUser(host, userId) : undefined,
    channel: { id: channelId, type: group ? Channel.Type.TEXT : Channel.Type.DIRECT },
    guild: group ? { id: group } : undefined,
  })
}

// Channels of a guild DM: guild `<source guild>_<dm guild>`, channel `<dm guild>_<dm channel>`
function guildPlace(data: Partial<GuildMessage>) {
  return data.direct_message
    ? {
      guild: { id: `${data.src_guild_id}_${data.guild_id}` },
      channel: { id: `${data.guild_id}_${data.channel_id}`, type: Channel.Type.DIRECT },
    }
    : {
      guild: { id: data.guild_id! },
      channel: { id: data.channel_id!, type: Channel.Type.TEXT },
    }
}

function decodeGuildMessage(host: GuildDecodeHost, data: GuildMessage): SatoriEvent | undefined {
  const place = guildPlace(data)
  const at = parseTime(data.timestamp)
  if (!host.passive.remember({ id: data.id, kind: 'message', scope: 'guild', channelId: place.channel.id, at })) return
  const elements = decodeGuildContent(host, data)
  const user = guildUser(host, data.author)
  return host.event('message-created', {
    referrer: { msg_id: data.id },
    message: { id: data.id, content: elements.join(''), created_at: at },
    user,
    member: data.member ? { user, nick: data.member.nick, roles: data.member.roles?.map(id => ({ id })) } : undefined,
    ...place,
  })
}

export function decodeGuildContent(host: GuildDecodeHost, data: GuildMessage): h[] {
  const elements: h[] = []
  if (data.message_reference?.message_id) elements.push(h('quote', { id: data.message_reference.message_id }))
  const content = data.content ?? ''
  let last = 0
  for (const match of content.matchAll(/<@!?(\w+)>|<emoji:(\d+)>|<#(\w+)>/g)) {
    if (match.index > last) elements.push(h.text(content.slice(last, match.index)))
    last = match.index + match[0].length
    if (match[3]) elements.push(h('sharp', { id: match[3] }))
    else if (match[2]) elements.push(h('face', { id: match[2] }))
    else elements.push(h.at(match[1] === host.guildUserId ? host.selfId : match[1]))
  }
  if (last < content.length) elements.push(h.text(content.slice(last)))
  for (const attachment of data.attachments ?? []) elements.push(decodeAttachment(attachment))
  return elements
}

function decodeDeletion(host: GuildDecodeHost, data: MessageDeletion): SatoriEvent | undefined {
  const message = data.message
  if (!message?.id) return
  return host.event('message-deleted', {
    message: { id: message.id },
    user: message.author ? guildUser(host, message.author) : undefined,
    operator: data.op_user ? { id: data.op_user.id } : undefined,
    ...guildPlace(message),
  })
}

export function decodeGuild(guild: Guild) {
  return { id: guild.id, name: guild.name, avatar: guild.icon }
}

export function decodeChannel(channel: GuildChannel) {
  const type = channel.type === ChannelType.Voice ? Channel.Type.VOICE
    : channel.type === ChannelType.Group ? Channel.Type.CATEGORY : Channel.Type.TEXT
  return { id: channel.id, name: channel.name, type, parent_id: channel.parent_id, position: channel.position }
}

export function decodeGuildMember(host: { names?: UserNames }, member: GuildMember) {
  const user = member.user ? guildUser(host, member.user) : undefined
  return {
    user,
    nick: member.nick,
    roles: member.roles?.map(id => ({ id })),
    joined_at: member.joined_at ? parseTime(member.joined_at) : undefined,
  }
}

export function guildUser(host: { names?: UserNames }, user: Partial<User> & { id: string }) {
  if (user.username) host.names?.set('qqguild', user.id, user.username)
  return {
    id: user.id,
    name: user.username ?? host.names?.get('qqguild', user.id),
    avatar: user.avatar,
    is_bot: user.bot,
  }
}

// <@openid> and <@all> as documented for GROUP_MESSAGE_CREATE; the qqbot-at forms are what sending uses now. A QQ face
// comes as <faceType=1,faceId="13",ext="<base64 of {"text":"[呲牙]"}>">, which the platform documents nowhere
const MENTION = /<@!?([^>\s]+)>|<qqbot-at-user\s+id="([^"]+)"\s*\/>|<qqbot-at-everyone\s*\/>|<faceType=(\d+),faceId="(\d*)"(?:,ext="([^"]*)")?>/g

function decodeContent(host: DecodeHost, data: UserMessage): h[] {
  const elements: h[] = []
  const mentions = data.mentions ?? []
  for (const mention of mentions) {
    const id = mention.member_openid ?? mention.user_openid ?? mention.id
    if (id && mention.username && !mention.is_you) host.names?.set('qq', id, mention.username)
  }
  const content = data.content ?? ''
  const forward = (data.message_type === 102 || /^===\s*消息\s*1\s*===/m.test(content))
    ? decodeRenderedForward(content)
    : undefined
  if (forward) {
    elements.push(forward)
    for (const attachment of data.attachments ?? []) elements.push(decodeAttachment(attachment))
    return elements
  }
  let last = 0
  for (const match of content.matchAll(MENTION)) {
    if (match.index > last) elements.push(h.text(content.slice(last, match.index)))
    last = match.index + match[0].length
    if (match[3] !== undefined) {
      const faceEl = decodeFace(match[4], match[5], match[3])
      if (faceEl) elements.push(faceEl)
      continue
    }
    const id = match[1] ?? match[2]
    if (!id || id === 'all') {
      elements.push(h('at', { type: 'all' }))
      continue
    }
    const mention = mentions.find(item => item.member_openid === id || item.user_openid === id || item.id === id)
    if (id === host.botOpenid || mention?.is_you) {
      elements.push(h.at(host.selfId))
    } else if (mention || match[2]) {
      elements.push(h.at(id, mention?.username ? { name: mention.username } : {}))
    } else {
      // Not a mention the platform vouches for: keep what the user typed
      elements.push(h.text(match[0]))
    }
  }
  if (last < content.length) elements.push(h.text(content.slice(last)))
  // A message that is only an attachment arrives with a lone space
  while (elements.length && elements[0].type === 'text' && !elements[0].attrs.content.trim()) elements.shift()
  for (const attachment of data.attachments ?? []) elements.push(decodeAttachment(attachment))
  return elements
}

/** The face's name is in `ext`, base64 of `{"text":"[呲牙]"}`; the brackets may be missing. */
function decodeFace(id: string, ext?: string, faceType?: string): h | undefined {
  let rawText = ''
  let name = ''
  try {
    const text = ext ? JSON.parse(Buffer.from(ext, 'base64').toString('utf8'))?.text : undefined
    if (typeof text === 'string' && text.trim()) {
      rawText = text.trim()
      name = rawText.replace(/^\[(.*)\]$/, '$1').replace(/^\//, '')
    }
  } catch {}
  // Market/super faces (`faceType=4, faceId=""`) carry no image URL or ID from QQ Official, only the fallback label in `ext`
  if (!id) {
    return rawText ? h.text(rawText) : (name ? h.text(`[${name}]`) : undefined)
  }
  // QQ Official prepends `<faceType=6,faceId="0",ext="eyJ0ZXh0IjoiIn0=">` as an empty placeholder alongside custom sticker images
  if (faceType === '6' && id === '0' && !name) {
    return undefined
  }
  return h('face', name ? { id, name } : { id })
}

function decodeAttachment(attachment: Attachment): h {
  const url = absoluteUrl(attachment.url)
  const type = attachment.content_type ?? ''
  if (type.startsWith('image')) {
    return h.image(url, { width: attachment.width, height: attachment.height })
  }
  if (type === 'voice' || type.startsWith('audio')) {
    // The voice itself is silk; the platform also offers it converted to wav
    return h.audio(attachment.voice_wav_url ? absoluteUrl(attachment.voice_wav_url) : url)
  }
  if (type.startsWith('video')) return h.video(url)
  return h.file(url, { title: attachment.filename })
}

// message_type 103: msg_elements holds the quoted message, rendered as text by the platform. It names no author, so
// the author comes from the messages seen and sent before, the bot's own included
function decodeQuote(host: DecodeHost, data: UserMessage): h | undefined {
  const ref = sceneValue(data, 'ref_msg_idx')
  if (!ref && data.message_type !== 103) return
  const quoted = data.msg_elements?.[0]
  const id = (ref && host.passive.messageIdOf(ref)) || ref || quoted?.msg_idx || ''
  const children = quoted ? decodeQuotedElement(quoted) : []
  const author = quoteAuthor(host, quoted, ref || quoted?.msg_idx, channelOf(data))
  if (author) children.unshift(author)
  return h('quote', { id }, children)
}

function quoteAuthor(host: DecodeHost, quoted: MessageElement | undefined, ref: string | undefined, channelId: string): h | undefined {
  const given = quoted?.author
  const givenId = given?.member_openid ?? given?.user_openid ?? given?.id
  if (givenId) {
    const self = givenId === host.botOpenid || givenId === host.selfId
    const user = decodeUser(host, self ? host.selfId : givenId, given?.member_nickname ?? given?.username, given?.bot)
    return h('author', { id: user.id, name: user.name, avatar: user.avatar, ...self ? { self: true } : {} })
  }
  // A quoted message that quotes another comes as a TMP_ index of its own: then only its words tell
  const known = (ref ? host.passive.authorOf(ref) : undefined)
    ?? (quoted?.content ? host.passive.authorByContent(channelId, quotedText(quoted.content)) : undefined)
  if (!known) return
  return h('author', {
    id: known.id,
    name: known.name ?? host.names?.get('qq', known.id),
    avatar: `https://q.qlogo.cn/qqapp/${host.selfId}/${known.id}/640`,
    ...known.self ? { self: true } : {},
  })
}

const INLINE_FACE = /<faceType=(\d+),faceId="(\d*)"(?:,ext="([^"]*)")?>/g

/** Decodes inline QQ `<faceType=...>` tags inside rendered forward/quote text while keeping plain text intact. */
function decodeFaceText(text: string): h[] {
  if (!text) return []
  const out: h[] = []
  let last = 0
  for (const match of text.matchAll(INLINE_FACE)) {
    if (match.index > last) out.push(h.text(text.slice(last, match.index)))
    last = match.index + match[0].length
    const faceEl = decodeFace(match[2], match[3], match[1])
    if (faceEl) out.push(faceEl)
  }
  if (last < text.length) out.push(h.text(text.slice(last)))
  return out
}

/**
 * Decodes a platform-rendered attachment line inside forward messages, e.g.:
 * `[附件1] 类型:图片 文件名:a.jpg 尺寸:1966x2622 大小:461.7KB URL:https://multimedia.nt.qq.com.cn/download?...`
 */
function decodeInlineAttachment(line: string): h | undefined {
  const match = /^\s*\[附件\d+\]\s*(.+)$/.exec(line)
  if (!match) return undefined
  const body = match[1]
  const urlMatch = /(?:^|\s)URL:(https?:\/\/\S+)/i.exec(body)
  if (!urlMatch) return undefined
  const url = absoluteUrl(urlMatch[1])
  const type = /(?:^|\s)类型:(\S+)/.exec(body)?.[1] ?? ''
  const filename = /(?:^|\s)文件名:(\S+)/.exec(body)?.[1]
  const sizeMatch = /(?:^|\s)尺寸:(\d+)x(\d+)/i.exec(body)
  if (type.startsWith('图片')) {
    const attrs = sizeMatch ? { width: Number(sizeMatch[1]), height: Number(sizeMatch[2]) } : {}
    return h.image(url, attrs)
  }
  if (type.startsWith('视频')) return h.video(url)
  if (type.startsWith('语音') || type.startsWith('音频')) return h.audio(url)
  return h.file(url, filename ? { title: filename } : {})
}

function splitTopAssociatedBlocks(lines: string[]): string[][] {
  const itemLines: { index: number; indent: number }[] = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)---\s*第\d+条\s*---\s*$/.exec(lines[i])
    if (m) itemLines.push({ index: i, indent: m[1].length })
  }
  if (!itemLines.length) return []
  const baseIndent = Math.min(...itemLines.map(item => item.indent))
  const topStarts = itemLines.filter(item => item.indent === baseIndent).map(item => item.index)
  const blocks: string[][] = []
  for (let i = 0; i < topStarts.length; i++) {
    const end = i + 1 < topStarts.length ? topStarts[i + 1] : lines.length
    blocks.push(lines.slice(topStarts[i] + 1, end))
  }
  return blocks
}

function decodeAssociatedForward(lines: string[], title?: string, depth = 0): h | undefined {
  if (depth > 8) return undefined
  const blocks = splitTopAssociatedBlocks(lines)
  if (!blocks.length) return undefined
  const nodes: h[] = []
  for (const block of blocks) {
    const node = decodeNodeLines(block, depth + 1)
    if (node.children.length) nodes.push(node)
  }
  if (!nodes.length) return undefined
  return h('message', { forward: true, ...(title ? { title } : {}) }, nodes)
}

function decodeNodeLines(lines: string[], depth = 0): h {
  let authorName = ''
  let msgType = ''
  const contentLines: string[] = []
  const media: h[] = []
  const assocLines: string[] = []
  let inContent = false
  let inAssoc = false

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (inAssoc) {
      assocLines.push(rawLine)
      continue
    }
    if (!trimmed) {
      if (inContent) contentLines.push('')
      continue
    }
    if (/^\[关联消息\]\s*$/.test(trimmed)) {
      inContent = false
      inAssoc = true
      continue
    }
    const contentMatch = /^\[消息内容\]\s?(.*)$/.exec(trimmed)
    if (contentMatch) {
      inContent = true
      if (contentMatch[1]) contentLines.push(contentMatch[1])
      continue
    }
    const senderMatch = /^\[发送者\]\s*(.*)$/.exec(trimmed)
    if (senderMatch) {
      inContent = false
      if (senderMatch[1]) authorName = senderMatch[1].trim()
      continue
    }
    const typeMatch = /^\[消息类型\]\s*(.*)$/.exec(trimmed)
    if (typeMatch) {
      inContent = false
      if (typeMatch[1]) msgType = typeMatch[1].trim()
      continue
    }
    const att = decodeInlineAttachment(trimmed)
    if (att) {
      inContent = false
      media.push(att)
      continue
    }
    if (inContent) contentLines.push(trimmed)
  }

  const children: h[] = []
  if (authorName) children.push(h('author', { name: authorName }))
  const text = contentLines.join('\n').trim()
  const titleMatch = /^\[(.*聊天记录)\]$/.exec(text)
  const isNestedForward = msgType.includes('合并转发') || Boolean(titleMatch)

  if (assocLines.length > 0 && isNestedForward) {
    const nested = decodeAssociatedForward(assocLines, titleMatch?.[1], depth)
    if (nested) {
      if (text && !titleMatch) children.push(...decodeFaceText(text))
      children.push(nested)
      children.push(...media)
      return h('message', {}, children)
    }
  }

  if (text) children.push(...decodeFaceText(text))
  children.push(...media)
  if (assocLines.length > 0) {
    for (const rawLine of assocLines) {
      const nestedAtt = decodeInlineAttachment(rawLine.trim())
      if (nestedAtt) children.push(nestedAtt)
    }
  }
  return h('message', {}, children)
}

/**
 * Decodes a direct forward message (`message_type: 102`) rendered by QQ Official into plain text:
 * `[群聊的聊天记录]\n=== 消息 1 ===\n[消息内容] ...\n[发送者] ...\n[附件1] 类型:图片 ... URL:...`
 */
function decodeRenderedForward(text: string): h | undefined {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const starts: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (/^===\s*消息\s*\d+\s*===\s*$/.test(lines[i])) starts.push(i)
  }
  if (!starts.length) return undefined
  const bodySlice = lines.slice(starts[0]).join('\n')
  if (!/\[(?:发送者|附件\d+|消息内容)\]/.test(bodySlice)) return undefined
  // A single `=== 消息 1 ===` block without `[发送者]` or `[附件N]` is a normal quote rendering, not a direct forward
  if (starts.length === 1 && !/\[(?:发送者|附件\d+)\]/.test(bodySlice)) return undefined

  const headerLine = lines.slice(0, starts[0]).map(l => l.trim()).filter(Boolean)[0] ?? ''
  const titleMatch = /^\[(.*聊天记录)\]$/.exec(headerLine)

  const nodes: h[] = []
  for (let i = 0; i < starts.length; i++) {
    const end = i + 1 < starts.length ? starts[i + 1] : lines.length
    const node = decodeNodeLines(lines.slice(starts[i] + 1, end), 0)
    if (node.children.length) nodes.push(node)
  }
  if (!nodes.length) return undefined
  return h('message', { forward: true, ...(titleMatch ? { title: titleMatch[1] } : {}) }, nodes)
}

/**
 * Decodes `[关联消息]\n--- 第N条 ---` blocks inside a quoted forward message (`message_type: 103`).
 * Normal quotes of a message that itself quotes another message only have a single plain text entry without
 * a forward title or attachments and are intentionally left alone.
 */
function decodeQuotedForward(text: string, headText: string): h | undefined {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const assocIndex = lines.findIndex(line => /^\s*\[关联消息\]\s*$/.test(line))
  if (assocIndex < 0) return undefined

  const rest = lines.slice(assocIndex + 1)
  const blocks = splitTopAssociatedBlocks(rest)
  if (!blocks.length) return undefined

  const hasInlineAttachment = rest.some(line => /\[附件\d+\].*URL:https?:\/\//i.test(line))
  const hasNestedForward = rest.some(line => /\[消息类型\]\s*合并转发/.test(line))
  const titleMatch = /^\[(.*聊天记录)\]$/.exec(headText.trim())
  if (!titleMatch && blocks.length < 2 && !hasInlineAttachment && !hasNestedForward) return undefined

  return decodeAssociatedForward(rest, titleMatch?.[1], 0)
}

function decodeQuotedElement(element: MessageElement): h[] {
  const children: h[] = []
  if (element.content) {
    const head = quotedText(element.content)
    const forward = decodeQuotedForward(element.content, head)
    if (forward) {
      if (head) children.push(h.text(head))
      children.push(forward)
    } else if (head) {
      children.push(...decodeFaceText(head))
    }
  }
  for (const attachment of element.attachments ?? []) children.push(decodeAttachment(attachment))
  return children
}

// The platform renders a quoted message like "=== 消息 1 ===\n[消息内容] text\n[消息类型] ..."
function quotedText(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const start = lines.findIndex(line => /^\s*\[消息内容\]/.test(line))
  if (start < 0) return text
  const body = [lines[start].replace(/^\s*\[消息内容\]\s*/, '')]
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(?:\[消息类型\]|\[关联消息\]|---\s*第\d+条\s*---|===\s*消息\b)/.test(line)) break
    body.push(line)
  }
  return body.join('\n').trimEnd()
}

function rememberRef(host: DecodeHost, data: UserMessage) {
  const ref = sceneValue(data, 'msg_idx')
  if (!ref) return
  host.passive.rememberRef(data.id, ref)
  const id = data.author.member_openid ?? data.author.user_openid ?? data.author.id
  if (!id) return
  host.passive.rememberAuthor(ref, { id, name: data.author.member_nickname ?? data.author.username })
}

/** Its words, for quotes of it that cite no REFIDX_; after its own quote is read, which may have the same words */
function rememberWords(host: DecodeHost, data: UserMessage) {
  const id = data.author.member_openid ?? data.author.user_openid ?? data.author.id
  if (id) host.passive.rememberContent(channelOf(data), data.content ?? '', { id, name: data.author.member_nickname ?? data.author.username })
}

/** The channel of a group or C2C message, as the events name it */
function channelOf(data: UserMessage): string {
  const group = data.group_openid ?? data.group_id
  return group ?? privateChannel(data.author.user_openid ?? data.author.id)
}

/** Lets replies cite the event; the referrer naming it */
function rememberEvent(host: DecodeHost, payload: GatewayPayload, scope: 'group' | 'c2c', channelId: string, timestamp?: number) {
  if (!payload.id) return
  host.passive.remember({ id: payload.id, kind: 'event', scope, channelId, at: timestamp ? timestamp * 1000 : Date.now() })
  return { event_id: payload.id }
}

function learnSelf(host: DecodeHost, mentions: Mention[] | undefined) {
  const self = mentions?.find(mention => mention.is_you)
  const id = self?.member_openid ?? self?.id
  if (id) host.botOpenid = id
}

function sceneValue(data: UserMessage, key: string): string | undefined {
  for (const item of data.message_scene?.ext ?? []) {
    if (item.startsWith(key + '=')) return item.slice(key.length + 1)
  }
}

function decodeUser(host: DecodeHost, id: string, name?: string, isBot?: boolean) {
  if (name) host.names?.set('qq', id, name)
  return {
    id,
    name: name ?? host.names?.get('qq', id),
    avatar: `https://q.qlogo.cn/qqapp/${host.selfId}/${id}/640`,
    is_bot: isBot,
  }
}

function absoluteUrl(url: string): string {
  if (url.startsWith('//')) return 'https:' + url
  return /^[a-z][a-z\d+.-]*:/i.test(url) ? url : 'https://' + url
}

function parseTime(timestamp: string): number {
  const time = Date.parse(timestamp)
  return Number.isNaN(time) ? Date.now() : time
}
