// PipelineService 제출·관리자 목록 단위 테스트. 실제 모듈 배선(DatabaseModule·PipelineModule)에서 리포지토리만 가짜로 바꾼다(DB 접속 없음).
// 실제 PG 트랜잭션·동시성은 test/db/pipeline.repository.db.test.ts.
import { Test, type TestingModule } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseModule } from '../../../src/common/database/database.module.js'
import { MongoModule } from '../../../src/common/mongo/mongo.module.js'
import { DiscoveryVideoService } from '../../../src/modules/discovery/discovery.service.js'
import type { VideoJobListRow } from '../../../src/modules/pipeline/domain/job-list.js'
import { PipelineModule } from '../../../src/modules/pipeline/pipeline.module.js'
import { PipelineService } from '../../../src/modules/pipeline/pipeline.service.js'
import {
  type NewJob,
  PipelineRepository,
} from '../../../src/modules/pipeline/repository/pipeline.repository.js'

const insertQueuedJob = vi.fn<(job: NewJob) => Promise<boolean>>()
const listVideoJobs = vi.fn<PipelineRepository['listVideoJobs']>()
const findCollectedVideos = vi.fn<DiscoveryVideoService['findCollectedVideos']>()
let moduleRef: TestingModule
let service: PipelineService

beforeEach(async () => {
  insertQueuedJob.mockReset()
  listVideoJobs.mockReset()
  findCollectedVideos.mockReset()
  moduleRef = await Test.createTestingModule({
    imports: [DatabaseModule, MongoModule, PipelineModule],
  })
    .overrideProvider(PipelineRepository)
    .useValue({ insertQueuedJob, listVideoJobs })
    .overrideProvider(DiscoveryVideoService)
    .useValue({ findCollectedVideos })
    .compile()
  service = moduleRef.get(PipelineService)
})

afterEach(async () => {
  await moduleRef.close()
})

describe('전사 잡 제출(PipelineService.submitJob)', () => {
  it('DTO가 검증한 본문으로 결정적 job_key·전사 파라미터의 QUEUED 잡 삽입을 요청하고 생성 여부를 돌려준다', async () => {
    insertQueuedJob.mockResolvedValue(true)
    const result = await service.submitJob({ videoId: 'Synth_vid-1', whisperModel: 'large-v3' })
    expect(result).toEqual({ jobKey: 'transcribe-Synth_vid-1-large-v3', created: true })
    expect(insertQueuedJob).toHaveBeenCalledExactlyOnceWith({
      jobKey: 'transcribe-Synth_vid-1-large-v3',
      kind: 'transcribe',
      videoId: 'Synth_vid-1',
      params: { videoId: 'Synth_vid-1', whisperModel: 'large-v3' },
    })
  })
})

describe('관리자 잡 목록(PipelineService.getJobList)', () => {
  it('진행 중 필터는 QUEUED·RUNNING 조건으로 50건을 읽고, 수집한 영상에 표시 정보를 붙인다', async () => {
    listVideoJobs.mockResolvedValue([row('Synth_vid-1'), row('Synth_vid-2')])
    const video = {
      title: '합성 제목',
      channelTitle: '합성 채널',
      thumbnailUrl: 'https://example.test/thumb.jpg',
    }
    findCollectedVideos.mockResolvedValue(
      new Map([['Synth_vid-2', { ...video, publishedAt: null }]]),
    )

    const result = await service.getJobList('active')

    expect(listVideoJobs).toHaveBeenCalledExactlyOnceWith(['QUEUED', 'RUNNING'], 50)
    expect(result.items).toMatchObject([
      { videoId: 'Synth_vid-1', title: null, channelTitle: null, thumbnailUrl: null },
      { videoId: 'Synth_vid-2', ...video },
    ])
  })
})

function row(videoId: string): VideoJobListRow {
  return {
    videoId,
    transcribe: {
      jobKey: `transcribe-${videoId}-large-v3`,
      state: 'RUNNING',
      generation: 1,
      attempt: 1,
      failureKind: null,
      failureStage: null,
      updatedAt: new Date('2026-12-10T00:00:00.000Z'),
    },
    summarize: null,
    transcriptRepetition: null,
  }
}
