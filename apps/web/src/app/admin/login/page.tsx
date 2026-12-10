import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import {
  ADMIN_HOME_PATH,
  ADMIN_SESSION_COOKIE,
  fetchAdminSessionState,
} from '@/features/admin-auth/api/admin-auth'
import { AdminLoginForm } from '@/features/admin-auth/components/AdminLoginForm'
import { loginAction } from './actions'

/** 인증 전에도 열리는 관리자 로그인. 이미 유효한 세션이면 관리자 홈으로 보낸다 */
export default async function AdminLoginPage() {
  const token = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value
  if ((await fetchAdminSessionState(token)) === 'valid') redirect(ADMIN_HOME_PATH)

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-8">
      <h1 className="text-2xl font-semibold tracking-tight">aitube 어드민 로그인</h1>
      <AdminLoginForm action={loginAction} />
    </main>
  )
}
