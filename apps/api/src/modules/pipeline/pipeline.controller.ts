import type {
  AdminJobListResponse,
  AdminJobRerunResponse,
  AdminJobRetryResponse,
  AdminVideoResultResponse,
  PublicVideoDetail,
  PublicVideoListResponse,
  SubmitJobResponse,
} from '@aitube/contracts'
import type {
  ClaimGranted,
  CompleteReceipt,
  FailReceipt,
  HeartbeatResponse,
} from '@aitube/job-contracts'
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import { AdminAuthGuard } from '../admin-auth/guard/admin-auth.guard.js'
import { CompleteJobBody } from './dto/complete.dto.js'
import { FailJobBody } from './dto/fail.dto.js'
import { JobListQuery } from './dto/job-list.dto.js'
import { ClaimJobBody, HeartbeatBody } from './dto/lease.dto.js'
import { PublicVideoListQuery, PublicVideoParams } from './dto/public-video.dto.js'
import { SubmitJobBody } from './dto/submit-job.dto.js'
import { VideoResultParams, VideoResultQuery } from './dto/video-result.dto.js'
import { WorkerAuthGuard } from './guard/worker-auth.guard.js'
import {
  PipelineCompletionService,
  PipelineFailureService,
  PipelineLeaseService,
  PipelineService,
  PublicVideoService,
} from './pipeline.service.js'

/** 상태 코드만 정하는 응답(본문은 Nest가 반환값으로 직렬화한다) */
interface StatusResponse {
  status(code: number): unknown
}

/** WorkerAuthGuard를 통과한 요청 */
interface AuthenticatedWorker {
  workerId: string
}

@Controller('admin/pipeline')
@UseGuards(AdminAuthGuard)
export class PipelineController {
  constructor(
    private readonly pipelineService: PipelineService,
    private readonly failureService: PipelineFailureService,
  ) {}

  /** 관리자 잡 목록(영상 1개 = 1행, 최신 50건). status = all(기본)·active·failed */
  @Get('jobs')
  getJobList(@Query() query: JobListQuery): Promise<AdminJobListResponse> {
    return this.pipelineService.getJobList(query.status)
  }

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

  /** FAILED 잡 재시도(CLI jobs:retry와 같은 로직). 200 새 세대 · 409 FAILED가 아님(없음 포함) */
  @Post('jobs/:jobKey/retry')
  @HttpCode(HttpStatus.OK)
  retryJob(@Param('jobKey') jobKey: string): Promise<AdminJobRetryResponse> {
    return this.failureService.retryJob(jobKey)
  }

  /** 끝난 전사 잡 재전사(CLI jobs:rerun과 같은 로직). 응답·409는 @aitube/contracts AdminJobRerunResponse 참고 */
  @Post('jobs/:jobKey/rerun')
  @HttpCode(HttpStatus.OK)
  rerunJob(@Param('jobKey') jobKey: string): Promise<AdminJobRerunResponse> {
    return this.failureService.rerunJob(jobKey)
  }

  /** 영상 결과 상세(목록 행과 같은 대표 잡의 전사·요약). 응답·404는 @aitube/contracts AdminVideoResultResponse 참고 */
  @Get('videos/:videoId/result')
  getVideoResult(
    @Param() params: VideoResultParams,
    @Query() query: VideoResultQuery,
  ): Promise<AdminVideoResultResponse> {
    return this.pipelineService.getVideoResult(params.videoId, query)
  }
}

/**
 * 워커 내부 API(ROLE=api). 등록된 워커 토큰만 통과한다(WorkerAuthGuard).
 * 거절은 서비스가 계약의 상태 코드·사유(409·410·423·422·404)로 던진다.
 * complete 경로만 본문 한도가 16MB다(main.ts configureBodyParsers). 나머지는 전역 기본 한도.
 */
@Controller('internal/jobs')
@UseGuards(WorkerAuthGuard)
export class PipelineInternalController {
  constructor(
    private readonly leaseService: PipelineLeaseService,
    private readonly completionService: PipelineCompletionService,
    private readonly failureService: PipelineFailureService,
  ) {}

  /** 실행 권한(lease) 받기. 200 granted · 409 superseded · 410 failed · 423 lease-active · 404 */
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

  /** 결과 제출(complete). 200 영수증(재전송도 같은 영수증) · 409 · 422 · 400 · 404 */
  @Post(':jobKey/complete')
  @HttpCode(HttpStatus.OK)
  completeJob(
    @Req() request: AuthenticatedWorker,
    @Param('jobKey') jobKey: string,
    @Body() body: CompleteJobBody,
  ): Promise<CompleteReceipt> {
    return this.completionService.completeJob(request.workerId, jobKey, body)
  }

  /** 영구 실패 기록(fail). 200(재전송도 같은 응답) · 409 lease-lost · 404 */
  @Post(':jobKey/fail')
  @HttpCode(HttpStatus.OK)
  failJob(
    @Req() request: AuthenticatedWorker,
    @Param('jobKey') jobKey: string,
    @Body() body: FailJobBody,
  ): Promise<FailReceipt> {
    return this.failureService.failJob(request.workerId, jobKey, body)
  }
}

/**
 * 공개(무인증) 영상 피드·상세. 관리자·워커 가드를 걸지 않는 읽기 전용 경로라 응답은 공개 계약
 * (@aitube/contracts public-video.ts) 필드만 싣는다. 응답·400·404는 그 계약 참고
 */
@Controller('public/videos')
export class PublicVideoController {
  constructor(private readonly publicVideoService: PublicVideoService) {}

  /** 공개 목록 한 쪽(요약 시각 최신순 20건, 다음 쪽은 nextCursor) */
  @Get()
  getVideoList(@Query() query: PublicVideoListQuery): Promise<PublicVideoListResponse> {
    return this.publicVideoService.getVideoList(query.cursor)
  }

  /** 공개 상세(대표 요약 본문과 영상 정보) */
  @Get(':videoId')
  getVideo(@Param() params: PublicVideoParams): Promise<PublicVideoDetail> {
    return this.publicVideoService.getVideo(params.videoId)
  }
}
