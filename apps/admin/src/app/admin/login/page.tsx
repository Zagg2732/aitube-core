import { redirect } from 'next/navigation'
import { ADMIN_HOME_PATH, readAdminSessionState } from '@/features/admin-auth/api/session'
import { AdminLoginForm } from '@/features/admin-auth/components/AdminLoginForm'
import { readAdminToken } from '@/lib/admin-session'
import { loginAction } from './actions'

/** 인증 전에도 열리는 관리자 로그인. 이미 유효한 세션이면 관리자 홈으로 보낸다 */
export default async function AdminLoginPage() {
  if ((await readAdminSessionState(await readAdminToken())) === 'valid') redirect(ADMIN_HOME_PATH)

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-8">
      <h1 className="text-2xl font-semibold tracking-tight">aitube 어드민 로그인</h1>
      <AdminLoginForm action={loginAction} />
    </main>
  )
}
