import type { Decision } from '@aitube/contracts'
import { fetchDiscoveryPreview } from '@/features/discovery/api/discovery-preview'
import { DiscoveryPreview } from '@/features/discovery/components/DiscoveryPreview'

// 빌드 때 API를 부르지 않고 매 요청마다 새로 조회한다.
export const dynamic = 'force-dynamic'

export default async function DiscoveryPage({ searchParams }: PageProps<'/admin/discovery'>) {
  const { tab } = await searchParams
  const current: Decision = tab === 'review' || tab === 'reject' ? tab : 'pass'
  const result = await fetchDiscoveryPreview()

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">채널 발굴 프리뷰</h1>
      <DiscoveryPreview result={result} tab={current} />
    </div>
  )
}
