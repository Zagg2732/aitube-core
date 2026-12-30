// PipelinePeriodicCollectionService(승인 채널 정기 수집 실행기) 단위 테스트. 실제 PipelineCollectionSchedulerModule 배선에서
// 채널 수집 기능·discovery 수집 서비스·시계만 가짜로 바꾼다(DB 접속 없음). 도메인에 없는 흐름 결정만 본다:
// 회차를 맡지 못하면 수집하지 않음, 승인 목록을 읽지 못하면 회차를 맡지 않음, 승인 채널마다 reason scheduled·회차 ID로 부름,
// 채널 하나가 던져도 다음 채널로, 할당량 초과면 남은 채널을 부르지 않음, 회차가 다음 예정 시각을 넘겨 끝나면 그 시각을 바로 맡음.
// 예정 시각 계산은 periodic-collection.test.ts, 회차 맡기·missed 채움·결과 기록은 test/db/channel-collection.db.test.ts.
import { Test, type TestingModule } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseModule } from '../../../src/common/database/database.module.js'
import { MongoModule } from '../../../src/common/mongo/mongo.module.js'
import { DiscoveryCollectionService } from '../../../src/modules/discovery/discovery.service.js'
import { LEASE_CLOCK } from '../../../src/modules/pipeline/domain/lease.js'
import { PipelineCollectionSchedulerModule } from '../../../src/modules/pipeline/pipeline.module.js'
import {
  type ChannelCollectionOutcome,
  PipelineChannelCollectionService,
  PipelinePeriodicCollectionService,
} from '../../../src/modules/pipeline/pipeline.service.js'

const NOW = new Date('2026-12-23T13:10:00+09:00')
const SLOT = new Date('2026-12-23T12:00:00+09:00')
const MINUTE_MS = 60_000
const CHANNELS = ['UC_periodic_a', 'UC_periodic_b', 'UC_periodic_c']

const channelCollection = { listApprovedChannelIds: vi.fn(), collectChannel: vi.fn() }
const ROUND_ID = 7
const collections = {
  findLatestPeriodicRoundSlot: vi.fn(),
  claimPeriodicRound: vi.fn(),
  finishPeriodicRound: vi.fn(),
}

let moduleRef: TestingModule | undefined
let service: PipelinePeriodicCollectionService
let nowMs = NOW.getTime()

beforeEach(async () => {
  vi.resetAllMocks()
  nowMs = NOW.getTime()
  channelCollection.listApprovedChannelIds.mockResolvedValue(CHANNELS)
  collections.findLatestPeriodicRoundSlot.mockResolvedValue(null)
  moduleRef = await Test.createTestingModule({
    imports: [DatabaseModule, MongoModule, PipelineCollectionSchedulerModule],
  })
    .overrideProvider(PipelineChannelCollectionService)
    .useValue(channelCollection)
    .overrideProvider(DiscoveryCollectionService)
    .useValue(collections)
    .overrideProvider(LEASE_CLOCK)
    .useValue({ now: () => new Date(nowMs) })
    .compile()
  service = moduleRef.get(PipelinePeriodicCollectionService)
})

afterEach(async () => {
  await moduleRef?.close()
  moduleRef = undefined
  vi.useRealTimers()
})

