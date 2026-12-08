import type { DiscoveryPreviewResponse, RawLogDetail, RawLogListResponse } from '@aitube/contracts'
import { Controller, Get, Inject, Param, Query } from '@nestjs/common'
import { DiscoveryService } from './discovery.service.js'
import { RawLogDetailParams, RawLogListQuery } from './dto/raw-log.dto.js'

@Controller('admin/discovery')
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
