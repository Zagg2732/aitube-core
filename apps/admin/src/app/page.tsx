import { redirect } from 'next/navigation'
import { ADMIN_HOME_PATH } from '@/features/admin-auth/api/session'

/** 관리자 앱의 루트는 관리자 첫 화면으로 보낸다. 세션이 없으면 보호 레이아웃이 로그인으로 보낸다 */
export default function AdminRootPage() {
  redirect(ADMIN_HOME_PATH)
}
