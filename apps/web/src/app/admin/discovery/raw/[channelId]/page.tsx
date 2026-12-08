import Link from 'next/link'
import { fetchRawLogDetail, fetchRawLogList } from '@/features/discovery/api/raw-log'
import { RawLogView } from '@/features/discovery/components/RawLogView'

export const dynamic = 'force-dynamic'

export default async function RawLogPage({
  params,
  searchParams,
}: PageProps<'/admin/discovery/raw/[channelId]'>) {
  const [{ channelId }, { id }] = await Promise.all([params, searchParams])
  const [list, detail] = await Promise.all([
    fetchRawLogList(channelId),
    id === undefined ? null : fetchRawLogDetail(id),
  ])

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
