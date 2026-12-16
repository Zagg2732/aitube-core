// 관리자 잡 목록 한 행 규칙(domain/job-list.ts). 저장소 묶음·필터는 test/db/pipeline-job-list.db.test.ts.
import { describe, expect, it } from 'vitest'
import {
  type JobListEntry,
  toAdminVideoJobs,
} from '../../../src/modules/pipeline/domain/job-list.js'

const earlier = new Date('2026-12-10T00:00:00.000Z')
const later = new Date('2026-12-10T01:00:00.000Z')

function entry(jobKey: string, updatedAt: Date): JobListEntry {
  return {
    jobKey,
    state: 'COMPLETED',
    generation: 2,
    attempt: 1,
    failureKind: null,
    failureStage: null,
    updatedAt,
  }
}

describe('목록 한 행(toAdminVideoJobs)', () => {
  it('마지막 변경 시각은 두 잡 중 늦은 쪽이고, 요약 잡이 없으면 전사 잡의 시각이다', () => {
    const cases = [
      { transcribe: later, summarize: earlier, expected: later },
      { transcribe: earlier, summarize: later, expected: later },
      { transcribe: earlier, summarize: null, expected: earlier },
    ]
    for (const { transcribe, summarize, expected } of cases) {
      const row = toAdminVideoJobs(
        {
          videoId: 'Synth_vid-1',
          transcribe: entry('transcribe-Synth_vid-1-large-v3', transcribe),
          summarize: summarize === null ? null : entry('summarize-x', summarize),
          transcriptRepetition: null,
        },
        null,
      )
      expect(row.updatedAt).toBe(expected.toISOString())
    }
  })

  it('잡 응답에는 마지막 변경 시각을 싣지 않고 요약 잡이 없으면 null이다', () => {
    expect(
      toAdminVideoJobs(
        {
          videoId: 'Synth_vid-1',
          transcribe: entry('transcribe-Synth_vid-1-large-v3', earlier),
          summarize: null,
          transcriptRepetition: null,
        },
        { title: '합성 제목', channelTitle: '합성 채널', thumbnailUrl: null },
      ),
    ).toEqual({
      videoId: 'Synth_vid-1',
      title: '합성 제목',
      channelTitle: '합성 채널',
      thumbnailUrl: null,
      transcribe: {
        jobKey: 'transcribe-Synth_vid-1-large-v3',
        state: 'COMPLETED',
        generation: 2,
        attempt: 1,
        failureKind: null,
        failureStage: null,
      },
      summarize: null,
      transcriptRepetition: null,
      updatedAt: earlier.toISOString(),
    })
  })
})
