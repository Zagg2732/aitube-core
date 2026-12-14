// 요약 리비전 본문 → 공개 요약 본문. 워커가 보낸 model·attempts·createdAtMs 등 운영 값은 싣지 않고,
// 공개 계약(@aitube/contracts public-video.ts) 필드만 하나씩 옮긴다(장면 시각 start → startSec).
import type { NormalizedSummary } from '@aitube/job-contracts'
import type { PublicSummaryBody } from '../domain/public-video.js'

export function toPublicSummaryBody(summary: NormalizedSummary): PublicSummaryBody {
  return {
    oneLine: summary.oneLine,
    keyPoints: summary.keyPoints,
    details: summary.details.map((detail) => ({ startSec: detail.start, content: detail.content })),
    terms: summary.terms.map((term) => ({ term: term.term, description: term.description })),
    watchPoints: summary.watchPoints.map((point) => ({
      audience: point.audience,
      reason: point.reason,
      scenes: point.scenes.map((scene) => ({
        startSec: scene.start,
        description: scene.description,
      })),
    })),
    aiTech: summary.aiTech,
    generalTech: summary.generalTech,
  }
}
