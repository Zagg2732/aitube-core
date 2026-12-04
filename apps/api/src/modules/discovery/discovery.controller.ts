import { Controller, Get, Inject } from '@nestjs/common'
import { DiscoveryService } from './discovery.service.js'
import type { DiscoveryPreviewResponse } from './dto/discovery.contract.js'

@Controller('admin/discovery')
export class DiscoveryController {
  constructor(@Inject(DiscoveryService) private readonly discoveryService: DiscoveryService) {}

  /** 샘플 채널 50개에 1차 필터를 적용한 결과 */
  @Get('preview')
  preview(): Promise<DiscoveryPreviewResponse> {
    return this.discoveryService.preview()
  }
}
