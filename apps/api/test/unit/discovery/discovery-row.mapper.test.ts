// DB 없이 매퍼만 검사한다. 실제 PG 왕복은 test/db/discovery.repository.db.test.ts.
import { describe, expect, it } from 'vitest'
import {
  type ChannelInput,
  evaluateChannel,
  RULE_VERSION,
} from '../../../src/modules/discovery/domain/channel-filter.js'
import {
  type ChannelRow,
  type EvaluatedChannel,
  type HumanLabelRow,
  toChannelInput,
  toChannelProfile,
  toChannelValues,
  toCurrentVerdict,
  toVideoValues,
} from '../../../src/modules/discovery/repository/discovery-row.mapper.js'
import { syntheticChannel } from '../../fixtures/youtube/channels.js'

const T1 = new Date('2026-12-01T00:00:00.000Z')
const T2 = new Date('2026-12-02T00:00:00.000Z')

const full: ChannelInput = {
  id: 'UCmapFull',
  snippet: {
    title: '합성 LLM 개발 채널',
    description: '합성 설명',
    customUrl: '@synthetic-map',
    publishedAt: '2020-01-02T03:04:05Z',
    country: 'KR',
    defaultLanguage: 'ko',
    thumbnails: {
      default: { url: 'https://example.invalid/d.jpg' },
      high: { url: 'https://example.invalid/h.jpg' },
    },
  },
  contentDetails: { relatedPlaylists: { uploads: 'UUmapFull' } },
  statistics: {
    subscriberCount: '123456',
    hiddenSubscriberCount: false,
    videoCount: '42',
    viewCount: '9876543210',
  },
}

describe('discovery 행 매퍼(discovery-row.mapper)', () => {
  it('판정 결과를 행 값으로 바꾼다(게시일은 Date, 관리 컬럼은 싣지 않음)', () => {
    expect(toChannelValues(stored(full))).toEqual({
      channelId: 'UCmapFull',
      title: '합성 LLM 개발 채널',
      customUrl: '@synthetic-map',
      thumbnailUrl: 'https://example.invalid/h.jpg',
      description: '합성 설명',
      publishedAt: new Date('2020-01-02T03:04:05.000Z'),
      country: 'KR',
      defaultLanguage: 'ko',
      subscriberCount: 123456,
      hiddenSubscriberCount: false,
      videoCount: 42,
      viewCount: 9876543210,
      uploadsPlaylistId: 'UUmapFull',
      decision: 'pass',
      reasons: ['MEETS_SUBSCRIBER_THRESHOLD', 'HAS_UPLOADS_PLAYLIST', 'AI_TOPIC_MATCHED'],
      signals: expect.objectContaining({ subscriberTier: '100k_plus' }),
      ruleVersion: RULE_VERSION,
      evaluatedAt: T1,
    })
  })

  it('행 → ChannelInput → 필터가 원래 판정과 같다(게시일 표기만 밀리초가 붙음)', () => {
    const original = evaluateChannel(full)

    expect(evaluateChannel(toChannelInput(asRow(toChannelValues(stored(full)))))).toEqual({
      ...original,
      publishedAt: '2020-01-02T03:04:05.000Z',
    })
  })

  it('구독자 비공개·null 필드(게시일·썸네일·국가·재생목록·수치 없음)도 왕복하면 같은 판정이다', () => {
    const sparse: ChannelInput[] = [
      syntheticChannel({ id: 'UCmapHidden', hiddenSubscriberCount: true, subscriberCount: '9999' }),
      syntheticChannel({
        id: 'UCmapNulls',
        country: undefined,
        uploads: undefined,
        subscriberCount: undefined,
        videoCount: undefined,
      }),
    ]

    for (const input of sparse) {
      const row = asRow(toChannelValues(stored(input)))
      expect(evaluateChannel(toChannelInput(row))).toEqual(evaluateChannel(input))
    }
    const hiddenRow = asRow(toChannelValues(stored(sparse[0])))
    expect(hiddenRow).toMatchObject({ subscriberCount: null, hiddenSubscriberCount: true })
    expect(toChannelInput(asRow(toChannelValues(stored(sparse[1])))).snippet).toMatchObject({
      publishedAt: undefined,
      thumbnails: undefined,
      country: undefined,
    })
  })

  it('후보 행을 채널 정보(사본·현재 값)로 바꾼다: 표시 필드만 싣고 수집 시각은 ISO 문자열', () => {
    const hidden = syntheticChannel({ id: 'UCmapHidden', hiddenSubscriberCount: true })
    const row = { ...asRow(toChannelValues(stored(hidden))), lastFetchedAt: T2 }
    expect(toChannelProfile(row)).toEqual({
      title: row.title,
      customUrl: row.customUrl,
      thumbnailUrl: row.thumbnailUrl,
      subscriberCount: null,
      hiddenSubscriberCount: true,
      videoCount: row.videoCount,
      viewCount: row.viewCount,
      country: row.country,
      description: row.description,
      lastFetchedAt: '2026-12-02T00:00:00.000Z',
    })
  })

  it('최신 판정 기록이 없거나 심사 초기화면 현재 판정이 없고(null), 판정 결과면 그 기록이다', () => {
    const onHold = labelRow('on_hold')
    expect(toCurrentVerdict(undefined)).toBeNull()
    expect(toCurrentVerdict(labelRow('reset'))).toBeNull()
    expect(toCurrentVerdict(onHold)).toEqual(onHold)
  })

  it('최근 영상을 갱신 값으로 바꾼다(게시일 없으면 null)', () => {
    expect(
      toVideoValues({
        videoId: 'vmap1',
        title: '합성 영상',
        description: '',
        publishedAt: null,
        thumbnailUrl: null,
      }),
    ).toEqual({ title: '합성 영상', description: '', thumbnailUrl: null, publishedAt: null })
  })
})

function stored(input: ChannelInput): EvaluatedChannel {
  return { ...evaluateChannel(input), ruleVersion: RULE_VERSION, evaluatedAt: T1 }
}

function labelRow(status: HumanLabelRow['status']): HumanLabelRow {
  return {
    id: 1,
    channelId: 'UCmapFull',
    status,
    reasonCode: null,
    reasonText: '합성 사유',
    reviewedBy: 'synthetic-admin',
    requestKey: '00000000-0000-4000-8000-000000000001',
    channelSnapshot: null,
    createdAt: T1,
  }
}

/** toChannelValues 결과를 DB가 돌려줄 행 모양으로(관리 컬럼만 채움) */
function asRow(values: ReturnType<typeof toChannelValues>): ChannelRow {
  return { ...values, firstSeenAt: T1, lastFetchedAt: T1, updatedAt: T1 }
}
