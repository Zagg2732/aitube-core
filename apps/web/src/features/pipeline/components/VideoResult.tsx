import type { AdminVideoResultResponse } from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { FailureAlert } from '@aitube/web-shared/components/FailureAlert'
import { toYoutubeWatchHref } from '../model/video-result-display'
import type { GenerationSelection } from '../model/video-result-query'
import { SummaryPanel } from './SummaryPanel'
import { TranscriptPanel } from './TranscriptPanel'

interface VideoResultProps {
  result: ApiResult<AdminVideoResultResponse>
  /** URL로 고른 세대. 세대 링크가 다른 쪽 선택을 유지하는 데 쓴다 */
  selection: GenerationSelection
}

/** 영상 결과 상세: 제목·YouTube 원본 링크, 요약(위), 전사(아래). 404·401은 page가 먼저 처리한다 */
export function VideoResult({ result, selection }: VideoResultProps) {
  if (!result.ok) return <FailureAlert failure={result.failure} message={result.message} />

  const { videoId, title, transcript, summary } = result.body
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-1">
        <p className="text-lg font-medium">{title ?? videoId}</p>
        <p className="flex gap-3 text-sm text-zinc-500">
          <span className="font-mono">{videoId}</span>
          <a
            href={toYoutubeWatchHref(videoId)}
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            YouTube에서 보기
          </a>
        </p>
      </div>
      <SummaryPanel
        videoId={videoId}
        summary={summary}
        transcript={transcript}
        selection={selection}
      />
      <TranscriptPanel transcript={transcript} selection={selection} />
    </div>
  )
}
