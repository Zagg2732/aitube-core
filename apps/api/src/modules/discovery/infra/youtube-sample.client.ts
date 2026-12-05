import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { RecentVideo } from '@aitube/contracts'
import { ServiceUnavailableException } from '@nestjs/common'
import type { YouTubeChannel, YouTubePlaylistItem, YouTubeSearchItem } from './youtube.types.js'

const RECENT_VIDEO_LIMIT = 10

export interface SampleChannels {
  totalSearchItems: number
  duplicateChannelCount: number
  missingChannelIds: string[]
  channels: YouTubeChannel[]
}

/**
 * YOUTUBE_SAMPLE_DIR에 누적된 search.list·channels.list 응답 파일 전체를 읽어 검색 순서대로 매핑한다.
 */
// @Injectable() 없음: 생성자 의존성이 없어 Nest 등록에 필요 없고, 데코레이터가 있으면
// scripts/discovery-uploads.ts(Node 타입 스트리핑)가 이 파일을 불러올 수 없다.
export class YouTubeSampleClient {
  async loadChannels(): Promise<SampleChannels> {
    const dir = sampleDir()
    const searchPool = await readPool<YouTubeSearchItem>(dir, '채널검색_response')
    const channelPool = await readPool<YouTubeChannel>(dir, '채널상세_response')
    if (searchPool.length === 0 || channelPool.length === 0) {
      throw new ServiceUnavailableException('샘플 데이터 파일을 읽을 수 없습니다.')
    }

    // 검색은 최신 파일부터 이어붙이고, 상세는 오래된 파일부터 넣어 Map에서 최신 통계가 이기게 한다
    const searchItems = searchPool.reverse().flat()
    const channelItems = channelPool.flat()

    // 1) 검색 결과의 채널 ID를 순서대로 모으며 중복 제거
    const searchIds = searchItems.map((item) => item.id?.channelId).filter((id) => id !== undefined)
    const uniqueIds = [...new Set(searchIds)]

    // 2) 상세 정보를 ID로 찾아 검색 순서대로 매핑 (없는 ID는 누락 목록에)
    const byId = new Map(channelItems.map((channel) => [channel.id, channel]))
    const channels: YouTubeChannel[] = []
    const missingChannelIds: string[] = []
    for (const id of uniqueIds) {
      const channel = byId.get(id)
      if (channel) channels.push(channel)
      else missingChannelIds.push(id)
    }

    return {
      totalSearchItems: searchItems.length,
      duplicateChannelCount: searchIds.length - uniqueIds.length,
      missingChannelIds,
      channels,
    }
  }

  /**
   * 채널동영상목록_response*.json을 채널별 최근 영상으로 묶는다.
   */
  async loadRecentUploads(): Promise<Map<string, RecentVideo[]>> {
    const byVideoId = new Map<string, YouTubePlaylistItem>()
    for (const item of (
      await readPool<YouTubePlaylistItem>(sampleDir(), '채널동영상목록_response')
    ).flat()) {
      const videoId = item.contentDetails?.videoId
      if (videoId) byVideoId.set(videoId, item)
    }

    const byChannel = new Map<string, RecentVideo[]>()
    for (const [videoId, { snippet, contentDetails }] of byVideoId) {
      if (!snippet?.channelId) continue
      const videos = byChannel.get(snippet.channelId) ?? []
      videos.push({
        videoId,
        title: snippet.title || '(제목 없음)',
        description: snippet.description ?? '',
        publishedAt: contentDetails?.videoPublishedAt ?? snippet.publishedAt ?? null,
        thumbnailUrl: snippet.thumbnails?.medium?.url ?? snippet.thumbnails?.default?.url ?? null,
      })
      byChannel.set(snippet.channelId, videos)
    }

    // 게시일 내림차순(ISO 문자열 비교, 날짜 없으면 뒤로), 채널당 최대 10편
    for (const [channelId, videos] of byChannel) {
      videos.sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
      byChannel.set(channelId, videos.slice(0, RECENT_VIDEO_LIMIT))
    }
    return byChannel
  }
}

function sampleDir(): string {
  const dir = process.env.YOUTUBE_SAMPLE_DIR
  if (!dir) throw new ServiceUnavailableException('샘플 데이터 디렉터리가 설정되지 않았습니다.')
  return dir
}

/**
 * <prefix>*.json 파일들의 items를 접미사 오름차순(오래된 것부터)으로 읽는다(파일 0개면 빈 배열).
 * 형식 오류(items가 객체 배열이 아님 등)는 503. 파일 경로나 원본 오류는 응답에 싣지 않는다.
 */
async function readPool<T>(dir: string, prefix: string): Promise<T[][]> {
  try {
    const suffixes = (await readdir(dir))
      .filter((name) => name.startsWith(prefix) && name.endsWith('.json'))
      .map((name) => name.slice(prefix.length, -'.json'.length))
      .sort()
    return await Promise.all(
      suffixes.map(async (suffix) => {
        const body = JSON.parse(await readFile(path.join(dir, `${prefix}${suffix}.json`), 'utf8'))
        const items: unknown = body.items
        if (
          !Array.isArray(items) ||
          items.some((item) => typeof item !== 'object' || item === null)
        ) {
          throw new Error('items가 객체 배열이 아님')
        }
        return items as T[]
      }),
    )
  } catch {
    throw new ServiceUnavailableException('샘플 데이터 파일을 읽을 수 없습니다.')
  }
}
