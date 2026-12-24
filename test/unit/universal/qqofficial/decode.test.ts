import h from '@satorijs/element'
import { Channel } from '@satorijs/protocol'
import { describe, expect, it } from 'vitest'
import { decodeDispatch, DecodeHost } from '@/plugin/internal/protocol/qq-official/decode'
import { contentKey, PassiveReplies } from '@/plugin/internal/protocol/qq-official/passive'
import type { GatewayPayload, UserMessage } from '@/plugin/internal/protocol/qq-official/types'

function host(): DecodeHost {
  return {
    selfId: 'APPID',
    passive: new PassiveReplies(),
    event: (type, data) => ({ type, ...data }) as ReturnType<DecodeHost['event']>,
  }
}

// Recent, so the passive window is still open
const SENT = new Date(Date.now() - 1000).toISOString()

function groupMessage(overrides: Partial<UserMessage> = {}): UserMessage {
  return {
    id: 'ROBOT1.0_m1',
    author: { id: 'U1', member_openid: 'U1', username: 'Alice', member_role: 'admin' },
    content: ' echo hi',
    timestamp: SENT,
    group_openid: 'G1',
    message_type: 0,
    message_scene: { source: 'default', ext: ['msg_idx=REFIDX_m1', 'auth_token=x'] },
    ...overrides,
  }
}

const dispatch = (t: string, d: unknown, id?: string): GatewayPayload => ({ op: 0, s: 1, t, d, id })

