import { describe, expect, it } from 'vitest'
import {
  jobKindSchema,
  summarizeJobParamsSchema,
  TRANSCRIBE_JOB_KEY_PATTERN,
  transcribeJobKey,
  transcribeJobParamsSchema,
} from '../src/index.js'

const videoId = 'Syn_thetic-1'.slice(0, 11)

describe('잡 종류·파라미터 계약', () => {
  it('잡 종류는 transcribe·summarize뿐이다', () => {
    expect(jobKindSchema.options).toEqual(['transcribe', 'summarize'])
    expect(jobKindSchema.safeParse('run').success).toBe(false)
  })

  it('transcribe 파라미터는 11자 영상 ID와 whisper 모델 이름을 받는다', () => {
    expect(transcribeJobParamsSchema.parse({ videoId, whisperModel: 'large-v3' })).toEqual({
      videoId,
      whisperModel: 'large-v3',
    })
  })

  it('잘못된 영상 ID·모델 이름·알 수 없는 필드는 거절한다', () => {
    const invalid = [
      { videoId: 'short', whisperModel: 'large-v3' },
      { videoId: `${videoId}x`, whisperModel: 'large-v3' },
      { videoId: 'abc$efgh1jk', whisperModel: 'large-v3' },
      { videoId, whisperModel: 'large v3' },
      { videoId, whisperModel: 'large-v3;rm' },
      { videoId, whisperModel: 'Large-V3' },
      { videoId, whisperModel: 'large:v3' },
      { videoId, whisperModel: '-large' },
      { videoId, whisperModel: 'large--v3' },
      { videoId, whisperModel: 'a'.repeat(65) },
      { videoId, whisperModel: '' },
      { videoId, whisperModel: 'large-v3', extra: true },
    ]
    for (const params of invalid) {
      expect(transcribeJobParamsSchema.safeParse(params).success, JSON.stringify(params)).toBe(
        false,
      )
    }
  })

  it('summarize 파라미터는 같은 영상의 전사 job_key와 콜론 포함 요약 모델을 받는다', () => {
    const transcriptJobKey = transcribeJobKey({ videoId, whisperModel: 'large-v3' })
    expect(
      summarizeJobParamsSchema.safeParse({ videoId, transcriptJobKey, summaryModel: 'synth:7b' })
        .success,
    ).toBe(true)
    const otherVideo = transcribeJobKey({ videoId: 'Other_vid-2', whisperModel: 'large-v3' })
    expect(
      summarizeJobParamsSchema.safeParse({
        videoId,
        transcriptJobKey: otherVideo,
        summaryModel: 'synth:7b',
      }).success,
    ).toBe(false)
    expect(
      summarizeJobParamsSchema.safeParse({ videoId, transcriptJobKey, summaryModel: 'synth 7b' })
        .success,
    ).toBe(false)
  })
})

describe('전사 잡 키(job_key)', () => {
  it('transcribe-<영상 ID>-<모델> 형태이고 콜론이 없다', () => {
    const key = transcribeJobKey({ videoId, whisperModel: 'large-v3' })
    expect(key).toBe(`transcribe-${videoId}-large-v3`)
    expect(key).not.toContain(':')
    expect(TRANSCRIBE_JOB_KEY_PATTERN.test(key)).toBe(true)
  })

  it('같은 입력은 같은 키, 모델이나 영상이 다르면 다른 키다', () => {
    const key = (v: string, m: string) => transcribeJobKey({ videoId: v, whisperModel: m })
    expect(key(videoId, 'large-v3')).toBe(key(videoId, 'large-v3'))
    expect(key(videoId, 'large-v3')).not.toBe(key(videoId, 'medium'))
    expect(key(videoId, 'large-v3')).not.toBe(key('Other_vid-2', 'large-v3'))
  })
})
