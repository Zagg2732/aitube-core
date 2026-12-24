import type {
  AdminFeaturedVideoResponse,
  AdminJobListResponse,
  AdminVideoCategoryListResponse,
  AdminVideoCategoryResponse,
  PublicVideoDetail,
  PublicVideoListResponse,
} from '@aitube/contracts'
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common'
import { AdminAuthGuard } from '../admin-auth/guard/admin-auth.guard.js'
import { AdminJobListService, CatalogCategoryService, CatalogService } from './catalog.service.js'
import { AdminJobListQuery } from './dto/admin-job-list.dto.js'
import { UpdateFeaturedVideoDto } from './dto/featured-video.dto.js'
import { PublicVideoListQuery, PublicVideoParams } from './dto/public-video.dto.js'
import {
  AdminVideoCategoryListQuery,
  AdminVideoCategoryParams,
  UpdateVideoCategoryDto,
} from './dto/video-category.dto.js'

interface AdminRequest {
  adminId: string
}

/**
 * 공개 카탈로그 진입점(무인증, GET만). 관리자·워커 가드를 걸지 않으므로 응답은 공개 계약
 * (@aitube/contracts public-video.ts) 필드만 싣는다. 응답·400·404는 그 계약 참고
 */
@Controller('public/videos')
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  /** 공개 목록 한 쪽(업로드 날짜(서울 일) 최신순, 같은 날은 조회수 많은 순 20건, 다음 쪽은 nextCursor) */
  @Get()
  getVideoList(@Query() query: PublicVideoListQuery): Promise<PublicVideoListResponse> {
    return this.catalogService.getVideoList(query.cursor, query.category)
  }

  /** 공개 상세(대표 요약 본문과 영상 정보) */
  @Get(':videoId')
  getVideo(@Param() params: PublicVideoParams): Promise<PublicVideoDetail> {
    return this.catalogService.getVideo(params.videoId)
  }
}

@Controller('admin/catalog/featured')
@UseGuards(AdminAuthGuard)
export class CatalogFeaturedVideoController {
  constructor(private readonly catalogService: CatalogService) {}

  @Get()
  async getFeaturedVideo(): Promise<AdminFeaturedVideoResponse> {
    return { featured: await this.catalogService.getFeaturedVideo() }
  }

  @Put()
  async updateFeaturedVideo(
    @Body() body: UpdateFeaturedVideoDto,
    @Req() request: AdminRequest,
  ): Promise<AdminFeaturedVideoResponse> {
    return { featured: await this.catalogService.updateFeaturedVideo(body, request.adminId) }
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteFeaturedVideo(@Req() request: AdminRequest): Promise<void> {
    return this.catalogService.deleteFeaturedVideo(request.adminId)
  }
}

@Controller('admin/catalog/categories')
@UseGuards(AdminAuthGuard)
export class CatalogCategoryController {
  constructor(private readonly categories: CatalogCategoryService) {}

  @Get()
  getCategoryList(
    @Query() query: AdminVideoCategoryListQuery,
  ): Promise<AdminVideoCategoryListResponse> {
    return this.categories.getCategoryList(query.category, query.cursor)
  }

  @Put(':videoId')
  async updateVideoCategory(
    @Param() params: AdminVideoCategoryParams,
    @Body() body: UpdateVideoCategoryDto,
  ): Promise<AdminVideoCategoryResponse> {
    return { item: await this.categories.updateVideoCategory(params.videoId, body) }
  }
}

/**
 * 관리자 잡 목록(영상 1개 = 1행, 정렬·쪽 나누기). 경로는 pipeline 관리자 화면 그대로이고, 통계 정렬 때문에 catalog가 조립한다
 * (AdminJobListService). status = all·active·failed, sort = processed·uploaded·views·likes, size = 10·30·50·100, page ≥ 1
 */
@Controller('admin/pipeline/jobs')
@UseGuards(AdminAuthGuard)
export class AdminJobListController {
  constructor(private readonly jobList: AdminJobListService) {}

  @Get()
  getJobList(@Query() query: AdminJobListQuery): Promise<AdminJobListResponse> {
    return this.jobList.getJobList(query)
  }
}
