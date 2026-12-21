'use client'

import { usePathname } from 'next/navigation'
import { SidebarLink } from '@/components/SidebarLink'
import { CATEGORIES_PATH } from '../model/video-category'

export function CategoriesNavLink() {
  const pathname = usePathname()
  return (
    <SidebarLink
      href={CATEGORIES_PATH}
      label="분류"
      current={pathname === CATEGORIES_PATH ? 'page' : undefined}
    />
  )
}
