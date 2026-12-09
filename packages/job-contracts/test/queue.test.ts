import { describe, expect, it } from 'vitest'
import {
  DISPATCH_JOB_NAME,
  dispatchJobId,
  dispatchPayloadSchema,
  FRESH_QUEUE,
  QUEUE_NAMES,
  transcribeJobKey,
} from '../src/index.js'

const jobKey = transcribeJobKey({ videoId: 'Synth_vid-1', whisperModel: 'large-v3' })

describe('BullMQ 큐 계약', () => {
  it('큐는 fresh 하나이고 잡 이름은 dispatch다', () => {
    expect(FRESH_QUEUE).toBe('fresh')
    expect(QUEUE_NAMES).toEqual(['fresh'])
    expect(DISPATCH_JOB_NAME).toBe('dispatch')
  })

  it('페이로드는 jobKey·generation 두 식별자만 받는다', () => {
    expect(dispatchPayloadSchema.parse({ jobKey, generation: 1 })).toEqual({
      jobKey,
      generation: 1,
    })
  })

  it('업무 데이터 등 다른 필드, 콜론·공백이 든 job_key, 1 미만·정수 아닌 세대는 거절한다', () => {
    const invalid = [
      { jobKey, generation: 1, videoId: 'Synth_vid-1' },
      { jobKey, generation: 1, params: { whisperModel: 'large-v3' } },
      { jobKey: 'transcribe:Synth_vid-1', generation: 1 },
      { jobKey: 'transcribe Synth_vid-1', generation: 1 },
      { jobKey: '', generation: 1 },
      { jobKey: 'k'.repeat(201), generation: 1 },
      { jobKey, generation: 0 },
      { jobKey, generation: 1.5 },
      { jobKey, generation: '1' },
      { jobKey },
    ]
    for (const payload of invalid) {
      expect(dispatchPayloadSchema.safeParse(payload).success, JSON.stringify(payload)).toBe(false)
    }
  })

  it('jobId는 <job_key>-g<세대>이고 콜론이 없으며 세대가 다르면 달라진다', () => {
    expect(dispatchJobId({ jobKey, generation: 1 })).toBe('transcribe-Synth_vid-1-large-v3-g1')
    expect(dispatchJobId({ jobKey, generation: 2 })).toBe('transcribe-Synth_vid-1-large-v3-g2')
    expect(dispatchJobId({ jobKey, generation: 1 })).not.toContain(':')
  })
})
