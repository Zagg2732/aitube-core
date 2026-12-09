import { Body, Controller, HttpStatus, Inject, Post, Res, UseGuards } from '@nestjs/common'
import { AdminAuthGuard } from '../admin-auth/guard/admin-auth.guard.js'
import { SubmitJobBody, type SubmitJobResponse } from './dto/submit-job.dto.js'
import { PipelineService } from './pipeline.service.js'

/** 상태 코드만 정하는 응답(본문은 Nest가 반환값으로 직렬화한다) */
interface StatusResponse {
  status(code: number): unknown
}

@Controller('admin/pipeline')
@UseGuards(AdminAuthGuard)
export class PipelineController {
  constructor(@Inject(PipelineService) private readonly pipelineService: PipelineService) {}

  /** 전사 잡 제출. 새로 만들면 201, 같은 job_key 잡이 이미 있으면 200과 기존 jobKey */
  @Post('jobs')
  async submitJob(
    @Body() body: SubmitJobBody,
    @Res({ passthrough: true }) response: StatusResponse,
  ): Promise<SubmitJobResponse> {
    const result = await this.pipelineService.submitJob(body)
    response.status(result.created ? HttpStatus.CREATED : HttpStatus.OK)
    return result
  }
}
