import type {
  AdminFeaturedVideo,
  PublicVideoDetail,
  PublicVideoListResponse,
  UpdateAdminFeaturedVideoRequest,
} from '@aitube/contracts'
import { VIDEO_ID_PATTERN } from '@aitube/job-contracts'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { PipelineSummaryService } from '../pipeline/pipeline.service.js'
import {
  PUBLIC_VIDEO_PAGE_SIZE,
  parsePublicFeedCursor,
  type SummaryHeadlineSource,
  toPublicVideoDetail,
  toPublicVideoListPage,
} from './domain/public-video.js'
import {
  type FeaturedVideoRecord,
  FeaturedVideoRepository,
} from './repository/featured-video.repository.js'

/**
 * 공개 카탈로그(무인증) 영상 피드·상세. 영상별 대표 요약은 pipeline(PipelineSummaryService)에서 읽고,
 * 공개 계약 필드만 옮겨 응답한다(domain/public-video.ts). 대표 요약이 없는 영상은 내보내지 않는다
 */
@Injectable()
export class CatalogService {
  constructor(
    private readonly summaries: PipelineSummaryService,
    private readonly featuredVideos: FeaturedVideoRepository,
  ) {}

  /** 공개 목록 한 쪽(요약 시각 최신순 20건). 400 = 해석할 수 없는 cursor */
  async getVideoList(cursor: string | undefined): Promise<PublicVideoListResponse> {
    const after = cursor === undefined ? null : parsePublicFeedCursor(cursor, VIDEO_ID_PATTERN)
    if (cursor !== undefined && after === null) {
      throw new BadRequestException('cursor를 해석할 수 없습니다.')
    }
    // 다음 쪽이 있는지 알려고 한 건 더 읽는다
    const [rows, manual] = await Promise.all([
      this.summaries.listLatestSummaries(
        after === null ? null : { createdAt: after.summarizedAt, videoId: after.videoId },
        PUBLIC_VIDEO_PAGE_SIZE + 1,
      ),
      after === null ? this.#findPublicFeaturedVideo() : null,
    ])
    return toPublicVideoListPage(rows, after === null, manual)
  }

  /** 공개 상세. 404 = 대표 요약이 없는 영상(잡·요약 리비전 없음) */
  async getVideo(videoId: string): Promise<PublicVideoDetail> {
    const summary = await this.summaries.findLatestSummary(videoId)
    if (summary === null) throw new NotFoundException('공개된 요약이 없는 영상입니다.')
    return toPublicVideoDetail(summary)
  }

  async getFeaturedVideo(): Promise<AdminFeaturedVideo | null> {
    const featured = await this.featuredVideos.findFeaturedVideo()
    return featured === null ? null : toAdminFeaturedVideo(featured)
  }

  async updateFeaturedVideo(
    { videoId, reasonText }: UpdateAdminFeaturedVideoRequest,
    adminId: string,
  ): Promise<AdminFeaturedVideo> {
    if ((await this.summaries.findLatestSummary(videoId)) === null) {
      throw new ConflictException('공개 피드에 표시할 수 없는 영상입니다.')
    }
    const featured = await this.featuredVideos.saveFeaturedVideo({
      videoId,
      featuredBy: adminId,
      reasonText: reasonText ?? null,
    })
    if (featured === null) throw new ConflictException('다른 추천 지정 요청이 먼저 반영됐습니다.')
    return toAdminFeaturedVideo(featured)
  }

  async deleteFeaturedVideo(adminId: string): Promise<void> {
    await this.featuredVideos.markFeaturedVideoAsUnfeatured(adminId)
  }

  async #findPublicFeaturedVideo(): Promise<SummaryHeadlineSource | null> {
    const featured = await this.featuredVideos.findFeaturedVideo()
    if (featured === null) return null
    const latest = await this.summaries.findLatestSummary(featured.videoId)
    if (latest === null) return null
    return {
      videoId: latest.videoId,
      createdAt: latest.createdAt,
      oneLine: latest.summary.oneLine,
      video: latest.video,
    }
  }
}

function toAdminFeaturedVideo(featured: FeaturedVideoRecord): AdminFeaturedVideo {
  return { ...featured, featuredAt: featured.featuredAt.toISOString() }
}
