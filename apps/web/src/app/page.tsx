import { fetchApiHealth } from '@/features/health/api/api-health'
import { ApiHealthCard } from '@/features/health/components/ApiHealthCard'

// 매 요청마다 API 상태를 새로 조회한다.
export const dynamic = 'force-dynamic'

export default async function Home() {
  const result = await fetchApiHealth()

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">aitube</h1>
      <ApiHealthCard result={result} />
    </main>
  )
}
