import { describe, expect, it } from 'vitest'
import { isVideoId, parseVideoId } from '../../../src/features/pipeline/model/video-id'

const VIDEO_ID = 'Ab3_dE-fGhI'

describe('영상 ID 추출(parseVideoId)', () => {
  it.each([
    ['11자 영상 ID(앞뒤 공백 무시)', ` ${VIDEO_ID} `],
    ['watch 링크', `https://www.youtube.com/watch?v=${VIDEO_ID}`],
    ['다른 쿼리가 섞인 watch 링크', `https://youtube.com/watch?list=PLx&v=${VIDEO_ID}&t=42s`],
    ['모바일 watch 링크', `https://m.youtube.com/watch?v=${VIDEO_ID}`],
    ['scheme 없는 watch 링크', `www.youtube.com/watch?v=${VIDEO_ID}`],
    ['shorts 링크', `https://www.youtube.com/shorts/${VIDEO_ID}?feature=share`],
    ['youtu.be 링크', `https://youtu.be/${VIDEO_ID}?si=synthetic`],
    ['scheme 없는 youtu.be 링크', `youtu.be/${VIDEO_ID}`],
  ])('%s에서 ID를 뽑는다', (_label, input) => {
    expect(parseVideoId(input)).toBe(VIDEO_ID)
  })

  it.each([
    ['빈 입력', ''],
    ['10자 ID', 'Ab3_dE-fGh'],
    ['허용하지 않는 문자가 든 ID', 'Ab3_dE-fGh!'],
    ['v 파라미터 없는 watch 링크', 'https://www.youtube.com/watch?list=PLx'],
    ['ID가 짧은 youtu.be 링크', 'https://youtu.be/abc'],
    ['ID 없는 shorts 링크', 'https://www.youtube.com/shorts/'],
    ['채널 링크', 'https://www.youtube.com/@synthetic'],
    ['YouTube가 아닌 주소', `https://example.com/watch?v=${VIDEO_ID}`],
  ])('%s는 null이다', (_label, input) => {
    expect(parseVideoId(input)).toBeNull()
  })
})

describe('영상 ID 형식(isVideoId)', () => {
  it.each([
    [VIDEO_ID, true],
    ['Ab3_dE-fGh', false],
    ['..', false],
    [` ${VIDEO_ID}`, false],
    [`${VIDEO_ID}/x`, false],
  ])('%s는 %s다(상세 경로 세그먼트는 공백을 다듬지 않는다)', (value, expected) => {
    expect(isVideoId(value)).toBe(expected)
  })
})
