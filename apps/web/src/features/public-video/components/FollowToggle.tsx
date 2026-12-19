'use client'

import { useWatch } from '../hooks/useWatch'

/** "재생 따라가기" 체크박스(기본 켬) */
export function FollowToggle() {
  const { isFollowing, setIsFollowing } = useWatch()
  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5 font-extrabold text-[13px] text-on-stage-mute">
      <input
        type="checkbox"
        checked={isFollowing}
        onChange={(event) => setIsFollowing(event.target.checked)}
        className="m-0 size-4 accent-accent"
      />
      재생 따라가기
    </label>
  )
}
