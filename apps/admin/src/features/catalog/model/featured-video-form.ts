export type FeaturedVideoFormState = { ok: boolean; message: string } | undefined

export type FeaturedVideoFormAction = (
  state: FeaturedVideoFormState,
  formData: FormData,
) => Promise<FeaturedVideoFormState>

type FeaturedVideoReason = { ok: true; reasonText?: string } | { ok: false; message: string }

export const FEATURED_REASON_MAX_LENGTH = 1_000

export function readFeaturedVideoReason(formData: FormData): FeaturedVideoReason {
  const reasonText = formData.get('reasonText')
  if (reasonText === null) return { ok: true }
  if (typeof reasonText !== 'string' || reasonText.length > FEATURED_REASON_MAX_LENGTH) {
    return { ok: false, message: '추천 사유는 1,000자 이내의 텍스트로 입력하세요.' }
  }
  const trimmedReason = reasonText.trim()
  return trimmedReason ? { ok: true, reasonText: trimmedReason } : { ok: true }
}
