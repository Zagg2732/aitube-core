// 웹 구조 표준(docs/standards/web-structure.md)의 apps/web 자동 강제 테스트(B-6, W2 폴더, W6 서버·클라이언트 경계).
// 의존성 추가 없이 node:fs로 src를 읽고 import 지정자를 정적으로 분석한다.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

interface SourceFile {
  /** src 기준 POSIX 상대 경로 (예: features/health/api/api-health.ts) */
  path: string
  source: string
}

interface WebSharedManifest {
  /** 하위 경로('./x') → 패키지 기준 소스 경로('./src/x.ts') */
  exports: Record<string, string>
}

interface SourceTree {
  files: SourceFile[]
  allFiles: string[]
  dirs: string[]
}

const SRC_DIR = path.resolve(import.meta.dirname, '../../src')
/** 공용 웹 패키지(@aitube/web-shared): 소스를 W6 그래프·env 검사 입력에 함께 넣는다 */
const WEB_SHARED_DIR = path.resolve(import.meta.dirname, '../../../../packages/web-shared')
const WEB_SHARED_NAME = '@aitube/web-shared'
/** 패키지 소스의 검사용 경로(저장소 루트 기준). exports 대상도 같은 기준으로 바꾼다 */
const WEB_SHARED_PATH = 'packages/web-shared'
const WEB_SHARED_SRC_PREFIX = `${WEB_SHARED_PATH}/src/`
const SOURCE_FILE_PATTERN = /\.(?:ts|tsx|mts)$/
/** features/<domain>/… 경로의 도메인 이름 */
const FEATURE_PATH_PATTERN = /^features\/([^/]+)(?:\/|$)/
const SHARED_DIRS = ['components', 'lib']
const FEATURE_DIRS = ['api', 'components', 'hooks', 'model']
const FEATURE_FILES = ['types.ts']
/** 정적 import·export: 1 = type 키워드, 2 = 가져오는 이름 절, 3 = 지정자 */
const STATIC_IMPORT_PATTERN =
  /\b(?:import|export)\s+(type\s+)?(?:([\w*{}\s,$]+?)\s+from\s+)?['"]([^'"]+)['"]/g
