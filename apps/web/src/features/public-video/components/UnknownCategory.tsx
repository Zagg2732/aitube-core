import { CategoryHead } from './CategoryHead'
import { CategoryStrip } from './CategoryStrip'
import { EmptyCategory } from './EmptyCategory'

/** 탭에 없는 분류 주소(?c=XYZ·ETC 등)의 화면. 라우트가 API를 부르기 전에 이 화면으로 돌린다 */
export function UnknownCategory() {
  return (
    <>
      <CategoryStrip current={null} />
      <CategoryHead
        label="분류 없음"
        title="없는 분류"
        description="이런 분류는 없습니다. 주소를 확인하거나 위 띠에서 분류를 고르세요."
      />
      <EmptyCategory
        heading="찾는 분류가 없습니다"
        guide="분류 이름이 바뀌었을 수 있습니다. 다른 분류를 둘러보세요."
        current={null}
      />
    </>
  )
}
