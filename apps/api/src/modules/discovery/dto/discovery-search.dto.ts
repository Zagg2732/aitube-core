import type { DiscoverySearchRequest } from '@aitube/contracts'
import { IsIn, IsString, Matches, MaxLength, ValidateIf } from 'class-validator'
import { DISCOVERY_SEARCH_ORDERS, DISCOVERY_SEARCH_TOPICS } from '../domain/discovery-search.js'

const QUERY_MAX_LENGTH = 500
const PAGE_TOKEN_MAX_LENGTH = 1024
const NON_WHITESPACE_PATTERN = /\S/
const REGION_CODE_PATTERN = /^[A-Z]{2}$/
const LANGUAGE_CODE_PATTERN = /^[a-z]{2,3}(?:-[A-Z]{2})?$/
const PAGE_TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/

export class DiscoverySearchBody implements DiscoverySearchRequest {
  @IsString()
  @Matches(NON_WHITESPACE_PATTERN)
  @MaxLength(QUERY_MAX_LENGTH)
  query!: string

  @IsIn(DISCOVERY_SEARCH_ORDERS)
  order!: DiscoverySearchRequest['order']

  @Matches(REGION_CODE_PATTERN)
  regionCode!: string

  @Matches(LANGUAGE_CODE_PATTERN)
  relevanceLanguage!: string

  @IsIn(DISCOVERY_SEARCH_TOPICS)
  topicId!: DiscoverySearchRequest['topicId']

  @ValidateIf((_body: DiscoverySearchBody, value: unknown) => value !== undefined)
  @Matches(PAGE_TOKEN_PATTERN)
  @MaxLength(PAGE_TOKEN_MAX_LENGTH)
  pageToken?: string
}
