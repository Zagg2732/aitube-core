import type { SearchResponse } from '@aitube/contracts'
import { Controller, Get, Query, UseGuards } from '@nestjs/common'
import { SearchQuery } from './dto/search.dto.js'
import { SearchRateLimitGuard } from './guard/search-rate-limit.guard.js'
import { SearchService } from './search.service.js'

/** 공개(무인증) 검색. 요청 속도 제한은 질의 검증보다 먼저 센다(형식이 틀린 요청도 횟수에 든다) */
@Controller('search')
@UseGuards(SearchRateLimitGuard)
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get()
  getSearchResultList(@Query() { q }: SearchQuery): Promise<SearchResponse> {
    return this.search.getSearchResultList(q)
  }
}
