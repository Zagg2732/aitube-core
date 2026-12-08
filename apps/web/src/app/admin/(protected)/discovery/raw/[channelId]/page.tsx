import { cookies } from 'next/headers'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ADMIN_LOGIN_PATH, ADMIN_SESSION_COOKIE } from '@/features/admin-auth/api/admin-auth'
import { fetchRawLogDetail, fetchRawLogList } from '@/features/discovery/api/raw-log'
import { RawLogView } from '@/features/discovery/components/RawLogView'

export const dynamic = 'force-dynamic'

export default async function RawLogPage({
  params,
  searchParams,
}: PageProps<'/admin/discovery/raw/[channelId]'>) {
  const [{ channelId }, { id }, cookieStore] = await Promise.all([params, searchParams, cookies()])
  const token = cookieStore.get(ADMIN_SESSION_COOKIE)?.value
  const [list, detail] = await Promise.all([
    fetchRawLogList(channelId, { token }),
    id === undefined ? null : fetchRawLogDetail(id, { token }),
  ])
  // 세션이 없거나 만료·폐기되면 API가 401: 데이터 없이 로그인으로 보낸다
  if ((!list.ok && list.unauthorized) || (detail && !detail.ok && detail.unauthorized)) {
    redirect(ADMIN_LOGIN_PATH)
  }

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link href="/admin/discovery" prefetch={false} className="self-start text-sm underline">
        채널 발굴 프리뷰로 돌아가기
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">원본 응답</h1>
      <RawLogView list={list} detail={detail} />
    </div>
  )
}
