import type { DiscoveryPreviewResponse, RawLogDetail, RawLogListResponse } from '@aitube/contracts'
import { Controller, Get, Inject, Param, Query, UseGuards } from '@nestjs/common'
import { AdminAuthGuard } from '../admin-auth/guard/admin-auth.guard.js'
import { DiscoveryService } from './discovery.service.js'
import { RawLogDetailParams, RawLogListQuery } from './dto/raw-log.dto.js'

// 관리자 세션이 없으면 가드가 파라미터 검증·데이터 조회 전에 401로 끝낸다
@Controller('admin/discovery')
@UseGuards(AdminAuthGuard)
export class DiscoveryController {
  constructor(@Inject(DiscoveryService) private readonly discoveryService: DiscoveryService) {}

  /** 저장된 발굴 후보(1차 필터 판정·최근 영상)와 판정별 집계 */
  @Get('preview')
  preview(): Promise<DiscoveryPreviewResponse> {
    return this.discoveryService.getPreview()
  }

  @Get('raw')
  listRawLogs(@Query() query: RawLogListQuery): Promise<RawLogListResponse> {
    return this.discoveryService.getRawLogList(query.entityId)
  }

  @Get('raw/:id')
  rawLog(@Param() params: RawLogDetailParams): Promise<RawLogDetail> {
    return this.discoveryService.getRawLog(params.id)
  }
}
