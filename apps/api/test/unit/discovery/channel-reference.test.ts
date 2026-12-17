import { describe, expect, it } from 'vitest'
import { parseChannelReference } from '../../../src/modules/discovery/domain/channel-reference.js'

const CHANNEL_ID = 'UCabcdefghijklmnopqrstuv'

describe('직접 추가 채널 입력', () => {
  it.each([
    ['  @synthetic  ', { forHandle: '@synthetic' }],
    [CHANNEL_ID, { id: CHANNEL_ID }],
    ['https://www.youtube.com/@synthetic/videos?view=0', { forHandle: '@synthetic' }],
    [`https://m.youtube.com/channel/${CHANNEL_ID}/shorts?view=0`, { id: CHANNEL_ID }],
    ['https://youtube.com/@%ED%95%A9%EC%84%B1#top', { forHandle: '@합성' }],
  ])('%s에서 채널 조회 인자를 읽는다', (input, reference) => {
    expect(parseChannelReference(input)).toEqual(reference)
  })

  it.each([
    '@',
    'UCshort',
    'https://youtube.com/c/synthetic',
    'https://youtube.com/user/synthetic',
    'https://youtube.com/c/../@synthetic',
    'https://youtube.com.example.invalid/@synthetic',
    'https://youtube.com@example.invalid/@synthetic',
    'http://youtube.com/@synthetic',
    'https://youtube.com/@%ZZ',
    'https://youtube.com/@synthetic%2Fvideos',
    'https://youtube.com/channel',
  ])('%s은 채널 참조로 받지 않는다', (input) => {
    expect(parseChannelReference(input)).toBeNull()
  })
})
