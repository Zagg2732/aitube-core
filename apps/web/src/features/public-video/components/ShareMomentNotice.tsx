'use client'

import { useEffect, useRef } from 'react'
import { useWatch } from '../hooks/useWatch'

/** "이 시점 링크" 결과 안내 줄과, 복사하지 못했을 때 주소를 골라 둔 읽기 전용 입력칸 */
export function ShareMomentNotice() {
  const { shareNotice } = useWatch()
  const urlInputRef = useRef<HTMLInputElement>(null)
  const fallbackUrl = shareNotice?.fallbackUrl ?? null

  // 누를 때마다 새 안내가 오므로, 같은 주소여도 다시 골라 둔다
  useEffect(() => {
    if (shareNotice === null || shareNotice.fallbackUrl === null) return
    urlInputRef.current?.focus()
    urlInputRef.current?.select()
  }, [shareNotice])

  return (
    <>
      {fallbackUrl !== null && (
        <label className="col-span-full grid gap-1 font-extrabold text-[13px] text-on-stage-mute">
          시점 공유 링크
          <input
            ref={urlInputRef}
            readOnly
            value={fallbackUrl}
            className="w-full border border-[#5c5e63] bg-stage-2 px-2.5 py-2 font-code text-[13px] text-on-stage"
          />
        </label>
      )}
      <p
        role="status"
        aria-live="polite"
        className="col-span-full m-0 font-extrabold text-[13px] text-on-stage-mute empty:sr-only"
      >
        {shareNotice?.message}
      </p>
    </>
  )
}
