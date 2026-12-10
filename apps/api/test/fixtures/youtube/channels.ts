// 합성(synthetic) YouTube 채널 fixture. 실제 채널·개인정보를 담지 않는다.
import type { YouTubeChannel } from '../../../src/modules/discovery/client/youtube.types.js'

export interface ChannelOptions {
  id?: string
  title?: string
  description?: string
  country?: string
  defaultLanguage?: string
  uploads?: string
  subscriberCount?: string
  hiddenSubscriberCount?: boolean
  videoCount?: string
}

/** 기본값은 pass 조건(구독자 5,000·영상 50·업로드 재생목록·AI 키워드·국가 KR)을 모두 만족한다. */
export function syntheticChannel(options: ChannelOptions = {}): YouTubeChannel {
  function hasOption(key: keyof ChannelOptions): boolean {
    return key in options
  }

  return {
    id: options.id ?? 'UCsynthetic0001',
    snippet: {
      title: options.title ?? '합성 AI 개발 채널',
      description: options.description ?? '생성형 AI와 코딩 자동화를 다루는 합성 채널입니다.',
      country: hasOption('country') ? options.country : 'KR',
      defaultLanguage: options.defaultLanguage,
    },
    contentDetails: {
      relatedPlaylists: { uploads: hasOption('uploads') ? options.uploads : 'UUsynthetic0001' },
    },
    statistics: {
      subscriberCount: hasOption('subscriberCount') ? options.subscriberCount : '5000',
      hiddenSubscriberCount: options.hiddenSubscriberCount ?? false,
      videoCount: hasOption('videoCount') ? options.videoCount : '50',
    },
  }
}
