// 승인 채널 진행 집계(domain/collection-progress.ts) 단위 테스트. 대표 잡 선택은 test/db/channel-collection.db.test.ts가 실제 PG로 본다.
import { describe, expect, it } from 'vitest'
import {
  countCollectionProgress,
  type VideoJobStateEntry,
} from '../../../src/modules/pipeline/domain/collection-progress.js'

describe('진행 집계(countCollectionProgress)', () => {
  it('수집 편수는 영상 수, 완료는 종류별 대표 잡이 COMPLETED인 영상, 실패·취소는 전사·요약 중 하나라도 그 상태인 영상이다', () => {
    const states = new Map<string, VideoJobStateEntry>([
      ['done', { transcribe: 'COMPLETED', summarize: 'COMPLETED' }],
      ['summarizing', { transcribe: 'COMPLETED', summarize: 'RUNNING' }],
      ['summary-failed', { transcribe: 'COMPLETED', summarize: 'FAILED' }],
      ['transcribe-failed', { transcribe: 'FAILED', summarize: null }],
      ['summary-cancelled', { transcribe: 'COMPLETED', summarize: 'CANCELLED' }],
      ['cancelled', { transcribe: 'CANCELLED', summarize: null }],
    ])
    // 잡이 아직 없는 영상(no-job)은 수집 편수에만 든다
    const videoIds = [...states.keys(), 'no-job']

    expect(countCollectionProgress(videoIds, states)).toEqual({
      collectedCount: 7,
      transcribedCount: 4,
      summarizedCount: 1,
      failedCount: 2,
      cancelledCount: 2,
    })
  })
})