describe('정기 수집 회차(runDuePeriodicRound)', () => {
  it('가장 최근 예정 시각을 맡지 못하면(이미 돈 회차) 채널을 수집하지 않는다', async () => {
    collections.claimPeriodicRound.mockResolvedValue(null)
    expect(await service.runDuePeriodicRound()).toBeNull()
    expect(collections.claimPeriodicRound).toHaveBeenCalledWith(SLOT, [], CHANNELS.length, NOW)
    expect(channelCollection.collectChannel).not.toHaveBeenCalled()
    expect(collections.finishPeriodicRound).not.toHaveBeenCalled()
  })

  it('승인 채널 목록을 읽지 못하면 회차를 맡지 않고 던진다(다음 확인에서 같은 예정 시각을 다시 맡을 수 있다)', async () => {
    channelCollection.listApprovedChannelIds.mockRejectedValue(new Error('합성 DB 오류'))
    await expect(service.runDuePeriodicRound()).rejects.toThrow('합성 DB 오류')
    expect(collections.claimPeriodicRound).not.toHaveBeenCalled()
  })

  it('승인 채널마다 reason scheduled·회차 ID로 수집하고, 채널 실패·건너뜀은 다음 채널로 넘어간다', async () => {
    collections.claimPeriodicRound.mockResolvedValue(ROUND_ID)
    channelCollection.collectChannel
      .mockResolvedValueOnce(collected(2, 2))
      .mockResolvedValueOnce(failed('youtube_api_error'))
      .mockResolvedValueOnce({ status: 'busy' })

    expect(await service.runDuePeriodicRound()).toEqual({
      collected: 1,
      failed: 1,
      skipped: 1,
      createdJobs: 2,
      requeuedJobs: 0,
      quotaUnits: 2,
      isStoppedByQuota: false,
    })
    expect(channelCollection.collectChannel.mock.calls).toEqual(
      CHANNELS.map((channelId) => [channelId, 'scheduled', ROUND_ID]),
    )
  })

  it('할당량 초과로 실패하면 회차의 남은 채널은 부르지 않고 건너뜀으로 센다', async () => {
    collections.claimPeriodicRound.mockResolvedValue(ROUND_ID)
    channelCollection.collectChannel.mockResolvedValueOnce(failed('quota_exceeded'))

    expect(await service.runDuePeriodicRound()).toMatchObject({
      failed: 1,
      skipped: 2,
      isStoppedByQuota: true,
    })
    expect(channelCollection.collectChannel).toHaveBeenCalledOnce()
  })

  it('채널 하나의 수집 기능이 던져도(기록 DB 오류) 실패로 세고 다음 채널을 수집한다', async () => {
    collections.claimPeriodicRound.mockResolvedValue(ROUND_ID)
    channelCollection.collectChannel
      .mockRejectedValueOnce(new Error('합성 DB 오류'))
      .mockResolvedValue(collected(1, 1))

    expect(await service.runDuePeriodicRound()).toMatchObject({ collected: 2, failed: 1 })
    expect(channelCollection.collectChannel).toHaveBeenCalledTimes(CHANNELS.length)
  })
})

describe('정기 수집 확인 일정', () => {
  it('회차가 다음 예정 시각을 넘겨 끝나면 기다리지 않고 그 예정 시각을 바로 맡는다', async () => {
    vi.useFakeTimers()
    // 13:10에 12:00 회차를 시작해 15:05에 끝난다 → 15:00 회차를 바로 맡는다
    collections.claimPeriodicRound.mockResolvedValueOnce(ROUND_ID).mockResolvedValue(null)
    channelCollection.listApprovedChannelIds.mockResolvedValue([CHANNELS[0]])
    channelCollection.collectChannel.mockImplementationOnce(async () => {
      nowMs += 115 * MINUTE_MS
      return collected(1, 1)
    })

    service.onApplicationBootstrap()
    await vi.advanceTimersByTimeAsync(1)

    expect(collections.claimPeriodicRound.mock.calls.map(([slot]) => slot)).toEqual([
      SLOT,
      new Date('2026-12-23T15:00:00+09:00'),
    ])
  })
})

function collected(videoCount: number, created: number): ChannelCollectionOutcome {
  return {
    status: 'collected',
    collectionId: 1,
    videoCount,
    jobs: { created, requeued: 0, skipped: 0 },
    quotaUnits: 2,
  }
}

function failed(
  code: Extract<ChannelCollectionOutcome, { status: 'failed' }>['code'],
): ChannelCollectionOutcome {
  return { status: 'failed', collectionId: 2, code }
}
