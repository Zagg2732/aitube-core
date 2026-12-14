import Link from 'next/link'
import { JOBS_PATH } from '@/features/pipeline/model/jobs-nav'

/** 상세 page의 notFound(): 영상 ID 형식 오류, 또는 API 404(전사 잡 없음·요청한 세대 없음) */
export default function VideoResultNotFound() {
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">영상 결과를 찾을 수 없습니다</h1>
      <p className="text-sm text-zinc-500">
        이 영상의 전사 잡이 없거나, 요청한 전사·요약 세대가 없습니다.
      </p>
      <Link href={JOBS_PATH} prefetch={false} className="self-start text-sm underline">
        영상 처리 목록으로 돌아가기
      </Link>
    </div>
  )
}
