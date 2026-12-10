// 프로젝트 구조 규칙(docs/agents/project-structure.md v1.0)의 apps/web 자동 강제 테스트.
// 의존성 추가 없이 node:fs로 src를 읽고 import 지정자를 정적으로 분석한다.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

interface SourceFile {
  /** src 기준 POSIX 상대 경로 (예: features/health/api/api-health.ts) */
  path: string
  source: string
}

interface SourceTree {
  files: SourceFile[]
  allFiles: string[]
  dirs: string[]
}

const SRC_DIR = path.resolve(import.meta.dirname, '../../src')
const SOURCE_FILE_PATTERN = /\.(?:ts|tsx|mts)$/
/** features/<domain>/… 경로의 도메인 이름 */
const FEATURE_PATH_PATTERN = /^features\/([^/]+)(?:\/|$)/
const SHARED_DIRS = ['components', 'lib']
const FEATURE_DIRS = ['api', 'components', 'hooks']
const FEATURE_FILES = ['types.ts']
const IMPORT_PATTERNS = [
  /\b(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
]

/** 주석(//·블록)과 문자열 리터럴('·"·`) 토큰. 닫히지 않은 것은 입력 끝까지 */
const COMMENT_OR_STRING =
  /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:\\[\s\S]|[^'\\])*'?|"(?:\\[\s\S]|[^"\\])*"?|`(?:\\[\s\S]|[^`\\])*`?/g

const tree = loadSourceTree(SRC_DIR)

describe('apps/web 구조 규칙 — 실제 src 검사', () => {
  it('B-6 features 간 직접 import가 없고 공용 components·lib가 features에 의존하지 않는다', () => {
    expect(checkFeatureIsolation(tree.files)).toEqual([])
  })

  it('app/ 아래에 _components 폴더가 없다', () => {
    expect(checkNoAppPrivateComponents(tree.dirs)).toEqual([])
  })

  it('features/<domain>/ 아래는 api·components·hooks 폴더와 types.ts만 있다', () => {
    expect(checkFeatureLayout(tree.allFiles)).toEqual([])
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
      'features/discovery/utils: 허용 하위 폴더(api·components·hooks) 밖',
      'features/discovery/index.ts: feature 루트에는 types.ts만 허용',
      'features/shared.ts: features 바로 아래에 파일을 둘 수 없음',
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

function createSourceFile(filePath: string, source: string): SourceFile {
  return { path: filePath, source }
}
