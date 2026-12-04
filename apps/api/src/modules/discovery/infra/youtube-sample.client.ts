import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { ServiceUnavailableException } from '@nestjs/common'
import type { YouTubeChannel, YouTubeSearchItem } from './youtube.types.js'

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
    const dir = process.env.YOUTUBE_SAMPLE_DIR
    if (!dir) {
      throw new ServiceUnavailableException('샘플 데이터 디렉터리가 설정되지 않았습니다.')
    }

    // 검색은 최신 파일부터 이어붙이고, 상세는 오래된 파일부터 넣어 Map에서 최신 통계가 이기게 한다
    const searchItems = (await readPool<YouTubeSearchItem>(dir, '채널검색_response'))
      .reverse()
      .flat()
    const channelItems = (await readPool<YouTubeChannel>(dir, '채널상세_response')).flat()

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
}

/**
 * <prefix>*.json 파일들의 items를 접미사 오름차순(오래된 것부터)으로 읽는다.
 * 파일 경로나 원본 오류는 응답에 싣지 않는다.
 */
async function readPool<T>(dir: string, prefix: string): Promise<T[][]> {
  try {
    const suffixes = (await readdir(dir))
      .filter((name) => name.startsWith(prefix) && name.endsWith('.json'))
      .map((name) => name.slice(prefix.length, -'.json'.length))
      .sort()
    if (suffixes.length === 0) throw new Error('파일 없음')
    return await Promise.all(
      suffixes.map(async (suffix) => {
        const body = JSON.parse(await readFile(path.join(dir, `${prefix}${suffix}.json`), 'utf8'))
        if (!Array.isArray(body.items)) throw new Error('items 배열 없음')
        return body.items as T[]
      }),
    )
  } catch {
    throw new ServiceUnavailableException('샘플 데이터 파일을 읽을 수 없습니다.')
  }
}
