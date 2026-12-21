import Link from 'next/link'
import { redirect } from 'next/navigation'
import { fetchRawLogDetail, fetchRawLogList } from '@/features/discovery/api/raw-log'
import { RawLogView } from '@/features/discovery/components/RawLogView'
import { INVALID_RAW_LOG_ID_MESSAGE, parseRawLogId } from '@/features/discovery/model/raw-log-id'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'

export default async function RawLogPage({
  params,
  searchParams,
}: PageProps<'/admin/discovery/raw/[channelId]'>) {
  const [{ channelId }, { id }, token] = await Promise.all([
    params,
    searchParams,
    requireAdminToken(),
  ])
  // ?id=는 입력 경계: 형식이 맞는 값만 경로 세그먼트로 보낸다(undefined = 상세 없음, null = 형식 오류)
  const detailId = id === undefined ? undefined : parseRawLogId(id)
  const [list, detail] = await Promise.all([
    fetchRawLogList(token, channelId),
    detailId ? fetchRawLogDetail(token, detailId) : null,
  ])
  // 세션이 만료·폐기되면 API가 401: 데이터 없이 로그인으로 보낸다
  if (
    (!list.ok && list.failure === 'unauthorized') ||
    (detail && !detail.ok && detail.failure === 'unauthorized')
  ) {
    redirect(ADMIN_LOGIN_PATH)
  }

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link href="/admin/discovery" prefetch={false} className="self-start text-sm underline">
        채널 발굴 프리뷰로 돌아가기
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">원본 응답</h1>
      <RawLogView
        list={list}
        detail={detailId === null ? { ok: false, message: INVALID_RAW_LOG_ID_MESSAGE } : detail}
      />
    </div>
  )
}
