'use client'

import { formatTimestamp } from '@/lib/format-timestamp'
import { useWatch } from '../hooks/useWatch'
import { toVideoShareUrl } from '../model/video-detail'

const COPY_FALLBACK_MESSAGE = '주소를 선택해 두었습니다. 복사해 쓰세요'

/** "이 시점 링크": 지금 재생 시각부터 여는 이 사이트 주소를 클립보드에 복사한다. 못 하면 주소를 보여 직접 복사하게 한다 */
export function ShareMomentButton() {
  const { videoId, readPlayerSec, setShareNotice } = useWatch()

  async function copyMomentLink() {
    const atSec = readPlayerSec()
    const url = toVideoShareUrl(window.location.origin, videoId, atSec)
    // 클립보드 API는 보안 출처(https·localhost)에서만 있다
    if (!window.isSecureContext || navigator.clipboard === undefined) {
      setShareNotice({ message: COPY_FALLBACK_MESSAGE, fallbackUrl: url })
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      setShareNotice({
        message: `${formatTimestamp(atSec)} 시점 링크를 복사했습니다`,
        fallbackUrl: null,
      })
    } catch {
      setShareNotice({ message: COPY_FALLBACK_MESSAGE, fallbackUrl: url })
    }
  }

  return (
    <button
      type="button"
      onClick={copyMomentLink}
      className="inline-flex cursor-pointer items-baseline gap-2 whitespace-nowrap border-2 border-on-stage bg-transparent px-4 py-2.5 font-black text-[15px] text-on-stage hover:bg-on-stage hover:text-stage"
    >
      이 시점 링크
    </button>
  )
}
