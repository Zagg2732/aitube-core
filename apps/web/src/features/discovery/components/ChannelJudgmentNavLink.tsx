'use client'

import { usePathname } from 'next/navigation'
import { SidebarLink } from '@/components/SidebarLink'
import { CHANNEL_JUDGMENT_NAV, findChannelJudgmentNavCurrent } from '../model/judgment-stage'

/**
 * 사이드바 "채널 판정" 항목. 1차·2차 판정과 그 하위 경로에서 활성으로 보이고,
 * aria-current는 실제 경로로 정한다(레이아웃은 클라이언트 이동 때 다시 실행되지 않아 경로를 브라우저에서 읽는다)
 */
export function ChannelJudgmentNavLink() {
  return (
    <SidebarLink
      href={CHANNEL_JUDGMENT_NAV.href}
      label={CHANNEL_JUDGMENT_NAV.label}
      current={findChannelJudgmentNavCurrent(usePathname())}
    />
  )
}
