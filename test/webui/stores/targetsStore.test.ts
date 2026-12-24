import { describe, expect, it } from 'vitest'
import type { BotTargetOption } from '@luckylillia-dev/plugin-sdk/webui'
import {
  filterTargetItems,
  findTargetMatch,
  formatTargetLabel,
} from '@/plugin/internal/service/webui/FE/stores/targetsStore'

const sample: BotTargetOption[] = [
  { id: '10001', name: 'Alice', remark: '老板', platform: 'ntqq', botSid: 'ntqq:9001', source: 'api' },
  { id: '10001', name: 'QQ Official User', platform: 'qq', botSid: 'qq:APP1', source: 'seen' },
  { id: 'qqguild:888', name: '频道用户', platform: 'qq', botSid: 'qq:APP1', source: 'seen' },
]

describe('targetsStore helpers', () => {
  it('formats remark and nickname cleanly without duplicating identical values', () => {
    expect(formatTargetLabel({ id: '1', name: 'Alice', remark: '老板' })).toBe('老板（Alice）')
    expect(formatTargetLabel({ id: '1', name: 'Alice', remark: 'Alice' })).toBe('Alice')
    expect(formatTargetLabel({ id: '1', name: 'Alice' })).toBe('Alice')
    expect(formatTargetLabel({ id: '1' })).toBe('1')
  })

  it('filters items by normalized platforms and bot sids', () => {
    expect(filterTargetItems(sample, ['luckylillia']).map(item => item.botSid)).toEqual(['ntqq:9001'])
    expect(filterTargetItems(sample, undefined, ['qq:APP1']).map(item => item.id)).toEqual(['10001', 'qqguild:888'])
  })

  it('matches prefixed, legacy-prefixed, bare, and colon-containing ids accurately', () => {
    expect(findTargetMatch(sample, 'ntqq:10001')?.name).toBe('Alice')
    expect(findTargetMatch(sample, 'luckylillia:10001')?.name).toBe('Alice')
    expect(findTargetMatch(sample, 'qq:10001')?.name).toBe('QQ Official User')
    expect(findTargetMatch(sample, '10001', ['qq'])?.name).toBe('QQ Official User')
    expect(findTargetMatch(sample, 'qq:qqguild:888')?.name).toBe('频道用户')
    expect(findTargetMatch(sample, 'qqguild:888')?.name).toBe('频道用户')
  })
})
