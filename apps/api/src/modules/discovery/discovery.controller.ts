import type { DiscoveryPreviewResponse } from '@aitube/contracts'
import { Controller, Get, Inject } from '@nestjs/common'
import { DiscoveryService } from './discovery.service.js'

@Controller('admin/discovery')
export class DiscoveryController {
  constructor(@Inject(DiscoveryService) private readonly discoveryService: DiscoveryService) {}

  /** 저장된 발굴 후보(1차 필터 판정·최근 영상)와 판정별 집계 */
  @Get('preview')
  preview(): Promise<DiscoveryPreviewResponse> {
    return this.discoveryService.preview()
  }
}
