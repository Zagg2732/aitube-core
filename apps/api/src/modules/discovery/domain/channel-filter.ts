// 1차 필터 v1: 점수 없이 정형 사유(reasons)와 관찰 피처(signals)만 기록하는 순수 함수.
// 판정 우선순위는 reject > review > pass 이다.
import type {
  CategoryHint,
  ChannelEvaluation,
  Flag,
  Reason,
  SubscriberTier,
} from '@aitube/contracts'

/** 필터가 읽는 채널 필드(YouTube channels.list 항목과 같은 모양) */
export interface ChannelInput {
  id: string
  snippet?: {
    title?: string
    description?: string
    customUrl?: string
    publishedAt?: string
    country?: string
    defaultLanguage?: string
    thumbnails?: { default?: { url?: string }; high?: { url?: string } }
  }
  contentDetails?: { relatedPlaylists?: { uploads?: string } }
  statistics?: {
    subscriberCount?: string
    hiddenSubscriberCount?: boolean
    videoCount?: string
    viewCount?: string
  }
}

interface AiKeywordMatch {
  keywords: string[]
  categories: CategoryHint[]
}

/** 판정과 함께 저장하는 규칙 버전. 기준을 바꾸면 올린다. */
export const RULE_VERSION = 'v1'

const MIN_SUBSCRIBERS = 1000
const MIN_VIDEOS = 10
/** 구독자 구간 경계(이상) */
const TIER_1K = 1000
const TIER_10K = 10_000
const TIER_100K = 100_000

const HANGUL_PATTERN = /[가-힣]/
const DECIMAL_DIGITS_PATTERN = /^\d+$/
/** 영문 단어("GPT4o" → gpt, o) */
const ENGLISH_WORD_PATTERN = /[a-z]+/g
const LATIN_LETTER_PATTERN = /[a-z]/
const CATEGORY_HINTS = ['ai_dev', 'ai_trend'] as const

// 한글 키워드는 부분 문자열로, 영문 키워드는 영문 단어 단위로 찾는다(said 속 ai는 무시).
const AI_KEYWORDS: Record<CategoryHint, string[]> = {
  ai_dev: words(
    '개발 코딩 프로그래밍 클로드 랭체인 에이전트 딥러닝 머신러닝 파인튜닝 엔지니어링 ' +
      'claude langchain agent llm rag coding programming developer python',
  ),
  ai_trend: words(
    '인공지능 트렌드 자동화 생성형 챗봇 제미나이 생산성 ' +
      'ai gpt chatgpt openai gemini chatbot automation productivity',
  ),
}

const INSTITUTION_KEYWORDS = words(
  '고등학교 대학교 대학 학과 학부 연구실 연구소 폴리텍 위원회 사업단 추진단 과학관 협회 교육원 학회 사관학교',
)

export function evaluateChannel(channel: ChannelInput): ChannelEvaluation {
  const title = channel.snippet?.title ?? ''
  const description = channel.snippet?.description ?? ''
  const uploadsPlaylistId = channel.contentDetails?.relatedPlaylists?.uploads?.trim() || null
  const isHidden = channel.statistics?.hiddenSubscriberCount === true
  const subscribers = isHidden ? null : toCount(channel.statistics?.subscriberCount)
  const videos = toCount(channel.statistics?.videoCount)

  // 관찰 피처
  const { keywords, categories } = findAiKeywords(`${title}\n${description}`)
  const hasInstitutionTitle = INSTITUTION_KEYWORDS.some((keyword) => title.includes(keyword))

  const flags: Flag[] = [
    HANGUL_PATTERN.test(title + description) ? 'KOREAN_METADATA' : 'NON_KOREAN_METADATA',
  ]
  if (!channel.snippet?.country) flags.push('COUNTRY_MISSING')
  if (!description.trim()) flags.push('EMPTY_DESCRIPTION')
  if (hasInstitutionTitle) flags.push('INSTITUTION_TITLE_HINT')

  // 1) reject: 하나라도 있으면 거절
  const rejectReasons: Reason[] = []
  if (!uploadsPlaylistId) rejectReasons.push('NO_UPLOADS_PLAYLIST')
  if (!videos) rejectReasons.push('NO_VIDEOS')
  if (isHidden) rejectReasons.push('SUBSCRIBER_COUNT_HIDDEN')
  else if (subscribers === null || subscribers < MIN_SUBSCRIBERS) {
    rejectReasons.push('SUBSCRIBER_BELOW_THRESHOLD')
  }

  // 2) review: 사람이 확인할 사유
  const reviewReasons: Reason[] = []
  if (videos && videos < MIN_VIDEOS) reviewReasons.push('LOW_VIDEO_COUNT')
  if (categories.length === 0) reviewReasons.push('WEAK_AI_SIGNAL')
  if (hasInstitutionTitle) reviewReasons.push('INSTITUTION_TITLE_HINT')

  // 3) 판정
  let decision: ChannelEvaluation['decision'] = 'pass'
  let reasons: Reason[] = ['MEETS_SUBSCRIBER_THRESHOLD', 'HAS_UPLOADS_PLAYLIST', 'AI_TOPIC_MATCHED']
  if (rejectReasons.length > 0) {
    decision = 'reject'
    reasons = rejectReasons
  } else if (reviewReasons.length > 0) {
    decision = 'review'
    reasons = reviewReasons
  }

  return {
    channelId: channel.id,
    title,
    customUrl: channel.snippet?.customUrl ?? null,
    thumbnailUrl:
      channel.snippet?.thumbnails?.high?.url ?? channel.snippet?.thumbnails?.default?.url ?? null,
    description,
    publishedAt: channel.snippet?.publishedAt ?? null,
    country: channel.snippet?.country ?? null,
    defaultLanguage: channel.snippet?.defaultLanguage ?? null,
    subscriberCount: subscribers,
    hiddenSubscriberCount: isHidden,
    videoCount: videos,
    viewCount: toCount(channel.statistics?.viewCount),
    uploadsPlaylistId,
    decision,
    reasons,
    signals: {
      categoryHints: categories,
      matchedKeywords: keywords,
      subscriberTier: toSubscriberTier(isHidden, subscribers),
      flags,
    },
  }
}

/** "123" 같은 0 이상 정수 문자열만 숫자로 바꾼다. */
function toCount(value: string | undefined): number | null {
  return value !== undefined && DECIMAL_DIGITS_PATTERN.test(value) ? Number(value) : null
}

function toSubscriberTier(isHidden: boolean, subscribers: number | null): SubscriberTier {
  if (isHidden) return 'hidden'
  if (subscribers === null || subscribers < TIER_1K) return 'under_1k'
  if (subscribers < TIER_10K) return '1k_to_10k'
  if (subscribers < TIER_100K) return '10k_to_100k'
  return '100k_plus'
}

function findAiKeywords(text: string): AiKeywordMatch {
  const lower = text.toLowerCase()
  const englishWords = new Set(lower.match(ENGLISH_WORD_PATTERN))
  const keywords: string[] = []
  const categories: CategoryHint[] = []
  for (const category of CATEGORY_HINTS) {
    const found = AI_KEYWORDS[category].filter((keyword) =>
      LATIN_LETTER_PATTERN.test(keyword) ? englishWords.has(keyword) : lower.includes(keyword),
    )
    if (found.length > 0) categories.push(category)
    keywords.push(...found)
  }
  return { keywords, categories }
}

function words(list: string): string[] {
  return list.split(' ')
}
