// 웹 구조 표준(docs/standards/web-structure.md)의 apps/admin 실제 src 검사(B-6, W2 폴더, W6 서버·클라이언트 경계).
// 검사 로직은 두 웹 앱이 함께 쓰는 @aitube/web-shared/testing/web-architecture 한 곳에 있고, 합성 사례 시험도 그 패키지에 있다.
import path from 'node:path'
import {
  checkClientGraph,
  checkEnvAccess,
  checkFeatureIsolation,
  checkFeatureLayout,
  checkModelPurity,
  checkNoAppPrivateComponents,
  findEmptyDirs,
  loadWebAppSources,
} from '@aitube/web-shared/testing/web-architecture'
import { describe, expect, it } from 'vitest'

const { tree, webSharedFiles } = loadWebAppSources(path.resolve(import.meta.dirname, '../../src'))

describe('apps/admin 구조 규칙 — 실제 src 검사', () => {
  it('B-6 features 간 직접 import가 없고 공용 components·lib가 features에 의존하지 않는다', () => {
    expect(checkFeatureIsolation(tree.files)).toEqual([])
  })

  it('app/ 아래에 _components 폴더가 없다', () => {
    expect(checkNoAppPrivateComponents(tree.dirs)).toEqual([])
  })

  it('features/<domain>/ 아래는 api·components·hooks·model 폴더와 types.ts만 있다', () => {
    expect(checkFeatureLayout(tree.allFiles)).toEqual([])
  })

  it('W6 클라이언트 진입점의 런타임 import 그래프가 서버 전용 API 모듈·전송 클라이언트·next/headers에 닿지 않는다', () => {
    expect(checkClientGraph([...tree.files, ...webSharedFiles])).toEqual([])
  })

  it('W6 process.env는 lib/·features/*/api/에서만 읽고 instrumentation.ts는 NEXT_RUNTIME만, 공용 패키지는 api-client.ts의 API_BASE_URL만 읽는다', () => {
    expect(checkEnvAccess([...tree.files, ...webSharedFiles])).toEqual([])
  })

  it('W2 model/은 React·Next·fetch·env가 없는 순수 .ts다', () => {
    expect(checkModelPurity(tree.allFiles, tree.files)).toEqual([])
  })

  it('빈 폴더가 없다', () => {
    expect(findEmptyDirs(tree.dirs, tree.allFiles)).toEqual([])
  })
})
