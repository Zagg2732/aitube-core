import type {
  DiscoveryPreviewResponse,
  DiscoverySearchDefaultsResponse,
  DiscoverySearchResponse,
  DiscoveryUploadsResponse,
  HumanReviewHistoryResponse,
  HumanReviewResult,
  ManualChannelResponse,
  RawLogDetail,
  RawLogListResponse,
} from '@aitube/contracts'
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
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import { AdminAuthGuard } from '../admin-auth/guard/admin-auth.guard.js'
import { DiscoveryService } from './discovery.service.js'
import { DiscoverySearchBody } from './dto/discovery-search.dto.js'
import { ChannelReviewParams, HumanReviewBody } from './dto/human-review.dto.js'
import { ManualChannelBody } from './dto/manual-channel.dto.js'
import { RawLogDetailParams, RawLogListQuery } from './dto/raw-log.dto.js'

/** AdminAuthGuard가 세션 검증 뒤 요청에 올린 관리자 식별자(서버 값). 클라이언트 헤더·본문은 쓰지 않는다 */
interface AdminRequest {
  adminId?: string
}

// 관리자 세션이 없으면 가드가 파라미터 검증·데이터 조회 전에 401로 끝낸다.
// 승인 채널 목록(GET admin/discovery/channels/approved)은 잡 집계를 붙이는 pipeline의 PipelineApprovedChannelController가 맡는다
// (discovery는 pipeline을 import하지 않는다: pipeline → discovery 방향만 있다)
@Controller('admin/discovery')
@UseGuards(AdminAuthGuard)
export class DiscoveryController {
  constructor(private readonly discoveryService: DiscoveryService) {}

  @Get('searches/defaults')
  getSearchDefaults(): DiscoverySearchDefaultsResponse {
    return this.discoveryService.getSearchDefaults()
  }

  @Post('searches')
  @HttpCode(HttpStatus.OK)
  fetchChannels(@Body() body: DiscoverySearchBody): Promise<DiscoverySearchResponse> {
    return this.discoveryService.fetchChannels(body)
  }

  @Post('uploads')
  @HttpCode(HttpStatus.OK)
  fetchMissingUploads(): Promise<DiscoveryUploadsResponse> {
    return this.discoveryService.fetchMissingUploads()
  }

  @Post('channels/manual')
  @HttpCode(HttpStatus.OK)
  addManualChannel(
    @Body() body: ManualChannelBody,
    @Req() request: AdminRequest,
  ): Promise<ManualChannelResponse> {
    if (!request.adminId) throw new UnauthorizedException()
    return this.discoveryService.addManualChannel(body, request.adminId)
  }

  /** 저장된 발굴 후보(1차 필터 판정·최근 영상)와 판정별 집계 */
  @Get('preview')
  getPreview(): Promise<DiscoveryPreviewResponse> {
    return this.discoveryService.getPreview()
  }

  @Get('raw')
  getRawLogList(@Query() query: RawLogListQuery): Promise<RawLogListResponse> {
    return this.discoveryService.getRawLogList(query.entityId)
  }

  /** 채널의 관리자 판정 이력(최신순, 최대 100건). 형식 오류 400, 후보 없음 404, 이력 없음은 빈 배열 */
  @Get('channels/:channelId/reviews')
  getChannelReviewList(@Param() params: ChannelReviewParams): Promise<HumanReviewHistoryResponse> {
    return this.discoveryService.getChannelReviewList(params.channelId)
  }

  /** 관리자 판정(승인·보류·거절·심사 초기화 + 사유)을 이력에 추가한다. 같은 requestKey 재전송은 기존 기록을 돌려준다 */
  @Post('channels/:channelId/review')
  saveChannelReview(
    @Param() params: ChannelReviewParams,
    @Body() body: HumanReviewBody,
    @Req() request: AdminRequest,
  ): Promise<HumanReviewResult> {
    // 가드를 통과했으면 항상 있다. 없으면 저장하지 않는다(fail closed)
    if (!request.adminId) throw new UnauthorizedException()
    const { requestKey, ...review } = body
    return this.discoveryService.saveChannelReview(
      params.channelId,
      requestKey,
      review,
      request.adminId,
    )
  }

  @Get('raw/:id')
  getRawLog(@Param() params: RawLogDetailParams): Promise<RawLogDetail> {
    return this.discoveryService.getRawLog(params.id)
  }
}
