import type { ApiFailure } from '@aitube/web-shared/api-client'
import { FailureAlert } from '@aitube/web-shared/components/FailureAlert'
import { CategoryStrip } from './CategoryStrip'

interface VideoDetailFailureProps {
  failure: ApiFailure['failure']
  message: string
}

/** 상세를 불러오지 못한 화면(연결 실패·404/400 밖의 오류 상태). 피드와 같은 실패 안내 */
export function VideoDetailFailure({ failure, message }: VideoDetailFailureProps) {
  return (
    <>
      <CategoryStrip current={null} />
      <div className="mx-auto max-w-page px-gutter pt-16">
        <FailureAlert failure={failure} message={message} />
      </div>
    </>
  )
}
