import type { CountDisplay } from '../model/video-display'

interface CountValueProps {
  count: CountDisplay
}

/** 숫자는 그대로, 단위("만회"·"개")는 작게. 빈 값("—")에는 단위가 없다 */
export function CountValue({ count }: CountValueProps) {
  return (
    <>
      {count.value}
      {count.unit && <small>{count.unit}</small>}
    </>
  )
}
