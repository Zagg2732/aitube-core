// 잡 자식 진행 추리기(createProgressTracker): yt2script 진행 콜백 중 부모 로그로 보낼 것만 고른다.
import { describe, expect, it } from 'vitest'
import type { JobProgress } from '../../../src/modules/job/client/job-process.client.js'
import { createProgressTracker } from '../../../src/modules/job/client/job-progress.js'

describe('잡 진행 추리기(createProgressTracker)', () => {
  it('percent가 있는 단계는 콜백이 많아도 25·50·75·100 경계를 처음 넘을 때만 한 줄씩 보낸다', () => {
    const { track, reported } = createTracker()
    track({ stage: 'transcribe', state: 'started' })
    for (let percent = 0; percent <= 100; percent += 1) {
      track({ stage: 'transcribe', state: 'running', percent })
    }

    expect(reported).toEqual([
      { type: 'stage', stage: 'transcribe' },
      { type: 'percent', stage: 'transcribe', percent: 25 },
      { type: 'percent', stage: 'transcribe', percent: 50 },
      { type: 'percent', stage: 'transcribe', percent: 75 },
      { type: 'percent', stage: 'transcribe', percent: 100 },
    ])
  })

  it('한 번에 여러 경계를 넘으면 가장 높은 경계 하나만 보내고, 새 단계가 시작되면 경계를 다시 센다', () => {
    const { track, reported } = createTracker()
    track({ stage: 'download-audio', state: 'running', percent: 80, bytes: 1 })
    track({ stage: 'download-audio', state: 'running', percent: 60 })
    track({ stage: 'transcribe', state: 'started' })
    track({ stage: 'transcribe', state: 'running', percent: 30 })

    expect(reported).toEqual([
      { type: 'percent', stage: 'download-audio', percent: 75 },
      { type: 'stage', stage: 'transcribe' },
      { type: 'percent', stage: 'transcribe', percent: 25 },
    ])
  })

  it('percent가 없는 요약은 요청 순번이 바뀔 때만 보내고 tokens만 바뀌는 콜백·재요청·끝 이벤트는 보내지 않는다', () => {
    const { track, reported } = createTracker()
    track({ stage: 'summarize', state: 'started' })
    for (let tokens = 1; tokens <= 50; tokens += 1) {
      track({ stage: 'summarize', state: 'running', attempt: 1, attempts: 3, tokens })
    }
    track({ stage: 'summarize', state: 'retry', attempt: 1, attempts: 3, problems: ['합성'] })
    track({ stage: 'summarize', state: 'running', attempt: 2, attempts: 3, tokens: 1 })
    track({ stage: 'summarize', state: 'running', attempt: 2, attempts: 3, tokens: 2 })
    track({ stage: 'summarize', state: 'done' })

    expect(reported).toEqual([
      { type: 'stage', stage: 'summarize' },
      { type: 'attempt', stage: 'summarize', attempt: 1, attempts: 3 },
      { type: 'attempt', stage: 'summarize', attempt: 2, attempts: 3 },
    ])
  })

  it('같은 단계가 연달아 시작되면 한 줄만 보내고, 다른 단계를 사이에 둔 재진입은 다시 보낸다', () => {
    const { track, reported } = createTracker()
    track({ stage: 'save-result', state: 'started' })
    track({ stage: 'transcribe', state: 'started' })
    track({ stage: 'save-result', state: 'started' })
    track({ stage: 'save-result', state: 'started' })

    expect(reported).toEqual([
      { type: 'stage', stage: 'save-result' },
      { type: 'stage', stage: 'transcribe' },
      { type: 'stage', stage: 'save-result' },
    ])
  })

  it('오디오 단계 시작은 보내지 않는다(캐시 적중 여부를 아는 오디오 출처 진행이 대신한다)', () => {
    const { track, reported } = createTracker()
    track({ stage: 'fetch-video-info', state: 'started' })
    track({ stage: 'download-audio', state: 'started' })

    expect(reported).toEqual([{ type: 'stage', stage: 'fetch-video-info' }])
  })
})

function createTracker() {
  const reported: JobProgress[] = []
  const track = createProgressTracker((progress) => {
    reported.push(progress)
  })
  return { track, reported }
}
