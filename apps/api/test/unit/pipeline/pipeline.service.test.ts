// PipelineService 제출 단위 테스트. 실제 모듈 배선(DatabaseModule·PipelineModule)에서 리포지토리만 가짜로 바꾼다(DB 접속 없음).
// 실제 PG 트랜잭션·동시성은 test/db/pipeline.repository.db.test.ts.
import { Test, type TestingModule } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseModule } from '../../../src/common/database/database.module.js'
import { PipelineModule } from '../../../src/modules/pipeline/pipeline.module.js'
import { PipelineService } from '../../../src/modules/pipeline/pipeline.service.js'
import {
  type NewJob,
  PipelineRepository,
} from '../../../src/modules/pipeline/repository/pipeline.repository.js'

const insertQueuedJob = vi.fn<(job: NewJob) => Promise<boolean>>()
let moduleRef: TestingModule
let service: PipelineService

beforeEach(async () => {
  insertQueuedJob.mockReset()
  moduleRef = await Test.createTestingModule({ imports: [DatabaseModule, PipelineModule] })
    .overrideProvider(PipelineRepository)
    .useValue({ insertQueuedJob })
    .compile()
  service = moduleRef.get(PipelineService)
})

afterEach(async () => {
  await moduleRef.close()
})

describe('전사 잡 제출(PipelineService.submitJob)', () => {
  it('계약으로 검증한 파라미터와 결정적 job_key로 QUEUED 잡 삽입을 요청하고 생성 여부를 돌려준다', async () => {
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

  it('이미 있는 잡이면 같은 job_key와 created=false를 돌려준다', async () => {
    insertQueuedJob.mockResolvedValue(false)
    await expect(
      service.submitJob({ videoId: 'Synth_vid-1', whisperModel: 'large-v3' }),
    ).resolves.toEqual({ jobKey: 'transcribe-Synth_vid-1-large-v3', created: false })
  })

  it('계약을 통과하지 못한 값은 저장 전에 400으로 거절하고 원래 값을 메시지에 싣지 않는다', async () => {
    const rejected = service.submitJob({ videoId: 'Synth_vid-1', whisperModel: 'large v3; ls' })
    await expect(rejected).rejects.toMatchObject({ status: 400 })
    await expect(rejected).rejects.not.toThrow(/ls/)
    expect(insertQueuedJob).not.toHaveBeenCalled()
  })
})