const DYNAMIC_IMPORT_PATTERNS = [
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
]
const NAMED_CLAUSE_PATTERN = /^\{([\s\S]*)\}$/
const CLIENT_DIRECTIVE_PATTERN = /^\s*(['"])use client\1/
const SERVER_DIRECTIVE_PATTERN = /^\s*(['"])use server\1/
/** 클라이언트 그래프에서 닿으면 안 되는 서버 전용 모듈(W6) */
const SERVER_ONLY_PATH_PATTERN = /^(?:features\/[^/]+\/api\/|lib\/(?:[^/]+-)?api-client(?:\.ts)?$)/
/** 공용 웹 패키지의 서버 전용 모듈(전송 핵심·로거·오류 로그) */
const SERVER_ONLY_PACKAGE_PATTERN =
  /^packages\/web-shared\/src\/(?:api-client|server-logger|request-error-log)(?:\.ts)?$/
const NEXT_HEADERS = 'next/headers'
const ENV_ALLOWED_PATH_PATTERN = /^(?:lib\/|features\/[^/]+\/api\/)/
/** instrumentation.ts는 Next 문서 방식대로 NEXT_RUNTIME으로 런타임만 가른다(그 접근만 허용) */
const INSTRUMENTATION_PATH = 'instrumentation.ts'
const NEXT_RUNTIME_ACCESS_PATTERN = /\bprocess\.env\.NEXT_RUNTIME\b/g
/** 공용 패키지에서 env를 읽는 유일한 곳: 전송 핵심의 API_BASE_URL(그 파일의 다른 env 읽기는 위반) */
const WEB_SHARED_API_CLIENT_PATH = `${WEB_SHARED_SRC_PREFIX}api-client.ts`
const API_BASE_URL_ACCESS_PATTERN = /\bprocess\.env\.API_BASE_URL\b/g
const PROCESS_ENV_PATTERN = /\bprocess\.env\b/
const PUBLIC_ROUTE_PATTERN = /^app\/(?:page\.tsx$|\(public\)\/)/
/** 공개 라우트·공개 feature가 import하면 안 되는 관리자 모듈(W6, 관리자 세션 쿠키 헬퍼 포함) */
const ADMIN_ONLY_PATH_PATTERN =
  /^(?:features\/admin-auth\/|lib\/admin-api-client(?:\.ts)?$|lib\/admin-session(?:\.ts)?$)/
const RESOLVE_EXTENSIONS = ['', '.ts', '.tsx', '/index.ts']
const MODEL_PATH_PATTERN = /^features\/[^/]+\/model\//
/** model/이 import하면 안 되는 React·Next 런타임 */
const MODEL_FORBIDDEN_IMPORT_PATTERN = /^(?:react(?:-dom)?|next)(?:\/|$)/
const FETCH_CALL_PATTERN = /\bfetch\(/
const IMPORT_PATTERNS = [
  /\b(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
]

/** 주석(//·블록)과 문자열 리터럴('·"·`) 토큰. 닫히지 않은 것은 입력 끝까지 */
const COMMENT_OR_STRING =
  /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:\\[\s\S]|[^'\\])*'?|"(?:\\[\s\S]|[^"\\])*"?|`(?:\\[\s\S]|[^`\\])*`?/g

const tree = loadSourceTree(SRC_DIR)
const webSharedFiles = loadSourceTree(path.join(WEB_SHARED_DIR, 'src')).files.map((file) =>
  createSourceFile(`${WEB_SHARED_SRC_PREFIX}${file.path}`, file.source),
)
/** '@aitube/web-shared/<하위 경로>' → 패키지 소스 경로(package.json exports 그대로) */
const webSharedExports = loadWebSharedExports()

describe('apps/web 구조 규칙 — 실제 src 검사', () => {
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

  it('W6 공개 라우트와 공개 feature는 admin-auth·관리자 전송 클라이언트·next/headers를 import하지 않는다', () => {
    expect(checkPublicImports(tree.files)).toEqual([])
  })

  it('W2 model/은 React·Next·fetch·env가 없는 순수 .ts다', () => {
    expect(checkModelPurity(tree.allFiles, tree.files)).toEqual([])
  })

  it('빈 폴더가 없다', () => {
    expect(findEmptyDirs(tree.dirs, tree.allFiles)).toEqual([])
  })
})

describe('apps/web 구조 규칙 — 합성 위반 사례 자체 검증', () => {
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

  it('W6 공개 라우트와 그 라우트가 쓰는 feature의 관리자 모듈·next/headers import만 잡아낸다', () => {
    const files = [
      createSourceFile(
        'app/page.tsx',
        [
          "import { Card } from '@/features/health/components/Card'",
          "import { cookies } from 'next/headers'",
        ].join('\n'),
      ),
      createSourceFile(
        'features/health/components/Card.tsx',
        "import type { ApiResult } from '@/lib/admin-api-client'",
      ),
      createSourceFile(
        'features/health/api/health.ts',
        "import { readAdminToken } from '../../../lib/admin-session'",
      ),
      createSourceFile('app/admin/page.tsx', "import { cookies } from 'next/headers'"),
      createSourceFile(
        'features/discovery/api/x.ts',
        "import { requestAdminApi } from '../../../lib/admin-api-client'",
      ),
    ]
    expect(checkPublicImports(files)).toEqual([
      'app/page.tsx → next/headers: 공개 화면에서 관리자 모듈 import 금지',
      'features/health/components/Card.tsx → lib/admin-api-client: 공개 화면에서 관리자 모듈 import 금지',
      'features/health/api/health.ts → lib/admin-session: 공개 화면에서 관리자 모듈 import 금지',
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

function extractSpecifiers(source: string): string[] {
  const code = stripComments(source)
  return IMPORT_PATTERNS.flatMap((pattern) => [...code.matchAll(pattern)].map((m) => m[1]))
}

/** '@/x' 별칭과 상대 경로를 src 기준 경로로 바꾼다. 패키지 import는 null. */
function findSrcPath(from: string, specifier: string): string | null {
  if (specifier.startsWith('@/')) return path.posix.normalize(specifier.slice(2))
  if (specifier.startsWith('.')) {
    return path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier))
  }
  return null
}

function findFeatureName(filePath: string | null): string | null {
  const match = filePath?.match(FEATURE_PATH_PATTERN)
  return match ? match[1] : null
}

/** B-6: features/A → features/B 직접 import 금지, 공용(components·lib) → features import 금지. */
function checkFeatureIsolation(files: readonly SourceFile[]): string[] {
  return files.flatMap((file) =>
    extractSpecifiers(file.source)
      .map((specifier) => findIsolationViolation(file.path, specifier))
      .filter((violation) => violation !== null),
  )
}

function findIsolationViolation(filePath: string, specifier: string): string | null {
  const target = findSrcPath(filePath, specifier)
  const targetFeature = findFeatureName(target)
  if (!targetFeature) return null
  const sourceFeature = findFeatureName(filePath)
  if (sourceFeature && sourceFeature !== targetFeature) {
    return `${filePath} → ${target}: feature 간 직접 import 금지`
  }
  const isSharedFile = SHARED_DIRS.some((dir) => filePath.startsWith(`${dir}/`))
  if (isSharedFile) return `${filePath} → ${target}: 공용 components·lib에서 features import 금지`
  return null
}

/** app/ 아래 _components 폴더 금지(도메인 UI는 features/<domain>/components/). */
function checkNoAppPrivateComponents(dirs: readonly string[]): string[] {
  return dirs
    .filter((dir) => dir.startsWith('app/') && dir.split('/').includes('_components'))
    .map((dir) => `${dir}: app/ 아래 _components 금지`)
}

/** features/<domain>/ 바로 아래는 api/·components/·hooks/ 폴더와 types.ts 파일만 허용한다. */
function checkFeatureLayout(allFiles: readonly string[]): string[] {
  const violations = allFiles.map(findLayoutViolation).filter((violation) => violation !== null)
  return [...new Set(violations)]
}

function findLayoutViolation(filePath: string): string | null {
  const parts = filePath.split('/')
  if (parts[0] !== 'features') return null
  if (parts.length < 3) return `${filePath}: features 바로 아래에 파일을 둘 수 없음`
  if (parts.length === 3) {
    if (FEATURE_FILES.includes(parts[2])) return null
    return `${filePath}: feature 루트에는 ${FEATURE_FILES.join('·')}만 허용`
  }
  if (FEATURE_DIRS.includes(parts[2])) return null
  return `features/${parts[1]}/${parts[2]}: 허용 하위 폴더(${FEATURE_DIRS.join('·')}) 밖`
}

/** W6: 'use client' 파일에서 런타임 import를 따라가 서버 전용 모듈·next/headers 도달을 찾는다. */
function checkClientGraph(files: readonly SourceFile[]): string[] {
  const byPath = new Map(files.map((file) => [file.path, file]))
  return files
    .filter((file) => CLIENT_DIRECTIVE_PATTERN.test(stripComments(file.source)))
    .flatMap((entry) => findServerOnlyReach(entry, byPath))
}

/** 너비 우선 탐색. 모듈 수준 'use server' 파일은 Server Function 참조라 도달해도 허용하고 더 따라가지 않는다. */
function findServerOnlyReach(entry: SourceFile, byPath: ReadonlyMap<string, SourceFile>): string[] {
  const violations: string[] = []
  const visited = new Set<string>([entry.path])
  const queue: SourceFile[] = [entry]
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    const targets = extractRuntimeSpecifiers(file.source)
      .map((specifier) => resolveImport(file.path, specifier, byPath))
      .filter((target): target is string => target !== null && !visited.has(target))
    for (const target of targets) visited.add(target)
    const reached = targets.filter((target) => isServerOnlyTarget(target, byPath))
    violations.push(
      ...reached.map(
        (target) => `${entry.path} → ${target}: 클라이언트 그래프에서 서버 전용 모듈 도달`,
      ),
    )
    queue.push(...targets.map((target) => byPath.get(target)).filter(isTraversable))
  }
  return violations
}

function isServerOnlyTarget(target: string, byPath: ReadonlyMap<string, SourceFile>): boolean {
  if (target === NEXT_HEADERS) return true
  if (!SERVER_ONLY_PATH_PATTERN.test(target) && !SERVER_ONLY_PACKAGE_PATTERN.test(target)) {
    return false
  }
  const file = byPath.get(target)
  return file === undefined || !isServerActionModule(file)
}

function isTraversable(file: SourceFile | undefined): file is SourceFile {
  return file !== undefined && !isServerActionModule(file)
}

function isServerActionModule(file: SourceFile): boolean {
  return SERVER_DIRECTIVE_PATTERN.test(stripComments(file.source))
}

/** W6: process.env는 lib/와 features/<f>/api/에서만 읽는다. instrumentation.ts는 NEXT_RUNTIME 접근만 허용한다. */
function checkEnvAccess(files: readonly SourceFile[]): string[] {
  return files
    .filter((file) => !ENV_ALLOWED_PATH_PATTERN.test(file.path))
    .filter((file) => PROCESS_ENV_PATTERN.test(toEnvCheckedCode(file)))
    .map(
      (file) =>
        `${file.path}: process.env는 lib/·features/*/api/에서만 읽는다(instrumentation.ts는 NEXT_RUNTIME만, 공용 패키지는 api-client.ts의 API_BASE_URL만)`,
    )
}

/** 주석을 지우고, instrumentation.ts·공용 패키지 api-client.ts면 그 파일에 허용된 env 접근도 지운 코드 */
function toEnvCheckedCode(file: SourceFile): string {
  const code = stripComments(file.source)
  if (file.path === INSTRUMENTATION_PATH) return code.replace(NEXT_RUNTIME_ACCESS_PATTERN, '')
  if (file.path === WEB_SHARED_API_CLIENT_PATH) return code.replace(API_BASE_URL_ACCESS_PATTERN, '')
  return code
}

/** W6: 공개 라우트와 공개 라우트가 import하는 feature(공개 feature)의 관리자 모듈·next/headers import 금지. */
function checkPublicImports(files: readonly SourceFile[]): string[] {
  const byPath = new Map(files.map((file) => [file.path, file]))
  const routes = files.filter((file) => PUBLIC_ROUTE_PATTERN.test(file.path))
  const publicFeatures = new Set(
    routes.flatMap((route) =>
      extractSpecifiers(route.source).map((specifier) =>
        findFeatureName(findSrcPath(route.path, specifier)),
      ),
    ),
  )
  publicFeatures.delete(null)
  return files
    .filter((file) => routes.includes(file) || publicFeatures.has(findFeatureName(file.path)))
    .flatMap((file) =>
      extractSpecifiers(file.source)
        .map((specifier) => resolveImport(file.path, specifier, byPath))
        .filter((target) => target === NEXT_HEADERS || ADMIN_ONLY_PATH_PATTERN.test(target ?? ''))
        .map((target) => `${file.path} → ${target}: 공개 화면에서 관리자 모듈 import 금지`),
    )
}

/** 타입 전용 import(`import type`, 이름이 모두 `type X`)를 뺀 런타임 import 지정자. */
function extractRuntimeSpecifiers(source: string): string[] {
  const code = stripComments(source)
  const statics = [...code.matchAll(STATIC_IMPORT_PATTERN)]
    .filter((match) => !isTypeOnlyImport(match[1], match[2]))
    .map((match) => match[3])
  const dynamics = DYNAMIC_IMPORT_PATTERNS.flatMap((pattern) =>
    [...code.matchAll(pattern)].map((match) => match[1]),
  )
  return [...statics, ...dynamics]
}

function isTypeOnlyImport(typeKeyword: string | undefined, clause: string | undefined): boolean {
  if (typeKeyword) return true
  const names = clause?.trim().match(NAMED_CLAUSE_PATTERN)?.[1].split(',')
  const specifiers = (names ?? []).map((name) => name.trim()).filter((name) => name !== '')
  return specifiers.length > 0 && specifiers.every((name) => name.startsWith('type '))
}

/** src·공용 패키지 파일이면 확장자까지 붙인 경로(없으면 정규화한 경로), next/headers면 그대로, 그 밖의 패키지는 null. */
function resolveImport(
  from: string,
  specifier: string,
  byPath: ReadonlyMap<string, SourceFile>,
): string | null {
  if (specifier === NEXT_HEADERS) return NEXT_HEADERS
  const target = webSharedExports.get(specifier) ?? findSrcPath(from, specifier)
  if (target === null) return null
  const candidate = RESOLVE_EXTENSIONS.map((extension) => `${target}${extension}`).find(
    (filePath) => byPath.has(filePath),
  )
  return candidate ?? target
}

/** W2: features/<f>/model/은 React·Next·fetch·env가 없는 순수 .ts만 둔다. */
function checkModelPurity(allFiles: readonly string[], files: readonly SourceFile[]): string[] {
  const nonTs = allFiles
    .filter((filePath) => MODEL_PATH_PATTERN.test(filePath) && !filePath.endsWith('.ts'))
    .map((filePath) => `${filePath}: model/에는 .ts만 둔다`)
  const impure = files
    .filter((file) => MODEL_PATH_PATTERN.test(file.path))
    .flatMap((file) => findModelImpurities(file))
  return [...nonTs, ...impure]
}

function findModelImpurities(file: SourceFile): string[] {
  const code = stripComments(file.source)
  const imports = extractSpecifiers(file.source)
    .filter((specifier) => MODEL_FORBIDDEN_IMPORT_PATTERN.test(specifier))
    .map((specifier) => `${file.path} → ${specifier}: model/은 React·Next를 import하지 않는다`)
  const fetchCall = FETCH_CALL_PATTERN.test(code)
    ? [`${file.path}: model/은 fetch를 부르지 않는다`]
    : []
  const env = PROCESS_ENV_PATTERN.test(code)
    ? [`${file.path}: model/은 process.env를 읽지 않는다`]
    : []
  return [...imports, ...fetchCall, ...env]
}

/** 하위 어디에도 파일이 없는 폴더를 찾는다. */
function findEmptyDirs(dirs: readonly string[], allFiles: readonly string[]): string[] {
  return dirs.filter((dir) => !allFiles.some((filePath) => filePath.startsWith(`${dir}/`)))
}

function loadSourceTree(root: string): SourceTree {
  const files: SourceFile[] = []
  const allFiles: string[] = []
  const dirs: string[] = []
  function walk(dir: string): void {
    for (const entry of readdirSync(dir).sort()) {
      const absolute = path.join(dir, entry)
      const relative = path.relative(root, absolute).split(path.sep).join('/')
      if (statSync(absolute).isDirectory()) {
        dirs.push(relative)
        walk(absolute)
        continue
      }
      allFiles.push(relative)
      if (SOURCE_FILE_PATTERN.test(entry)) {
        files.push({ path: relative, source: readFileSync(absolute, 'utf8') })
      }
    }
  }
  walk(root)
  return { files, allFiles, dirs }
}

/** 문자열 리터럴은 보존하고 주석만 지운다(URL의 // 오인 방지). */
function stripComments(source: string): string {
  return source.replace(COMMENT_OR_STRING, (token) =>
    token.startsWith('//') || token.startsWith('/*') ? '' : token,
  )
}

/** 공용 웹 패키지 package.json의 exports를 '@aitube/web-shared/<하위 경로>' → 소스 경로 표로 읽는다 */
function loadWebSharedExports(): ReadonlyMap<string, string> {
  const manifestPath = path.join(WEB_SHARED_DIR, 'package.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as WebSharedManifest
  return new Map(
    Object.entries(manifest.exports).map(([subpath, target]) => [
      `${WEB_SHARED_NAME}${subpath.slice(1)}`,
      path.posix.join(WEB_SHARED_PATH, target),
    ]),
  )
}

function createSourceFile(filePath: string, source: string): SourceFile {
  return { path: filePath, source }
}
