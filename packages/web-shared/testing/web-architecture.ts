// 두 웹 앱(apps/web·apps/admin) 공용 구조 검사: docs/standards/web-structure.md의 B-6·W2·W6 자동 강제.
// 시험 전용 모듈이라 앱 src에서 import하지 않는다. 각 앱의 test/unit/architecture.test.ts가 자기 src로 부르고,
// 합성 위반 사례는 packages/web-shared/test/web-architecture.test.ts가 한 번만 검증한다.
// 의존성 추가 없이 node:fs로 src를 읽고 import 지정자를 정적으로 분석한다.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

export interface SourceFile {
  /** src 기준 POSIX 상대 경로 (예: features/health/api/api-health.ts) */
  path: string
  source: string
}

interface WebSharedManifest {
  /** 하위 경로('./x') → 패키지 기준 소스 경로('./src/x.ts') */
  exports: Record<string, string>
}

export interface SourceTree {
  files: SourceFile[]
  allFiles: string[]
  dirs: string[]
}

/** 한 앱의 검사 입력: 앱 src 트리와, W6 그래프·env 검사에 함께 넣는 공용 패키지 소스 */
export interface WebAppSources {
  tree: SourceTree
  webSharedFiles: SourceFile[]
}

/** 공용 웹 패키지(@aitube/web-shared) 루트. 이 파일은 packages/web-shared/testing/에 있다 */
const WEB_SHARED_DIR = path.resolve(import.meta.dirname, '..')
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
/** features/<domain>/<이름>의 경로 조각 수: 이보다 짧으면 features 바로 아래 파일, 같으면 feature 루트 파일 */
const FEATURE_ROOT_PATH_DEPTH = 3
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

/** '@aitube/web-shared/<하위 경로>' → 패키지 소스 경로(package.json exports 그대로) */
const webSharedExports = loadWebSharedExports()

/** 앱 src 트리와 공용 패키지 소스(경로는 packages/web-shared/src/…)를 읽는다 */
export function loadWebAppSources(srcDir: string): WebAppSources {
  const webSharedFiles = loadSourceTree(path.join(WEB_SHARED_DIR, 'src')).files.map((file) =>
    createSourceFile(`${WEB_SHARED_SRC_PREFIX}${file.path}`, file.source),
  )
  return { tree: loadSourceTree(srcDir), webSharedFiles }
}

export function extractSpecifiers(source: string): string[] {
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
export function checkFeatureIsolation(files: readonly SourceFile[]): string[] {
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
export function checkNoAppPrivateComponents(dirs: readonly string[]): string[] {
  return dirs
    .filter((dir) => dir.startsWith('app/') && dir.split('/').includes('_components'))
    .map((dir) => `${dir}: app/ 아래 _components 금지`)
}

/** features/<domain>/ 바로 아래는 api/·components/·hooks/ 폴더와 types.ts 파일만 허용한다. */
export function checkFeatureLayout(allFiles: readonly string[]): string[] {
  const violations = allFiles.map(findLayoutViolation).filter((violation) => violation !== null)
  return [...new Set(violations)]
}

function findLayoutViolation(filePath: string): string | null {
  const parts = filePath.split('/')
  if (parts[0] !== 'features') return null
  if (parts.length < FEATURE_ROOT_PATH_DEPTH)
    return `${filePath}: features 바로 아래에 파일을 둘 수 없음`
  if (parts.length === FEATURE_ROOT_PATH_DEPTH) {
    if (FEATURE_FILES.includes(parts[2])) return null
    return `${filePath}: feature 루트에는 ${FEATURE_FILES.join('·')}만 허용`
  }
  if (FEATURE_DIRS.includes(parts[2])) return null
  return `features/${parts[1]}/${parts[2]}: 허용 하위 폴더(${FEATURE_DIRS.join('·')}) 밖`
}

/** W6: 'use client' 파일에서 런타임 import를 따라가 서버 전용 모듈·next/headers 도달을 찾는다. */
export function checkClientGraph(files: readonly SourceFile[]): string[] {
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
export function checkEnvAccess(files: readonly SourceFile[]): string[] {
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
export function checkModelPurity(
  allFiles: readonly string[],
  files: readonly SourceFile[],
): string[] {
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
export function findEmptyDirs(dirs: readonly string[], allFiles: readonly string[]): string[] {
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

export function createSourceFile(filePath: string, source: string): SourceFile {
  return { path: filePath, source }
}
