import { describe, expect, it } from 'vitest'
import { readFeaturedVideoReason } from '../../../src/features/catalog/model/featured-video-form'

describe('추천 사유 폼 읽기', () => {
  it.each([null, '', '  \n '])('빈 사유(%j)는 요청에서 생략한다', (reason) => {
    const formData = new FormData()
    if (reason !== null) formData.set('reasonText', reason)

    expect(readFeaturedVideoReason(formData)).toEqual({ ok: true })
  })

  it('입력한 사유의 앞뒤 공백을 제거한다', () => {
    const formData = new FormData()
    formData.set('reasonText', '  합성 사유  ')

    expect(readFeaturedVideoReason(formData)).toEqual({ ok: true, reasonText: '합성 사유' })
  })

  it('1,000자까지 허용하고 1,001자는 거부한다', () => {
    const maximum = '가'.repeat(1_000)
    const formData = new FormData()
    formData.set('reasonText', maximum)
    expect(readFeaturedVideoReason(formData)).toEqual({ ok: true, reasonText: maximum })

    formData.set('reasonText', `${maximum}가`)
    expect(readFeaturedVideoReason(formData)).toMatchObject({ ok: false })
  })

  it('텍스트 필드에 파일을 제출하면 거부한다', () => {
    const formData = new FormData()
    formData.set('reasonText', new Blob(['합성 사유']), 'reason.txt')

    expect(readFeaturedVideoReason(formData)).toMatchObject({ ok: false })
  })
})
