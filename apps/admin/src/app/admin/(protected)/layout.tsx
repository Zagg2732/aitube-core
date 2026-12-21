import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { readAdminSessionState } from '@/features/admin-auth/api/session'
import { logoutAction } from '@/features/admin-auth/api/session-actions'
import { CategoriesNavLink } from '@/features/catalog/components/CategoriesNavLink'
import { ApprovedChannelsNavLink } from '@/features/discovery/components/ApprovedChannelsNavLink'
import { ChannelJudgmentNavLink } from '@/features/discovery/components/ChannelJudgmentNavLink'
import { JobsNavLink } from '@/features/pipeline/components/JobsNavLink'
import { QuotaConsoleLink } from '@/features/quota/components/QuotaConsoleLink'
import { ADMIN_LOGIN_PATH, readAdminToken } from '@/lib/admin-session'

// '승인 검토'는 채널 판정의 2차 판정(/admin/review)으로 대체됐다
const UPCOMING_NAV_LABELS = ['알림', '통계']

/**
 * 로그인이 필요한 관리자 화면. 세션이 없거나 무효면 로그인으로 보낸다.
 * 레이아웃은 클라이언트 이동 때 다시 실행되지 않으므로, 각 페이지도 데이터 요청의 401로 다시 확인한다(실제 보호는 Nest API).
 */
export default async function ProtectedAdminLayout({ children }: LayoutProps<'/admin'>) {
  const session = await readAdminSessionState(await readAdminToken())
  if (session === 'invalid') redirect(ADMIN_LOGIN_PATH)

  return (
    <>
      <aside className="w-48 shrink-0 border-r border-zinc-200 p-4 dark:border-zinc-800">
        <p className="mb-4 font-semibold">aitube 어드민</p>
        <nav aria-label="관리자 메뉴" className="flex flex-col gap-1 text-sm">
          <ChannelJudgmentNavLink />
          <ApprovedChannelsNavLink />
          <JobsNavLink />
          <CategoriesNavLink />
          {UPCOMING_NAV_LABELS.map((label) => (
            <span key={label} className="flex justify-between px-3 py-2 text-zinc-400">
              {label}
              <span className="text-xs">예정</span>
            </span>
          ))}
          {/* 요청 시점 env를 읽는 링크만 Suspense로 감싸 레이아웃 나머지는 그대로 둔다 */}
          <Suspense fallback={<span className="px-3 py-2 text-xs text-zinc-400">API 할당량</span>}>
            <QuotaConsoleLink />
          </Suspense>
        </nav>
        <form action={logoutAction} className="mt-6">
          <button type="submit" className="px-3 py-2 text-sm text-zinc-500 underline">
            로그아웃
          </button>
        </form>
      </aside>
      <main className="flex-1 p-8">
        {session === 'unavailable' ? (
          <p role="alert" className="text-sm text-red-600">
            로그인 상태를 확인할 수 없습니다. API 연결을 확인하세요.
          </p>
        ) : (
          children
        )}
      </main>
    </>
  )
}
