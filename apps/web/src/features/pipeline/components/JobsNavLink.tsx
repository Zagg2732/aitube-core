'use client'

import { usePathname } from 'next/navigation'
import { SidebarLink } from '@/components/SidebarLink'
import { findJobsNavCurrent, JOBS_NAV_LABEL, JOBS_PATH } from '../model/jobs-nav'

/** 사이드바 "잡" 항목. aria-current는 브라우저의 실제 경로로 정한다(레이아웃은 클라이언트 이동 때 다시 실행되지 않음) */
export function JobsNavLink() {
  return (
    <SidebarLink
      href={JOBS_PATH}
      label={JOBS_NAV_LABEL}
      current={findJobsNavCurrent(usePathname())}
    />
  )
}
