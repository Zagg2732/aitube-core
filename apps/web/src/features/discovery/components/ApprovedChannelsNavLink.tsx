'use client'

import { usePathname } from 'next/navigation'
import { SidebarLink } from '@/components/SidebarLink'
import {
  APPROVED_CHANNELS_NAV_LABEL,
  APPROVED_CHANNELS_PATH,
  findApprovedChannelsNavCurrent,
} from '../model/approved-channels-nav'

/** 사이드바 "승인 채널" 항목. aria-current는 브라우저의 실제 경로로 정한다(레이아웃은 클라이언트 이동 때 다시 실행되지 않음) */
export function ApprovedChannelsNavLink() {
  return (
    <SidebarLink
      href={APPROVED_CHANNELS_PATH}
      label={APPROVED_CHANNELS_NAV_LABEL}
      current={findApprovedChannelsNavCurrent(usePathname())}
    />
  )
}
