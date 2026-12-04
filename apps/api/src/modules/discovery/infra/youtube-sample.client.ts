import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Injectable, ServiceUnavailableException } from '@nestjs/common'
import type { YouTubeChannel, YouTubeSearchItem } from './youtube.types.js'

export interface SampleChannels {
  totalSearchItems: number
  duplicateChannelCount: number
  missingChannelIds: string[]
  channels: YouTubeChannel[]
}

/** YOUTUBE_SAMPLE_DIR에 저장된 search.list·channels.list 응답을 읽어 검색 순서대로 매핑한다. */
@Injectable()
export class YouTubeSampleClient {
  async loadChannels(): Promise<SampleChannels> {
    const dir = process.env.YOUTUBE_SAMPLE_DIR
    if (!dir) {
      throw new ServiceUnavailableException('샘플 데이터 디렉터리가 설정되지 않았습니다.')
    }

    const searchItems = await readItems<YouTubeSearchItem>(dir, '채널검색_response.json')
    const channelItems = await readItems<YouTubeChannel>(dir, '채널상세_response.json')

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

/** 파일 경로나 원본 오류는 응답에 싣지 않는다. */
async function readItems<T>(dir: string, fileName: string): Promise<T[]> {
  try {
    const body = JSON.parse(await readFile(path.join(dir, fileName), 'utf8'))
    if (!Array.isArray(body.items)) throw new Error('items 배열 없음')
    return body.items
  } catch {
    throw new ServiceUnavailableException('샘플 데이터 파일을 읽을 수 없습니다.')
  }
}
