import { transcribeJobKey, transcribeJobParamsSchema } from '@aitube/job-contracts'
import { BadRequestException, Inject, Injectable } from '@nestjs/common'
import type { SubmitJobBody, SubmitJobResponse } from './dto/submit-job.dto.js'
import { PipelineRepository } from './repository/pipeline.repository.js'

@Injectable()
export class PipelineService {
  constructor(@Inject(PipelineRepository) private readonly repository: PipelineRepository) {}

  /**
   * 전사 잡을 제출한다. 계약 스키마로 검증한 파라미터만 저장하고, 같은 영상·모델은 같은 job_key라 한 번만 만든다.
   * 잡과 outbox 행은 한 트랜잭션에서 쓴다(큐 발행은 relay가 커밋 뒤에 한다).
   */
  async submitJob(body: SubmitJobBody): Promise<SubmitJobResponse> {
    const parsed = transcribeJobParamsSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException('전사 잡 파라미터 형식이 아닙니다.')
    const params = parsed.data
    const jobKey = transcribeJobKey(params)
    const created = await this.repository.insertQueuedJob({
      jobKey,
      kind: 'transcribe',
      videoId: params.videoId,
      params,
    })
    return { jobKey, created }
  }
}
