import type { ClaimGranted, HeartbeatResponse } from '@aitube/job-contracts'
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import { AdminAuthGuard } from '../admin-auth/guard/admin-auth.guard.js'
import { ClaimJobBody, HeartbeatBody } from './dto/lease.dto.js'
import { SubmitJobBody, type SubmitJobResponse } from './dto/submit-job.dto.js'
import { WorkerAuthGuard } from './guard/worker-auth.guard.js'
import { PipelineLeaseService, PipelineService } from './pipeline.service.js'

/** 상태 코드만 정하는 응답(본문은 Nest가 반환값으로 직렬화한다) */
interface StatusResponse {
  status(code: number): unknown
}

@Controller('admin/pipeline')
@UseGuards(AdminAuthGuard)
export class PipelineController {
  constructor(private readonly pipelineService: PipelineService) {}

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

/** WorkerAuthGuard를 통과한 요청 */
interface AuthenticatedWorker {
  workerId: string
}

/**
 * 워커 내부 API(ROLE=api). 등록된 워커 토큰만 통과한다(WorkerAuthGuard).
 * 거절은 서비스가 계약의 상태 코드·사유(409·423·404)로 던진다.
 */
@Controller('internal/jobs')
@UseGuards(WorkerAuthGuard)
export class PipelineInternalController {
  constructor(private readonly leaseService: PipelineLeaseService) {}

  /** 실행 권한(lease) 받기. 200 granted · 409 superseded · 423 lease-active · 404 */
  @Post(':jobKey/claim')
  @HttpCode(HttpStatus.OK)
  claimJob(
    @Req() request: AuthenticatedWorker,
    @Param('jobKey') jobKey: string,
    @Body() body: ClaimJobBody,
  ): Promise<ClaimGranted> {
    return this.leaseService.claimJob(request.workerId, jobKey, body)
  }

  /** lease 연장(heartbeat). 200 · 409 lease-lost · 404 */
  @Post(':jobKey/heartbeat')
  @HttpCode(HttpStatus.OK)
  extendJobLease(
    @Req() request: AuthenticatedWorker,
    @Param('jobKey') jobKey: string,
    @Body() body: HeartbeatBody,
  ): Promise<HeartbeatResponse> {
    return this.leaseService.extendJobLease(request.workerId, jobKey, body)
  }
}
