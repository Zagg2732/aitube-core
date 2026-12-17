import { redirect } from 'next/navigation'
import { fetchApprovedChannelList } from '@/features/discovery/api/approved-channels'
import { reviewChannelAction } from '@/features/discovery/api/review-actions'
import { ApprovedChannelList } from '@/features/discovery/components/ApprovedChannelList'
import { BatchCollectionForm } from '@/features/discovery/components/BatchCollectionForm'
import { ManualChannelForm } from '@/features/discovery/components/ManualChannelForm'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'
import { addManualChannelAction, collectApprovedChannelsAction } from './actions'

/** 승인 채널 관리: 현재 승인 채널의 승인 당시·현재 정보, 수집 상태·진행, 승인 취소. 폴링 없이 새로고침·변이 후 갱신 */
export default async function ApprovedChannelsPage() {
  const result = await fetchApprovedChannelList(await requireAdminToken())
  // 세션이 만료·폐기되면 API가 401: 데이터 없이 로그인으로 보낸다
  if (!result.ok && result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)

  return (
    <div className="flex max-w-4xl flex-col gap-6 2xl:max-w-none">
      <h1 className="text-2xl font-semibold tracking-tight">승인 채널</h1>
      <ManualChannelForm action={addManualChannelAction} />
      <BatchCollectionForm kind="approved" action={collectApprovedChannelsAction} />
      <ApprovedChannelList result={result} reviewAction={reviewChannelAction} />
    </div>
  )
}
