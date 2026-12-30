import type { SearchResponse } from '@aitube/contracts'
import { Controller, Get, Query, UseFilters, UseGuards } from '@nestjs/common'
import { RetryAfterFilter } from '../../common/http/retry-after.filter.js'
import { SearchQuery } from './dto/search.dto.js'
import { SearchRateLimitGuard } from './guard/search-rate-limit.guard.js'
import { SearchService } from './search.service.js'

/**
 * 공개(무인증) 검색. 요청 속도 제한은 질의 검증보다 먼저 센다(형식이 틀린 요청도 횟수에 든다).
 * 동시 실행 한도를 넘긴 503에는 Retry-After를 싣는다
 */
@Controller('search')
@UseGuards(SearchRateLimitGuard)
@UseFilters(RetryAfterFilter)
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get()
  getSearchResultList(@Query() { q }: SearchQuery): Promise<SearchResponse> {
    return this.search.getSearchResultList(q)
  }
}
