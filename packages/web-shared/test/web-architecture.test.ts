// 두 웹 앱 공용 구조 검사(testing/web-architecture.ts)의 합성 위반 사례 시험. 실제 트리 검사는 각 앱의 architecture.test.ts가 한다.
import { describe, expect, it } from 'vitest'
import {
  checkClientGraph,
  checkEnvAccess,
  checkFeatureIsolation,
  checkFeatureLayout,
  checkModelPurity,
  checkNoAppPrivateComponents,
  createSourceFile,
  extractSpecifiers,
  findEmptyDirs,
} from '../testing/web-architecture'

describe('웹 앱 구조 검사(web-architecture) — 합성 위반 사례 자체 검증', () => {
  it('import 지정자를 정적·동적·re-export·type import에서 추출하고 주석 속 import는 무시한다', () => {
    const source = [
      "import { A } from '@/features/a/api/a'",
      "import type { B } from '../b'",
      "export { C } from './c'",
      "const D = await import('@/lib/d')",
      "// import { X } from '@/features/x'",
      "const url = 'https://example.invalid' /* import('./y') */",
    ].join('\n')
    expect(extractSpecifiers(source)).toEqual(['@/features/a/api/a', '../b', './c', '@/lib/d'])
  })

  it('B-6 같은 feature 내부·공용 import는 허용하고 다른 feature 직접 import는 별칭·상대 경로 모두 잡아낸다', () => {
    const files = [
      createSourceFile(
        'features/discovery/components/ChannelTable.tsx',
        [
          "import { fetchPreview } from '../api/discovery-preview'",
          "import { Badge } from '@/components/Badge'",
          "import { format } from '@/lib/format'",
          "import { ApiHealthCard } from '@/features/health/components/ApiHealthCard'",
          "import { fetchApiHealth } from '../../health/api/api-health'",
        ].join('\n'),
      ),
      createSourceFile(
        'lib/format.ts',
        "import { fetchApiHealth } from '@/features/health/api/api-health'",
      ),
      createSourceFile(
        'app/page.tsx',
        "import { ApiHealthCard } from '@/features/health/components/ApiHealthCard'",
      ),
    ]
    expect(checkFeatureIsolation(files)).toEqual([
      'features/discovery/components/ChannelTable.tsx → features/health/components/ApiHealthCard: feature 간 직접 import 금지',
      'features/discovery/components/ChannelTable.tsx → features/health/api/api-health: feature 간 직접 import 금지',
      'lib/format.ts → features/health/api/api-health: 공용 components·lib에서 features import 금지',
    ])
  })

  it('app/ 아래 어느 깊이의 _components 폴더든 잡아낸다', () => {
    expect(
      checkNoAppPrivateComponents([
        'app/_components',
        'app/admin/discovery/_components',
        'features/health/components',
        'app/admin',
      ]),
    ).toEqual([
      'app/_components: app/ 아래 _components 금지',
      'app/admin/discovery/_components: app/ 아래 _components 금지',
    ])
  })

  it('features/<domain>/ 하위의 허용 폴더·types.ts는 통과하고 그 밖의 폴더·파일은 잡아낸다', () => {
    expect(
      checkFeatureLayout([
        'features/discovery/api/discovery-preview.ts',
        'features/discovery/components/ChannelTable.tsx',
        'features/discovery/components/table/Row.tsx',
        'features/discovery/hooks/useDiscoveryPreview.ts',
        'features/discovery/types.ts',
        'features/discovery/utils/format.ts',
        'features/discovery/utils/parse.ts',
        'features/discovery/index.ts',
        'features/shared.ts',
        'app/page.tsx',
      ]),
    ).toEqual([
      'features/discovery/utils: 허용 하위 폴더(api·components·hooks·model) 밖',
      'features/discovery/index.ts: feature 루트에는 types.ts만 허용',
      'features/shared.ts: features 바로 아래에 파일을 둘 수 없음',
    ])
  })

  it('W6 클라이언트 그래프는 타입 전용 import를 건너뛰고 use server 모듈에서 멈추며, 그 밖의 경로로 닿은 서버 전용 모듈을 잡아낸다', () => {
    const files = [
      createSourceFile(
        'features/a/components/Form.tsx',
        [
          "'use client'",
          "import type { T } from '../api/a'",
          "import { type U } from '../api/a'",
          "import { saveAction } from '../api/a-actions'",
          "import { label } from '../model/m'",
        ].join('\n'),
      ),
      createSourceFile('features/a/model/m.ts', "import { fetchA } from '../api/a'"),
      createSourceFile('features/a/api/a.ts', "import 'server-only'"),
      createSourceFile(
        'features/a/api/a-actions.ts',
        [
          "'use server'",
          "import { cookies } from 'next/headers'",
          "import { fetchA } from './a'",
        ].join('\n'),
      ),
      createSourceFile(
        'features/a/components/Other.tsx',
        [
          "'use client'",
          "import { cookies } from 'next/headers'",
          "import type { ApiResult } from '@aitube/web-shared/api-client'",
          "import { serverLogger } from '@aitube/web-shared/server-logger'",
        ].join('\n'),
      ),
      createSourceFile('features/a/components/Server.tsx', "import { fetchA } from '../api/a'"),
      createSourceFile(
        'features/a/components/Notice.tsx',
        [
          "'use client'",
          "import { FailureAlert } from '@aitube/web-shared/components/FailureAlert'",
        ].join('\n'),
      ),
      createSourceFile(
        'packages/web-shared/src/components/FailureAlert.tsx',
        "import { createApiClient } from '../api-client'",
      ),
      createSourceFile('packages/web-shared/src/api-client.ts', "import 'server-only'"),
    ]
    expect(checkClientGraph(files)).toEqual([
      'features/a/components/Form.tsx → features/a/api/a.ts: 클라이언트 그래프에서 서버 전용 모듈 도달',
      'features/a/components/Other.tsx → next/headers: 클라이언트 그래프에서 서버 전용 모듈 도달',
      'features/a/components/Other.tsx → packages/web-shared/src/server-logger.ts: 클라이언트 그래프에서 서버 전용 모듈 도달',
      'features/a/components/Notice.tsx → packages/web-shared/src/api-client.ts: 클라이언트 그래프에서 서버 전용 모듈 도달',
    ])
  })

  it('W6 lib/·features/*/api/ 밖의 process.env 읽기를 잡고 instrumentation.ts는 NEXT_RUNTIME만, 공용 패키지는 api-client.ts의 API_BASE_URL만 허용한다', () => {
    const files = [
      createSourceFile('lib/api-client.ts', 'process.env.API_BASE_URL'),
      createSourceFile('packages/web-shared/src/api-client.ts', 'process.env.API_BASE_URL'),
      createSourceFile('packages/web-shared/src/http-status.ts', 'process.env.A'),
      createSourceFile('features/a/api/a.ts', 'process.env.A'),
      createSourceFile('instrumentation.ts', 'process.env.NEXT_RUNTIME'),
      createSourceFile('features/a/components/Link.tsx', 'process.env.A'),
      createSourceFile('app/page.tsx', '// process.env는 주석이면 무시한다'),
    ]
    expect(checkEnvAccess(files)).toEqual([
      'packages/web-shared/src/http-status.ts: process.env는 lib/·features/*/api/에서만 읽는다(instrumentation.ts는 NEXT_RUNTIME만, 공용 패키지는 api-client.ts의 API_BASE_URL만)',
      'features/a/components/Link.tsx: process.env는 lib/·features/*/api/에서만 읽는다(instrumentation.ts는 NEXT_RUNTIME만, 공용 패키지는 api-client.ts의 API_BASE_URL만)',
    ])
    const instrumentation = createSourceFile(
      'instrumentation.ts',
      "process.env.NEXT_RUNTIME === 'nodejs' && process.env.API_BASE_URL",
    )
    expect(checkEnvAccess([instrumentation])).toEqual([
      'instrumentation.ts: process.env는 lib/·features/*/api/에서만 읽는다(instrumentation.ts는 NEXT_RUNTIME만, 공용 패키지는 api-client.ts의 API_BASE_URL만)',
    ])
  })

  it('W2 model/의 .ts 아닌 파일과 React·Next·fetch·env 사용을 잡아낸다', () => {
    const files = [
      createSourceFile(
        'features/a/model/tabs.ts',
        "import type { A } from '@aitube/contracts'\nimport { b } from './b'",
      ),
      createSourceFile('features/a/model/link.ts', "import Link from 'next/link'"),
      createSourceFile('features/a/model/hook.ts', "import { useState } from 'react'"),
      createSourceFile('features/a/model/load.ts', "export const load = () => fetch('/x')"),
      createSourceFile('features/a/model/env.ts', 'export const id = process.env.A'),
      createSourceFile('features/a/model/View.tsx', 'export const View = null'),
    ]
    expect(
      checkModelPurity(
        files.map((file) => file.path),
        files,
      ),
    ).toEqual([
      'features/a/model/View.tsx: model/에는 .ts만 둔다',
      'features/a/model/link.ts → next/link: model/은 React·Next를 import하지 않는다',
      'features/a/model/hook.ts → react: model/은 React·Next를 import하지 않는다',
      'features/a/model/load.ts: model/은 fetch를 부르지 않는다',
      'features/a/model/env.ts: model/은 process.env를 읽지 않는다',
    ])
  })

  it('하위에 파일이 하나도 없는 폴더(중첩 빈 폴더 포함)를 잡아낸다', () => {
    expect(
      findEmptyDirs(
        [
          'app',
          'features',
          'features/health',
          'features/health/api',
          'lib',
          'lib/empty',
          'components',
        ],
        ['app/page.tsx', 'features/health/api/api-health.ts'],
      ),
    ).toEqual(['lib', 'lib/empty', 'components'])
  })
})