describe('decodeDispatch', () => {
  it('puts the stripped mention of the bot back in front of a group @ message', () => {
    const bot = host()
    const event = decodeDispatch(bot, dispatch('GROUP_AT_MESSAGE_CREATE', groupMessage()))
    expect(event).toMatchObject({
      type: 'message-created',
      message: { id: 'ROBOT1.0_m1', content: '<at id="APPID"/> echo hi', created_at: Date.parse(SENT) },
      user: { id: 'U1', name: 'Alice', avatar: 'https://q.qlogo.cn/qqapp/APPID/U1/640' },
      member: { nick: 'Alice', roles: [{ id: 'admin', name: 'admin' }] },
      channel: { id: 'G1', type: Channel.Type.TEXT },
      guild: { id: 'G1' },
    })
    // Remembered for passive replies and quotes
    expect(bot.passive.pick('G1')?.id).toBe('ROBOT1.0_m1')
    expect(bot.passive.refOf('ROBOT1.0_m1')).toBe('REFIDX_m1')
  })

  it('drops a message the platform pushes twice', () => {
    const bot = host()
    expect(decodeDispatch(bot, dispatch('GROUP_AT_MESSAGE_CREATE', groupMessage()))).toBeDefined()
    expect(decodeDispatch(bot, dispatch('GROUP_AT_MESSAGE_CREATE', groupMessage()))).toBeUndefined()
  })

  it('turns the mentions of a full group message into at elements, the bot into its AppID', () => {
    const bot = host()
    const event = decodeDispatch(bot, dispatch('GROUP_MESSAGE_CREATE', groupMessage({
      content: '<@BOT> hi <@U2> <@all> <@NOBODY>',
      mentions: [
        { id: 'BOT', member_openid: 'BOT', is_you: true, bot: true },
        { id: 'U2', member_openid: 'U2', username: 'Bob' },
        { scope: 'all' },
      ],
    })))
    expect(event?.message?.content).toBe('<at id="APPID"/> hi <at id="U2" name="Bob"/> <at type="all"/> &lt;@NOBODY&gt;')
    expect(bot.botOpenid).toBe('BOT')

    // Later messages name the bot without flagging it
    const next = decodeDispatch(bot, dispatch('GROUP_MESSAGE_CREATE', groupMessage({ id: 'ROBOT1.0_m2', content: '<@BOT> again' })))
    expect(next?.message?.content).toBe('<at id="APPID"/> again')
  })

  it('turns QQ faces into face elements, named by their ext', () => {
    const ext = (text: string) => Buffer.from(JSON.stringify({ text })).toString('base64')
    const event = decodeDispatch(host(), dispatch('GROUP_MESSAGE_CREATE', groupMessage({
      content: `好<faceType=1,faceId="13",ext="${ext('[呲牙]')}">和<faceType=1,faceId="271",ext="${ext('吃瓜')}"><faceType=2,faceId="999">`,
    })))
    expect(event?.message?.content).toBe('好<face id="13" name="呲牙"/>和<face id="271" name="吃瓜"/><face id="999"/>')
  })

  it('decodes attachments into media elements', () => {
    const event = decodeDispatch(host(), dispatch('C2C_MESSAGE_CREATE', {
      id: 'ROBOT1.0_c1',
      author: { id: 'U3', user_openid: 'U3' },
      content: ' ',
      timestamp: SENT,
      attachments: [
        { content_type: 'image/png', url: 'multimedia.nt.qq.com.cn/a.png', width: 10, height: 20 },
        { content_type: 'voice', url: 'https://x/v.silk', voice_wav_url: 'https://x/v.wav' },
        { content_type: 'video/mp4', url: 'https://x/v.mp4' },
        { content_type: 'file', url: 'https://x/f', filename: 'a.txt' },
      ],
    }))
    expect(event).toMatchObject({
      channel: { id: 'private:U3', type: Channel.Type.DIRECT },
      user: { id: 'U3' },
    })
    expect(event?.guild).toBeUndefined()
    expect(event?.message?.content).toBe(
      '<img width="10" height="20" src="https://multimedia.nt.qq.com.cn/a.png"/>'
      + '<audio src="https://x/v.wav"/><video src="https://x/v.mp4"/><file title="a.txt" src="https://x/f"/>',
    )
  })

  it('decodes a quote, citing the quoted message by id once it is known', () => {
    const bot = host()
    decodeDispatch(bot, dispatch('GROUP_AT_MESSAGE_CREATE', groupMessage()))
    const event = decodeDispatch(bot, dispatch('GROUP_AT_MESSAGE_CREATE', groupMessage({
      id: 'ROBOT1.0_m2',
      content: ' yes',
      message_type: 103,
      message_scene: { ext: ['msg_idx=REFIDX_m2', 'ref_msg_idx=REFIDX_m1'] },
      msg_elements: [{ content: '=== 消息 1 ===\n[消息内容] echo hi\n[消息类型] 文本' }],
    })))
    expect(event?.message?.content).toBe(
      '<quote id="ROBOT1.0_m1"><author id="U1" name="Alice" avatar="https://q.qlogo.cn/qqapp/APPID/U1/640"/>echo hi</quote><at id="APPID"/> yes',
    )
  })

  it('names the bot as the author of a quote of its own message, and no one when the message was never seen', () => {
    const bot = host()
    // what sending records from the platform's answer
    bot.passive.rememberAuthor('REFIDX_mine', { id: 'APPID', name: 'Claude', self: true })
    const quote = (ref: string) => decodeDispatch(bot, dispatch('GROUP_AT_MESSAGE_CREATE', groupMessage({
      id: `ROBOT1.0_q_${ref}`,
      content: ' 那就是你笨',
      message_type: 103,
      message_scene: { ext: [`msg_idx=REFIDX_q_${ref}`, `ref_msg_idx=${ref}`] },
      msg_elements: [{ content: '我自己发的回复也会存起来', msg_idx: ref }],
    })))
    expect(quote('REFIDX_mine')?.message?.content).toBe(
      '<quote id="REFIDX_mine"><author id="APPID" name="Claude" avatar="https://q.qlogo.cn/qqapp/APPID/APPID/640" self/>'
      + '我自己发的回复也会存起来</quote><at id="APPID"/> 那就是你笨',
    )
    expect(quote('REFIDX_unknown')?.message?.content).toBe('<quote id="REFIDX_unknown">我自己发的回复也会存起来</quote><at id="APPID"/> 那就是你笨')
  })

  it('finds who said a quoted message that quotes another by its words, as its TMP_ index tells nothing', () => {
    const bot = host()
    const from = (id: string, name: string) => ({ id, member_openid: id, username: name })
    const send = (n: number, author: ReturnType<typeof from>, content: string, quote?: string) => decodeDispatch(bot, dispatch('GROUP_AT_MESSAGE_CREATE', groupMessage({
      id: `ROBOT1.0_w${n}`,
      author,
      content,
      ...quote ? {
        message_type: 103,
        message_scene: { ext: [`msg_idx=REFIDX_w${n}`, `ref_msg_idx=TMP_${n}-uuid`] },
        msg_elements: [{ content: `=== 消息 1 ===\n[消息内容]  ${quote}\n[消息类型] 引用消息\n[关联消息]\n--- 第1条 ---\n    [消息内容] 哦\n    [消息类型] 引用消息\n` }],
      } : { message_scene: { ext: [`msg_idx=REFIDX_w${n}`] } },
    })))
    const authorOf = (event: ReturnType<typeof send>) => h.parse(event!.message!.content!)[0].children.find(child => child.type === 'author')?.attrs
    send(1, from('U1', 'Alice'), ' <@BOTOPENID> 你哦什么')
    // what sending records of the bot's own words
    bot.passive.rememberContent('G1', '明明是你先**哦**的', { id: 'APPID', name: 'Claude', self: true })
    expect(authorOf(send(2, from('U2', 'Bob'), ' 看这个', '<@BOTOPENID> 你哦什么'))).toMatchObject({ id: 'U1', name: 'Alice' })
    expect(authorOf(send(3, from('U2', 'Bob'), ' 你看', '明明是你先哦的'))).toMatchObject({ id: 'APPID', self: true })
    // the quoting message has the same words as the one it quotes: still the first one's
    expect(authorOf(send(4, from('U3', 'Carol'), '你哦什么', '你哦什么'))).toMatchObject({ id: 'U1' })
    // two people have said it now: nobody is named
    expect(authorOf(send(5, from('U2', 'Bob'), ' 嗯', '你哦什么'))).toBeUndefined()
    expect(authorOf(send(6, from('U2', 'Bob'), ' 嗯', '没人说过这句'))).toBeUndefined()
    expect(contentKey(' <@E7912A04> 你 哦\n<qqbot-at-user id="U2" />**什么** <faceType=1,faceId="1">')).toBe('你哦什么')
  })

  it('keeps the authors of quoted messages after the refs for replies have expired', () => {
    let now = Date.now()
    const bot = { ...host(), passive: new PassiveReplies(() => now) }
    decodeDispatch(bot, dispatch('GROUP_AT_MESSAGE_CREATE', groupMessage({ author: { id: 'U1', member_openid: 'U1', member_nickname: '小A', username: 'Alice' } })))
    now += 3 * 60 * 60_000
    expect(bot.passive.refOf('ROBOT1.0_m1')).toBeUndefined()
    expect(bot.passive.authorOf('REFIDX_m1')).toEqual({ id: 'U1', name: '小A' })
  })

  it('maps group and friend events, remembering their event ids for a passive reply', () => {
    const bot = host()
    const added = decodeDispatch(bot, dispatch('GROUP_ADD_ROBOT', { timestamp: Date.now() / 1000, group_openid: 'G2', op_member_openid: 'U1' }, 'EV1'))
    expect(added).toMatchObject({ type: 'guild-added', guild: { id: 'G2' }, operator: { id: 'U1' }, referrer: { event_id: 'EV1' } })
    expect(bot.passive.claim(bot.passive.pick('G2')!)).toEqual({ event_id: 'EV1', msg_seq: 1 })

    const friend = decodeDispatch(bot, dispatch('FRIEND_ADD', { timestamp: Date.now() / 1000, openid: 'U4' }, 'EV2'))
    expect(friend).toMatchObject({ type: 'friend-added', user: { id: 'U4' }, channel: { id: 'private:U4' } })
    expect(bot.passive.pick('private:U4')?.id).toBe('EV2')

    expect(decodeDispatch(bot, dispatch('GROUP_DEL_ROBOT', { timestamp: 0, group_openid: 'G2' }))).toMatchObject({ type: 'guild-removed' })
  })

  it('maps a button click', () => {
    const bot = host()
    const event = decodeDispatch(bot, dispatch('INTERACTION_CREATE', {
      id: 'I1',
      chat_type: 1,
      group_openid: 'G1',
      group_member_openid: 'U1',
      data: { resolved: { button_id: 'b1', button_data: 'go' } },
    }, 'EV3'))
    expect(event).toMatchObject({
      type: 'interaction/button',
      button: { id: 'b1', data: 'go' },
      user: { id: 'U1' },
      channel: { id: 'G1' },
      guild: { id: 'G1' },
    })
    expect(bot.passive.pick('G1')?.id).toBe('EV3')
  })

  it('decodes direct forward messages (message_type 102) with inline image/video/file URLs into <message forward>', () => {
    const bot = host()
    const event = decodeDispatch(bot, dispatch('GROUP_MESSAGE_CREATE', groupMessage({
      id: 'ROBOT1.0_fwd1',
      message_type: 102,
      content: [
        '[群聊的聊天记录]',
        '=== 消息 1 ===',
        '[消息内容] 兄弟们',
        '[发送者] QQ用户',
        '',
        '=== 消息 2 ===',
        '[消息内容] <faceType=6,faceId="0",ext="eyJ0ZXh0IjoiIn0=">',
        '[发送者] QQ用户',
        '[附件1] 类型:图片 文件名:a.jpg 尺寸:1966x2622 大小:461.7KB URL:https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=IMG1&spec=0',
        '',
        '=== 消息 3 ===',
        '[发送者] 小明',
        '[附件1] 类型:视频 文件名:clip.mp4 URL:https://multimedia.nt.qq.com.cn/download?fileid=VID1',
      ].join('\n'),
    })))
    const elements = h.parse(event?.message?.content ?? '')
    expect(elements).toHaveLength(1)
    expect(elements[0].type).toBe('message')
    expect(elements[0].attrs.forward).toBe(true)
    expect(elements[0].children).toHaveLength(3)
    expect(elements[0].children[0].toString()).toBe('<message><author name="QQ用户"/>兄弟们</message>')
    expect(elements[0].children[1].toString()).toBe(
      '<message><author name="QQ用户"/><img width="1966" height="2622" src="https://multimedia.nt.qq.com.cn/download?appid=1407&amp;fileid=IMG1&amp;spec=0"/></message>',
    )
    expect(elements[0].children[2].toString()).toBe(
      '<message><author name="小明"/><video src="https://multimedia.nt.qq.com.cn/download?fileid=VID1"/></message>',
    )
  })

  it('decodes quoted forward messages (message_type 103) without truncating [关联消息] or losing image URLs', () => {
    const bot = host()
    const event = decodeDispatch(bot, dispatch('GROUP_MESSAGE_CREATE', groupMessage({
      id: 'ROBOT1.0_qfwd1',
      content: ' <@BOTOPENID> 看看图里是什么',
      mentions: [{ id: 'BOTOPENID', member_openid: 'BOTOPENID', is_you: true, username: 'Claude', bot: true }],
      message_type: 103,
      message_scene: { ext: ['msg_idx=REFIDX_qfwd1', 'ref_msg_idx=TMP_fwd_uuid'] },
      msg_elements: [{
        content: [
          '=== 消息 1 ===',
          '[消息内容] [群聊的聊天记录]',
          '[消息类型] 引用消息',
          '[关联消息]',
          '--- 第1条 ---',
          '    [消息内容] 你们猜我在酒柜里找到了什么',
          '    [发送者] QQ用户',
          '--- 第2条 ---',
          '    [发送者] QQ用户',
          '    [附件1] 类型:图片 文件名:p1.jpg 尺寸:1966x2622 大小:461.7KB URL:https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=IMG_Q1&spec=0',
          '--- 第3条 ---',
          '    [消息内容] 还有一张',
          '    [发送者] QQ用户',
          '    [附件1] 类型:图片 文件名:p2.jpg 尺寸:300x300 大小:19.2KB URL:https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=IMG_Q2&spec=0',
          '    [关联消息]',
          '    --- 第1条 ---',
          '        [消息内容] [图片]',
          '        [消息类型] 引用消息',
        ].join('\n'),
      }],
    })))
    const elements = h.parse(event?.message?.content ?? '')
    expect(elements[0].type).toBe('quote')
    const forward = elements[0].children.find(el => el.type === 'message' && el.attrs.forward)
    expect(forward).toBeDefined()
    expect(forward!.children).toHaveLength(3)
    const imgs: h[] = []
    const collect = (list: h[]) => {
      for (const el of list) {
        if (el.type === 'img') imgs.push(el)
        else collect(el.children)
      }
    }
    collect(forward!.children)
    expect(imgs.map(img => img.attrs.src)).toEqual([
      'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=IMG_Q1&spec=0',
      'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=IMG_Q2&spec=0',
    ])
    expect(imgs[0].attrs.width).toBe('1966')
    expect(imgs[0].attrs.height).toBe('2622')
  })

  it('decodes market faces with empty faceId to readable text and drops empty faceType=6 placeholder', () => {
    const bot = host()
    const market = decodeDispatch(bot, dispatch('GROUP_MESSAGE_CREATE', groupMessage({
      id: 'ROBOT1.0_mf1',
      content: '<faceType=4,faceId="",ext="eyJ0ZXh0IjoiW+aRuOaRuOWwj+iEuF0ifQ==">',
    })))
    expect(market?.message?.content).toBe('[摸摸小脸]')

    const stickerPlaceholder = decodeDispatch(bot, dispatch('GROUP_MESSAGE_CREATE', groupMessage({
      id: 'ROBOT1.0_mf2',
      content: '<faceType=6,faceId="0",ext="eyJ0ZXh0IjoiIn0=">',
      attachments: [{ url: 'https://multimedia.nt.qq.com.cn/a.png', content_type: 'image/png', width: 240, height: 240 }],
    })))
    expect(stickerPlaceholder?.message?.content).toBe('<img width="240" height="240" src="https://multimedia.nt.qq.com.cn/a.png"/>')
  })

  it('recursively decodes multi-level nested forward messages (message_type 102 and 103)', () => {
    const bot = host()
    const nestedContent = [
      '[群聊的聊天记录]',
      '=== 消息 1 ===',
      '[消息内容] [群聊的聊天记录]',
      '[发送者] 特大的球哥',
      '[消息类型] 合并转发消息',
      '[关联消息]',
      '--- 第1条 ---',
      '    [消息内容] 汉化组发力了',
      '    [发送者] QQ用户',
      '--- 第2条 ---',
      '    [消息内容] [群聊的聊天记录]',
      '    [发送者] QQ用户',
      '    [消息类型] 合并转发消息',
      '    [关联消息]',
      '    --- 第1条 ---',
      '        [消息内容] 我得让所有人看到',
      '        [发送者] QQ用户',
      '    --- 第2条 ---',
      '        [发送者] QQ用户',
      '        [附件1] 类型:图片 文件名:deep.jpg 尺寸:498x512 大小:19.4KB URL:https://multimedia.nt.qq.com.cn/download?fileid=DEEP1',
    ].join('\n')

    const event = decodeDispatch(bot, dispatch('GROUP_MESSAGE_CREATE', groupMessage({
      id: 'ROBOT1.0_nested1',
      message_type: 102,
      content: nestedContent,
    })))
    const root = h.parse(event?.message?.content ?? '')[0]
    expect(root.type).toBe('message')
    expect(root.attrs.forward).toBe(true)
    const level1Node = root.children[0]
    expect(level1Node.children.find(c => c.type === 'author')?.attrs.name).toBe('特大的球哥')
    const level2Fwd = level1Node.children.find(c => c.type === 'message' && c.attrs.forward)!
    expect(level2Fwd).toBeDefined()
    expect(level2Fwd.children).toHaveLength(2)
    expect(level2Fwd.children[0].toString()).toContain('汉化组发力了')
    const level3Fwd = level2Fwd.children[1].children.find(c => c.type === 'message' && c.attrs.forward)!
    expect(level3Fwd).toBeDefined()
    expect(level3Fwd.children).toHaveLength(2)
    expect(level3Fwd.children[0].toString()).toContain('我得让所有人看到')
    expect(level3Fwd.children[1].toString()).toContain('fileid=DEEP1')
  })

  it('ignores events it does not handle', () => {
    expect(decodeDispatch(host(), dispatch('GUILD_CREATE', {}))).toBeUndefined()
  })
})
