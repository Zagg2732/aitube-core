import { redirect } from 'next/navigation'
import { fetchVideoCategories } from '@/features/catalog/api/admin-video-category'
import { VideoCategoryList } from '@/features/catalog/components/VideoCategoryList'
import { parseCategoryListQuery } from '@/features/catalog/model/video-category'
import { toVideoResultHref } from '@/features/pipeline/model/video-result-query'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'
import { saveVideoCategoryAction } from './actions'

export default async function CategoriesPage({ searchParams }: PageProps<'/admin/categories'>) {
  const query = parseCategoryListQuery(await searchParams)
  const token = await requireAdminToken()
  const result = await fetchVideoCategories(token, query)
  if (!result.ok && result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">영상 분류</h1>
      <VideoCategoryList
        result={result}
        category={query.category}
        toVideoHref={toVideoResultHref}
        saveAction={saveVideoCategoryAction}
      />
    </div>
  )
}
