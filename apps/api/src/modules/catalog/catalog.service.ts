import type { PublicVideoDetail, PublicVideoListResponse } from '@aitube/contracts'
import { VIDEO_ID_PATTERN } from '@aitube/job-contracts'
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { PipelineSummaryService } from '../pipeline/pipeline.service.js'
import {
  PUBLIC_VIDEO_PAGE_SIZE,
  parsePublicFeedCursor,
  toPublicVideoDetail,
  toPublicVideoListPage,
} from './domain/public-video.js'

/**
 * 공개 카탈로그(무인증) 영상 피드·상세. 영상별 대표 요약은 pipeline(PipelineSummaryService)에서 읽고,
 * 공개 계약 필드만 옮겨 응답한다(domain/public-video.ts). 대표 요약이 없는 영상은 내보내지 않는다
 */
@Injectable()
export class CatalogService {
  constructor(private readonly summaries: PipelineSummaryService) {}

  /** 공개 목록 한 쪽(요약 시각 최신순 20건). 400 = 해석할 수 없는 cursor */
  async getVideoList(cursor: string | undefined): Promise<PublicVideoListResponse> {
    const after = cursor === undefined ? null : parsePublicFeedCursor(cursor, VIDEO_ID_PATTERN)
    if (cursor !== undefined && after === null) {
      throw new BadRequestException('cursor를 해석할 수 없습니다.')
    }
    // 다음 쪽이 있는지 알려고 한 건 더 읽는다
    const rows = await this.summaries.listLatestSummaries(
      after === null ? null : { createdAt: after.summarizedAt, videoId: after.videoId },
      PUBLIC_VIDEO_PAGE_SIZE + 1,
    )
    return toPublicVideoListPage(rows)
  }

  /** 공개 상세. 404 = 대표 요약이 없는 영상(잡·요약 리비전 없음) */
  async getVideo(videoId: string): Promise<PublicVideoDetail> {
    const summary = await this.summaries.findLatestSummary(videoId)
    if (summary === null) throw new NotFoundException('공개된 요약이 없는 영상입니다.')
    return toPublicVideoDetail(summary)
  }
}
