import type { PublicVideoDetail, PublicVideoListResponse } from '@aitube/contracts'
import { Controller, Get, Param, Query } from '@nestjs/common'
import { CatalogService } from './catalog.service.js'
import { PublicVideoListQuery, PublicVideoParams } from './dto/public-video.dto.js'

/**
 * 공개 카탈로그 진입점(무인증, GET만). 관리자·워커 가드를 걸지 않으므로 응답은 공개 계약
 * (@aitube/contracts public-video.ts) 필드만 싣는다. 응답·400·404는 그 계약 참고
 */
@Controller('public/videos')
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  /** 공개 목록 한 쪽(요약 시각 최신순 20건, 다음 쪽은 nextCursor) */
  @Get()
  getVideoList(@Query() query: PublicVideoListQuery): Promise<PublicVideoListResponse> {
    return this.catalogService.getVideoList(query.cursor)
  }

  /** 공개 상세(대표 요약 본문과 영상 정보) */
  @Get(':videoId')
  getVideo(@Param() params: PublicVideoParams): Promise<PublicVideoDetail> {
    return this.catalogService.getVideo(params.videoId)
  }
}
