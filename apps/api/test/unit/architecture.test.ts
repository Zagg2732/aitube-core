// 백엔드 구조 표준(docs/standards/backend-structure.md)의 apps/api 자동 강제 테스트.
// 의존성 추가 없이 node:fs로 src를 읽고 import 지정자를 정적으로 분석한다.
// 각 규칙은 순수 함수로 만들어 실제 src 검사와 합성 위반 사례 자체 검증을 함께 수행한다.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC_DIR = path.resolve(import.meta.dirname, '../../src')

// src 루트: HTTP 부트스트랩(main.ts)·CLI 진입점(cli.ts)·조립 전용 AppModule. GET /는 modules/status가 맡는다.
const ROOT_FILES = ['app.module.ts', 'cli.ts', 'main.ts']
const ROOT_DIRS = ['common', 'modules']
// 07d: infra/는 역할별(repository·schema·client)로 해체, 단수형 이름
// 08: 기능 전용 Guard·Pipe는 그 기능의 guard/·pipe/에 둔다(범용만 common/http)
const MODULE_SUBDIRS = ['dto', 'domain', 'repository', 'schema', 'client', 'guard', 'pipe']
/** 역할 접미사가 고정된 하위 폴더: 이 폴더에는 이 접미사 파일만, 이 접미사 파일은 modules 안에서 이 폴더에만 */
const SUFFIX_SUBDIRS: Readonly<Record<string, string>> = {
  dto: '.dto.ts',
  guard: '.guard.ts',
  pipe: '.pipe.ts',
}
/** domain/이 import하면 안 되는 I/O 역할 폴더(B-4) */
const IO_SUBDIRS = ['repository', 'schema', 'client']
const COMMON_SUBDIRS = ['config', 'database', 'http', 'mongo', 'util']
/** 기능 루트 파일 역할: module은 필수, controller·service는 필요할 때만 */
const MODULE_ROOT_ROLES = ['module', 'controller', 'service']
/** process.env를 읽을 수 있는 유일한 위치 */
const CONFIG_DIR = 'common/config/'
const MAX_DEPTH = 3 // modules/<domain>/<role>/x.ts
const FORBIDDEN_PAIRS: ReadonlyArray<readonly [string, string]> = [['discovery', 'catalog']]
const KNOWN_DOMAINS = ['discovery', 'catalog']
const KEBAB_FILE = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*\.ts$/
// domain/이 import할 수 있는 패키지 화이트리스트(그 외 pg·ioredis·bullmq·axios·undici·node:*·@nestjs/* 등 전부 차단)
const DOMAIN_ALLOWED_PACKAGES = /^@aitube\/contracts(?:\/|$)/

interface SourceFile {
  /** src 기준 POSIX 상대 경로 (예: modules/health/health.module.ts) */
  path: string
  source: string
}

interface ImportEdge {
  from: string
  specifier: string
  /** 상대 import일 때 src 기준 대상 경로(.js → .ts), 패키지면 null */
  target: string | null
}

// ── 소스 분석 유틸 ───────────────────────────────────────

/** 문자열 리터럴은 보존하고 주석만 공백으로 지운다(URL의 // 오인 방지). */
function stripComments(source: string): string {
  let out = ''
  let index = 0
  while (index < source.length) {
    const char = source[index]
    const next = source[index + 1]
    if (char === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') index += 1
    } else if (char === '/' && next === '*') {
      index += 2
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        out += source[index] === '\n' ? '\n' : ' '
        index += 1
      }
      index += 2
    } else if (char === "'" || char === '"' || char === '`') {
      const quote = char
      out += char
      index += 1
      while (index < source.length && source[index] !== quote) {
        if (source[index] === '\\') {
          out += source[index]
          index += 1
        }
        out += source[index] ?? ''
        index += 1
      }
      out += source[index] ?? ''
      index += 1
    } else {
      out += char
      index += 1
    }
  }
  return out
}

const IMPORT_PATTERNS = [
  /\b(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
]

/**
 * import/export/require 지정자를 뺀 문자열 리터럴(따옴표·템플릿) 내용만 추출한다.
 * 식별자(isHealthy·searchParams 등)는 대상이 아니다.
 */
function extractStringLiterals(source: string): string[] {
  let code = stripComments(source)
  for (const pattern of IMPORT_PATTERNS) code = code.replace(pattern, '')
  const literals: string[] = []
  let index = 0
  while (index < code.length) {
    const quote = code[index]
    if (quote !== "'" && quote !== '"' && quote !== '`') {
      index += 1
      continue
    }
    let literal = ''
    index += 1
    while (index < code.length && code[index] !== quote) {
      if (code[index] === '\\') index += 1
      literal += code[index] ?? ''
      index += 1
    }
    index += 1
    literals.push(literal)
  }
  return literals
}

function extractSpecifiers(source: string): string[] {
  const code = stripComments(source)
  const specifiers: string[] = []
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of code.matchAll(pattern)) specifiers.push(match[1])
  }
  return specifiers
}

function resolveRelative(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier))
  return joined.replace(/\.js$/, '.ts')
}

function collectEdges(files: readonly SourceFile[]): ImportEdge[] {
  return files.flatMap((file) =>
    extractSpecifiers(file.source).map((specifier) => ({
      from: file.path,
      specifier,
      target: resolveRelative(file.path, specifier),
    })),
  )
}

/** modules/<domain>/... 이면 도메인 이름, 아니면 null */
function moduleOf(filePath: string | null): string | null {
  const match = filePath?.match(/^modules\/([^/]+)\//)
  return match ? match[1] : null
}

// ── 규칙(순수 함수): 위반 목록을 반환한다 ──────────────────

/** B-1 예외 대상: modules/<t>/guard/<kebab>.guard.ts 또는 modules/<t>/pipe/<kebab>.pipe.ts(단수 폴더·접미사 일치, 한 단계) */
function isCrossFeatureGuardOrPipe(target: string, targetModule: string): boolean {
  return new RegExp(
    `^modules/${targetModule}/(?:guard/[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.guard|pipe/[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.pipe)\\.ts$`,
  ).test(target)
}

/** 기능 루트에 둘 수 있는 파일: <d>.{module,controller,service}.ts만 */
function isModuleRootFile(domain: string, fileName: string): boolean {
  return MODULE_ROOT_ROLES.some((role) => fileName === `${domain}.${role}.ts`)
}

function checkLayout(files: readonly SourceFile[]): string[] {
  const violations: string[] = []
  const modules = new Set<string>()
  for (const { path: filePath } of files) {
    const parts = filePath.split('/')
    const fileName = parts.at(-1) ?? ''
    if (!KEBAB_FILE.test(fileName)) violations.push(`${filePath}: kebab-case 파일명이 아님`)
    if (parts.length - 1 > MAX_DEPTH) violations.push(`${filePath}: 깊이 ${MAX_DEPTH}단계 초과`)
    if (fileName === 'index.ts') {
      violations.push(`${filePath}: 앱 내부 배럴(index.ts) 금지`)
      continue
    }

    if (parts.length === 1) {
      if (!ROOT_FILES.includes(fileName)) violations.push(`${filePath}: src 루트 허용 파일 아님`)
      continue
    }
    if (!ROOT_DIRS.includes(parts[0])) {
      violations.push(`${filePath}: src 루트 허용 폴더(${ROOT_DIRS.join('·')}) 밖`)
      continue
    }
    if (parts[0] === 'common') {
      if (parts.length !== 3 || !COMMON_SUBDIRS.includes(parts[1])) {
        violations.push(`${filePath}: common/<${COMMON_SUBDIRS.join('|')}>/x.ts 형식 아님`)
      }
      continue
    }
    // modules/<domain>/...
    const domain = parts[1]
    if (parts.length === 2) {
      violations.push(`${filePath}: modules 바로 아래에 파일을 둘 수 없음`)
      continue
    }
    modules.add(domain)
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(domain)) {
      violations.push(`modules/${domain}: kebab-case 모듈 폴더명이 아님`)
    }
    if (parts.length === 3 && !isModuleRootFile(domain, fileName)) {
      violations.push(
        `${filePath}: 기능 루트 파일은 ${domain}.{module,controller,service}.ts만 허용`,
      )
    }
    if (parts.length === 4 && !MODULE_SUBDIRS.includes(parts[2])) {
      violations.push(`${filePath}: 허용 하위 폴더(${MODULE_SUBDIRS.join('·')}) 밖`)
    }
    const suffix = parts.length === 4 ? SUFFIX_SUBDIRS[parts[2]] : undefined
    if (suffix !== undefined && !fileName.endsWith(suffix)) {
      violations.push(`${filePath}: ${parts[2]}/ 파일은 *${suffix}만 허용`)
    }
    for (const [subdir, roleSuffix] of Object.entries(SUFFIX_SUBDIRS)) {
      if (subdir === 'dto' || !fileName.endsWith(roleSuffix)) continue
      if (parts.length !== 4 || parts[2] !== subdir) {
        violations.push(`${filePath}: *${roleSuffix}는 modules/<기능>/${subdir}/에만 둠`)
      }
    }
  }

  // module 파일만 필수(controller·service는 필요할 때만)
  const paths = new Set(files.map((file) => file.path))
  for (const domain of modules) {
    const expected = `modules/${domain}/${domain}.module.ts`
    if (!paths.has(expected)) violations.push(`${expected}: 모듈 파일 누락`)
  }
  return violations
}

/** 범용 CommonModule·SharedModule 금지(공용 인프라는 역할별 모듈로 나눈다). */
function checkNoGenericModules(files: readonly SourceFile[]): string[] {
  return files
    .filter(
      (file) =>
        /(?:^|\/)(?:common|shared)\.module\.ts$/.test(file.path) ||
        /\bclass\s+(?:Common|Shared)Module\b/.test(stripComments(file.source)),
    )
    .map((file) => `${file.path}: 범용 CommonModule·SharedModule 금지`)
}

/** 설정 경계: process.env는 common/config/에서만 읽는다(구조 분해·대괄호 접근 포함). */
function checkConfigBoundary(files: readonly SourceFile[]): string[] {
  const envAccess = [
    /\bprocess\s*\.\s*env\b/,
    /\bprocess\s*\[\s*['"`]env['"`]\s*\]/,
    /\{[^}]*\benv\b[^}]*\}\s*=\s*process\b/,
  ]
  return files
    .filter((file) => !file.path.startsWith(CONFIG_DIR))
    .filter((file) => {
      const code = stripComments(file.source)
      return envAccess.some((pattern) => pattern.test(code))
    })
    .map((file) => `${file.path}: process.env는 ${CONFIG_DIR}에서만 읽음`)
}

/** dto/*.dto.ts에는 DTO 클래스·형태(class·interface·type·enum)만 둔다. 함수·값 export(파서·유틸) 금지. */
function checkDtoFiles(files: readonly SourceFile[]): string[] {
  const valueExport = [
    /\bexport\s+(?:default\s+)?(?:async\s+)?function\b/,
    /\bexport\s+(?:const|let|var)\b/,
  ]
  return files
    .filter((file) => /^modules\/[^/]+\/dto\//.test(file.path))
    .filter((file) => {
      const code = stripComments(file.source)
      return valueExport.some((pattern) => pattern.test(code))
    })
    .map((file) => `${file.path}: dto/에 함수·값 export 금지(DTO 클래스·형태만)`)
}

function checkRelativeImportExtension(files: readonly SourceFile[]): string[] {
  return collectEdges(files)
    .filter((edge) => edge.target !== null && !/\.(?:js|json)$/.test(edge.specifier))
    .map((edge) => `${edge.from} → '${edge.specifier}': 상대 import는 .js 확장자 필요`)
}

/**
 * B-1: 타 모듈은 공개 표면 <d>.module.ts·<d>.service.ts만 import한다.
 * dto·domain·repository·schema·client·guard·pipe 하위와 controller는 내부다(src 루트 app.*·cli.ts 포함).
 * 유일한 예외(경로만 검사): 다른 기능의 Controller 파일이 올바른 단수 경로의 Guard·Pipe 파일
 * (modules/<t>/guard/*.guard.ts, modules/<t>/pipe/*.pipe.ts)을 import하는 것. 그 파일에서 클래스만 가져와
 * @UseGuards·@UsePipes로 붙인다는 역할 제한은 구조 표준·검수 체크리스트(B7)가 맡는다.
 */
function checkModuleEncapsulation(files: readonly SourceFile[]): string[] {
  const violations: string[] = []
  for (const edge of collectEdges(files)) {
    const targetModule = moduleOf(edge.target)
    const fromModule = moduleOf(edge.from)
    if (!targetModule || fromModule === targetModule) continue
    const publicSurface = [
      `modules/${targetModule}/${targetModule}.module.ts`,
      `modules/${targetModule}/${targetModule}.service.ts`,
    ]
    if (publicSurface.includes(edge.target as string)) continue
    const fromController =
      fromModule !== null && edge.from === `modules/${fromModule}/${fromModule}.controller.ts`
    if (!(fromController && isCrossFeatureGuardOrPipe(edge.target as string, targetModule))) {
      violations.push(`${edge.from} → ${edge.target}: 타 모듈 내부 직접 import`)
    }
  }
  return violations
}

/** B-2: 금지 쌍(discovery ↔ catalog)은 어떤 파일도 서로 import하지 않는다. */
function checkForbiddenPairs(files: readonly SourceFile[]): string[] {
  const violations: string[] = []
  for (const edge of collectEdges(files)) {
    const fromModule = moduleOf(edge.from)
    const targetModule = moduleOf(edge.target)
    if (!fromModule || !targetModule) continue
    const forbidden = FORBIDDEN_PAIRS.some(
      ([a, b]) =>
        (fromModule === a && targetModule === b) || (fromModule === b && targetModule === a),
    )
    if (forbidden)
      violations.push(`${edge.from} → ${edge.target}: ${fromModule}↔${targetModule} 직접 의존 금지`)
  }
  return violations
}

/** B-3: forwardRef 사용 금지 + 모듈 간 순환 의존 금지. */
function checkCycles(files: readonly SourceFile[]): string[] {
  const violations = files
    .filter((file) => /\bforwardRef\b/.test(stripComments(file.source)))
    .map((file) => `${file.path}: forwardRef 사용 금지`)

  const graph = new Map<string, Set<string>>()
  for (const edge of collectEdges(files)) {
    const fromModule = moduleOf(edge.from)
    const targetModule = moduleOf(edge.target)
    if (!fromModule || !targetModule || fromModule === targetModule) continue
    if (!graph.has(fromModule)) graph.set(fromModule, new Set())
    graph.get(fromModule)?.add(targetModule)
  }

  const state = new Map<string, 'visiting' | 'done'>()
  const stack: string[] = []
  const reported = new Set<string>()
  const visit = (node: string) => {
    state.set(node, 'visiting')
    stack.push(node)
    for (const next of graph.get(node) ?? []) {
      if (state.get(next) === 'visiting') {
        const cycle = [...stack.slice(stack.indexOf(next)), next].join(' → ')
        if (!reported.has(cycle)) {
          reported.add(cycle)
          violations.push(`모듈 순환 의존: ${cycle}`)
        }
      } else if (!state.has(next)) {
        visit(next)
      }
    }
    stack.pop()
    state.set(node, 'done')
  }
  for (const node of [...graph.keys()].sort()) if (!state.has(node)) visit(node)
  return violations
}

/** domain/이 import할 수 있는 src 파일: 같은 모듈 domain/·dto/, common/util/ */
function isDomainImportAllowed(from: string, target: string): boolean {
  const domain = moduleOf(from)
  return (
    target.startsWith(`modules/${domain}/domain/`) ||
    target.startsWith(`modules/${domain}/dto/`) ||
    target.startsWith('common/util/')
  )
}

/** B-4: domain/은 프레임워크·I/O(repository·schema·client)에 의존하지 않는다. */
function checkDomainPurity(files: readonly SourceFile[]): string[] {
  const violations: string[] = []
  for (const file of files.filter((f) => /^modules\/[^/]+\/domain\//.test(f.path))) {
    for (const specifier of extractSpecifiers(file.source)) {
      const target = resolveRelative(file.path, specifier)
      if (target === null) {
        if (!DOMAIN_ALLOWED_PACKAGES.test(specifier)) {
          violations.push(
            `${file.path} → '${specifier}': domain/은 @aitube/contracts 외 패키지 import 금지`,
          )
        }
      } else if (IO_SUBDIRS.includes(target.split('/')[2] ?? '') && moduleOf(target)) {
        violations.push(
          `${file.path} → ${target}: domain/에서 ${target.split('/')[2]}/ import 금지`,
        )
      } else if (!isDomainImportAllowed(file.path, target)) {
        violations.push(
          `${file.path} → ${target}: domain/은 같은 모듈 domain·dto와 common/util만 import`,
        )
      }
    }
    const code = stripComments(file.source)
    if (/\bfetch\s*\(/.test(code)) violations.push(`${file.path}: domain/에서 fetch 호출 금지`)
    if (/\bprocess\s*\.\s*env\b/.test(code))
      violations.push(`${file.path}: domain/에서 process.env 접근 금지`)
  }
  return violations
}

/** B-5: common/은 modules/*를 import하지 않고 도메인 이름을 하드코딩하지 않는다. */
function checkCommonPurity(files: readonly SourceFile[]): string[] {
  const domains = new Set(KNOWN_DOMAINS)
  for (const file of files) {
    const domain = moduleOf(file.path)
    if (domain) domains.add(domain)
  }
  const violations: string[] = []
  for (const file of files.filter((f) => f.path.startsWith('common/'))) {
    for (const specifier of extractSpecifiers(file.source)) {
      const target = resolveRelative(file.path, specifier)
      if (target && !target.startsWith('common/')) {
        violations.push(`${file.path} → ${target}: common/ 밖 src import 금지`)
      }
    }
    const literals = extractStringLiterals(file.source)
    for (const domain of domains) {
      const word = new RegExp(`(?<![A-Za-z])${domain}(?![A-Za-z])`, 'i')
      if (literals.some((literal) => word.test(literal))) {
        violations.push(`${file.path}: 도메인 이름 '${domain}' 하드코딩 금지`)
      }
    }
  }
  return violations
}

// ── 실제 src 로딩 ────────────────────────────────────────

/** 대문자로 써야 하는 SQL 키워드·내장 함수. 구조 표준 §8 목록과 같게 유지한다 */
const SQL_KEYWORDS = [
  'SELECT',
  'FROM',
  'WHERE',
  'AND',
  'OR',
  'NOT',
  'IN',
  'IS',
  'NULL',
  'ORDER',
  'GROUP',
  'BY',
  'DESC',
  'ASC',
  'NULLS',
  'FIRST',
  'LAST',
  'LIMIT',
  'TRUE',
  'FALSE',
  'COALESCE',
  'COUNT',
  'NOW',
  'BTRIM',
]
const SQL_KEYWORD_PATTERN = new RegExp(`\\b(?:${SQL_KEYWORDS.join('|')})\\b`, 'gi')

/**
 * 대문자 규칙 예외(명시적 허용 목록). 기존 CHECK 식은 drizzle-kit 스냅샷과 같아야 해서
 * 대문자로 바꾸면 마이그레이션이 생긴다. 다음 스키마 변경 때 함께 대문자화하고 목록에서 뺀다.
 */
const SQL_KEYWORD_CASE_EXCEPTIONS = ['modules/discovery/schema/discovery.schema.ts']

/** sql.raw를 쓸 수 있는 파일: 기능 schema/*.schema.ts(코드 상수만) */
const SQL_RAW_ALLOWED = /^modules\/[a-z0-9-]+\/schema\/[^/]+\.schema\.ts$/

/** 위치 i의 `${`부터 짝이 맞는 `}` 다음 위치(보간 안의 문자열·중첩 템플릿 포함) */
function skipInterpolation(code: string, start: number): number {
  let depth = 0
  let index = start + 1
  while (index < code.length) {
    const char = code[index]
    if (char === "'" || char === '"') {
      index += 1
      while (index < code.length && code[index] !== char) index += code[index] === '\\' ? 2 : 1
    } else if (char === '`') {
      index += 1
      while (index < code.length && code[index] !== '`') {
        if (code[index] === '\\') index += 2
        else if (code[index] === '$' && code[index + 1] === '{')
          index = skipInterpolation(code, index)
        else index += 1
      }
    } else if (char === '{') {
      depth += 1
    } else if (char === '}') {
      depth -= 1
      if (depth === 0) return index + 1
    }
    index += 1
  }
  return index
}

/**
 * sql`…`(sql<T>`…` 포함) 템플릿의 SQL 부분. `${…}` 보간과 '…' 문자열 리터럴은 공백으로 바꿔 검사에서 뺀다.
 */
function extractSqlTemplates(source: string): string[] {
  const code = stripComments(source)
  const templates: string[] = []
  for (const match of code.matchAll(/\bsql(?:<[^>`]*>)?`/g)) {
    let index = (match.index ?? 0) + match[0].length
    let text = ''
    while (index < code.length && code[index] !== '`') {
      if (code[index] === '\\') {
        index += 2
      } else if (code[index] === '$' && code[index + 1] === '{') {
        index = skipInterpolation(code, index)
        text += ' '
      } else {
        text += code[index]
        index += 1
      }
    }
    templates.push(text.replace(/'(?:[^']|'')*'/g, ' '))
  }
  return templates
}

/** sql 템플릿의 SQL 키워드는 대문자(단어 경계, 리터럴·보간 제외). 허용 목록 파일은 건너뛴다 */
function checkSqlKeywordCase(
  files: readonly SourceFile[],
  exceptions: readonly string[] = SQL_KEYWORD_CASE_EXCEPTIONS,
): string[] {
  const violations: string[] = []
  for (const file of files) {
    if (exceptions.includes(file.path)) continue
    for (const sqlText of extractSqlTemplates(file.source)) {
      for (const [word] of sqlText.matchAll(SQL_KEYWORD_PATTERN)) {
        if (word !== word.toUpperCase()) {
          violations.push(`${file.path}: sql 템플릿 키워드 '${word}'는 대문자로 쓴다`)
        }
      }
    }
  }
  return violations
}

/** '…'·"…" 문자열 리터럴 내용을 지운다(문자열 속 언급 오탐 방지) */
const maskQuotedStrings = (code: string) =>
  code.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''")

/** sql.raw는 기능 schema/*.schema.ts에서만(코드 상수만) 쓴다. 그 밖의 동적 값은 sql`${값}` 바인딩으로 */
function checkSqlRawLocation(files: readonly SourceFile[]): string[] {
  return files
    .filter((file) => !SQL_RAW_ALLOWED.test(file.path))
    .filter((file) => /\bsql\.raw\s*\(/.test(maskQuotedStrings(stripComments(file.source))))
    .map((file) => `${file.path}: sql.raw는 modules/<기능>/schema/*.schema.ts에서만 쓴다`)
}

// ── DI 주입 규칙 ─────────────────────────────────────────

/** PascalCase(소문자를 포함한) 이름만 클래스 토큰으로 본다. DB·MONGO_CLIENT·ADMIN_AUTH_CONFIG 같은 대문자 상수 토큰은 제외 */
const CLASS_TOKEN_INJECT = /@Inject\s*\(\s*([A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*)\s*\)/g
/** 생성자 주입이 일어나는 Nest 클래스 데코레이터. 이 데코레이터가 없는 파일의 일반 클래스 생성자는 검사하지 않는다 */
const DI_CLASS_DECORATOR = /@(?:Injectable|Controller|Module|Catch)\s*\(/

/** 클래스는 @Inject(클래스) 없이 생성자 타입 메타데이터로 주입한다(@Inject는 비클래스 토큰 전용) */
function checkNoClassTokenInject(files: readonly SourceFile[]): string[] {
  const violations: string[] = []
  for (const file of files) {
    const code = maskQuotedStrings(stripComments(file.source))
    for (const match of code.matchAll(CLASS_TOKEN_INJECT)) {
      violations.push(
        `${file.path}: @Inject(${match[1]}) — 클래스는 @Inject 없이 생성자 타입으로 주입한다`,
      )
    }
  }
  return violations
}

/** 괄호(()·[]·{}·<>) 깊이 0의 쉼표로 나눈다. 화살표 =>의 >는 괄호로 세지 않는다 */
function splitTopLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if ('([{<'.includes(char)) depth += 1
    else if (')]}'.includes(char) || (char === '>' && text[index - 1] !== '=')) depth -= 1
    if (char === ',' && depth === 0) {
      parts.push(current)
      current = ''
    } else current += char
  }
  if (current.trim() !== '') parts.push(current)
  return parts.map((part) => part.trim()).filter((part) => part !== '')
}

/** constructor(…) 매개변수 목록(괄호 균형)을 매개변수 문자열 배열로 뽑는다 */
function extractConstructorParams(code: string): string[][] {
  const lists: string[][] = []
  for (const match of code.matchAll(/\bconstructor\s*\(/g)) {
    const start = (match.index ?? 0) + match[0].length
    let depth = 1
    let index = start
    while (index < code.length && depth > 0) {
      if (code[index] === '(') depth += 1
      else if (code[index] === ')') depth -= 1
      index += 1
    }
    lists.push(splitTopLevel(code.slice(start, index - 1)))
  }
  return lists
}

/** 타입 전용으로 가져온 지역 이름: import type {A, B as C}, import type D from, import { type E } */
function typeOnlyImportNames(code: string): Set<string> {
  const names = new Set<string>()
  const localName = (specifier: string) =>
    specifier
      .split(/\s+as\s+/)
      .at(-1)
      ?.trim() ?? ''
  for (const match of code.matchAll(/\bimport\s+type\s*\{([^}]*)\}/g)) {
    for (const specifier of match[1].split(','))
      if (specifier.trim()) names.add(localName(specifier))
  }
  for (const match of code.matchAll(/\bimport\s+type\s+([A-Za-z_$][\w$]*)\s+from\b/g)) {
    names.add(match[1])
  }
  for (const match of code.matchAll(/\bimport\s*\{([^}]*)\}\s*from\b/g)) {
    for (const specifier of match[1].split(',')) {
      const trimmed = specifier.trim()
      if (trimmed.startsWith('type ')) names.add(localName(trimmed.slice(5)))
    }
  }
  return names
}

/**
 * @Inject 없이 타입으로 주입하는 생성자 매개변수의 클래스를 import type으로 가져오면
 * design:paramtypes가 Object가 되어 Nest가 의존성을 찾지 못한다. 단순 식별자 타입만 검사한다.
 */
function checkInjectedClassImports(files: readonly SourceFile[]): string[] {
  const violations: string[] = []
  for (const file of files) {
    const code = stripComments(file.source)
    if (!DI_CLASS_DECORATOR.test(code)) continue
    const typeOnly = typeOnlyImportNames(code)
    for (const params of extractConstructorParams(code)) {
      for (const param of params) {
        if (/@Inject\s*\(/.test(param)) continue
        const typeName = param.match(/:\s*([A-Za-z_$][\w$]*)\s*(?:=[\s\S]*)?$/)?.[1]
        if (typeName && typeOnly.has(typeName)) {
          violations.push(
            `${file.path}: 생성자 주입 클래스 ${typeName}은(는) import type 금지 — 값 import로 가져온다`,
          )
        }
      }
    }
  }
  return violations
}

function loadSourceTree(root: string): { files: SourceFile[]; emptyDirs: string[] } {
  const files: SourceFile[] = []
  const emptyDirs: string[] = []
  const walk = (dir: string): number => {
    let count = 0
    for (const entry of readdirSync(dir).sort()) {
      const absolute = path.join(dir, entry)
      if (statSync(absolute).isDirectory()) {
        const nested = walk(absolute)
        if (nested === 0) emptyDirs.push(path.relative(root, absolute).split(path.sep).join('/'))
        count += nested
      } else {
        files.push({
          path: path.relative(root, absolute).split(path.sep).join('/'),
          source: readFileSync(absolute, 'utf8'),
        })
        count += 1
      }
    }
    return count
  }
  walk(root)
  return { files, emptyDirs }
}

const tree = loadSourceTree(SRC_DIR)

// ── 실제 apps/api/src 검사 ───────────────────────────────

describe('apps/api 구조 규칙 — 실제 src 검사', () => {
  // 일반 Guard·Pipe 위치의 허용·거절은 아래 합성 사례(checkLayout)가 판단한다. 실제 트리는 이번 이동만 고정한다.
  it('관리자 가드는 admin-auth 소유 단수 경로(guard/admin-auth.guard.ts)에 있고 이전 common/http 위치에는 없다', () => {
    const paths = tree.files.map((file) => file.path)
    expect(paths).toContain('modules/admin-auth/guard/admin-auth.guard.ts')
    expect(paths).not.toContain('common/http/admin-auth.guard.ts')
  })

  it('src 루트에는 main.ts·cli.ts·조립 전용 app.module.ts만 있다', () => {
    const rootFiles = tree.files.filter((file) => !file.path.includes('/')).map((file) => file.path)
    expect(rootFiles.sort()).toEqual(ROOT_FILES)
  })

  it('health 모듈이 modules/health 아래에 표준 3종으로 평면 배치되어 있다', () => {
    const healthFiles = tree.files
      .filter((file) => file.path.startsWith('modules/health/'))
      .map((file) => file.path)
    expect(healthFiles.sort()).toEqual([
      'modules/health/health.controller.ts',
      'modules/health/health.module.ts',
      'modules/health/health.service.ts',
    ])
  })

  it('모든 기능이 모듈 파일을 갖고 허용 루트 파일·하위 폴더(dto·domain·repository·schema·client·guard·pipe)·깊이·dto 접미사·배럴 금지를 지킨다', () => {
    expect(checkLayout(tree.files)).toEqual([])
  })

  it('GET /는 modules/status의 Controller→Service가 맡는다', () => {
    expect(
      tree.files.filter((f) => f.path.startsWith('modules/status/')).map((f) => f.path),
    ).toEqual([
      'modules/status/status.controller.ts',
      'modules/status/status.module.ts',
      'modules/status/status.service.ts',
    ])
  })

  it('process.env는 common/config/에서만 읽고, 범용 Common·Shared 모듈과 DTO 파일의 함수·값 export가 없다', () => {
    expect(checkConfigBoundary(tree.files)).toEqual([])
    expect(checkNoGenericModules(tree.files)).toEqual([])
    expect(checkDtoFiles(tree.files)).toEqual([])
  })

  it('빈 폴더가 없다', () => {
    expect(tree.emptyDirs).toEqual([])
  })

  it('상대 import는 ESM .js 확장자를 사용한다', () => {
    expect(checkRelativeImportExtension(tree.files)).toEqual([])
  })

  it('B-1 타 모듈 내부(dto·domain·repository·schema·client 등)를 직접 import하지 않는다', () => {
    expect(checkModuleEncapsulation(tree.files)).toEqual([])
  })

  it('B-2 discovery와 catalog는 서로 어떤 파일도 import하지 않는다', () => {
    expect(checkForbiddenPairs(tree.files)).toEqual([])
  })

  it('B-3 forwardRef와 모듈 간 순환 의존이 없다', () => {
    expect(checkCycles(tree.files)).toEqual([])
  })

  it('B-4 domain/은 프레임워크·I/O(repository·schema·client)에 의존하지 않는다', () => {
    expect(checkDomainPurity(tree.files)).toEqual([])
  })

  it('B-5 common/은 modules를 import하지 않고 도메인 이름을 하드코딩하지 않는다', () => {
    expect(checkCommonPurity(tree.files)).toEqual([])
  })

  it('sql 템플릿의 SQL 키워드는 대문자다(허용 목록: 기존 CHECK 식 스키마 파일)', () => {
    expect(checkSqlKeywordCase(tree.files)).toEqual([])
    // 허용 목록은 실제로 있는 파일만 가리킨다(파일이 사라지면 목록도 정리)
    const paths = tree.files.map((item) => item.path)
    for (const path of SQL_KEYWORD_CASE_EXCEPTIONS) expect(paths).toContain(path)
  })

  it('sql.raw는 기능 schema/*.schema.ts에서만 쓴다', () => {
    expect(checkSqlRawLocation(tree.files)).toEqual([])
  })

  it('DI: 클래스는 @Inject 없이 생성자 타입으로 주입하고(@Inject는 비클래스 토큰 전용) 주입 클래스를 import type으로 가져오지 않는다', () => {
    expect(checkNoClassTokenInject(tree.files)).toEqual([])
    expect(checkInjectedClassImports(tree.files)).toEqual([])
  })
})

// ── 규칙 자체 검증(합성 사례) ─────────────────────────────

const file = (filePath: string, source = ''): SourceFile => ({ path: filePath, source })
/** module·controller·service를 모두 둔 기능(controller·service는 선택이지만 합성 사례 편의상 모두 둔다) */
const standardModule = (domain: string, serviceSource = ''): SourceFile[] => [
  file(`modules/${domain}/${domain}.module.ts`),
  file(`modules/${domain}/${domain}.controller.ts`),
  file(`modules/${domain}/${domain}.service.ts`, serviceSource),
]
const rootFiles = ROOT_FILES.map((name) => file(name))

describe('apps/api 구조 규칙 — 합성 위반 사례 자체 검증', () => {
  it('import 지정자를 정적·동적·re-export·type import에서 추출하고 주석 속 import는 무시한다', () => {
    const source = [
      "import { A } from './a.js'",
      "import type { B } from '../b.js'",
      "import './side-effect.js'",
      "export { C } from './c.js'",
      "export * from './d.js'",
      "const e = await import('./e.js')",
      "// import { X } from './commented.js'",
      "/* import { Y } from './block.js' */",
      "const url = 'https://example.invalid/path' // import('./tail.js')",
    ].join('\n')
    expect(extractSpecifiers(source)).toEqual([
      './a.js',
      '../b.js',
      './side-effect.js',
      './c.js',
      './d.js',
      './e.js',
    ])
  })

  it('역할 하위 폴더를 갖춘 기능과 controller·service가 없는 모듈 전용 기능은 구조 규칙을 통과한다', () => {
    const files = [
      ...rootFiles,
      ...standardModule('discovery'),
      file('modules/discovery/dto/discovery-preview.dto.ts'),
      file('modules/jobs/jobs.module.ts'),
      file('common/config/api-config.ts'),
      file('modules/discovery/domain/channel-filter.ts'),
      file('modules/discovery/repository/discovery.repository.ts'),
      file('modules/discovery/repository/discovery-row.mapper.ts'),
      file('modules/discovery/schema/discovery.schema.ts'),
      file('modules/discovery/client/youtube-discovery.client.ts'),
      file('common/http/no-store-headers.middleware.ts'),
      file('common/http/request-id.guard.ts'),
      ...standardModule('admin-auth'),
      file('modules/admin-auth/guard/admin-auth.guard.ts'),
      file('modules/admin-auth/pipe/admin-auth.pipe.ts'),
    ]
    expect(checkLayout(files)).toEqual([])
  })

  it('모듈 파일 누락·허용 외 루트 파일·하위 폴더·깊이 초과·전역 기술 계층 폴더·camelCase·dto 접미사·배럴을 잡아낸다', () => {
    const files = [
      ...rootFiles,
      file('app.controller.ts'),
      file('modules/catalog/catalog.controller.ts'),
      file('modules/catalog/catalog.service.ts'),
      ...standardModule('review'),
      file('modules/review/application/use-case.ts'),
      file('modules/review/domain/rules/deep.ts'),
      file('modules/review/domain/labelRules.ts'),
      file('modules/review/infra/review.repository.ts'),
      file('modules/review/repositories/review.repository.ts'),
      file('modules/review/review-ingest.service.ts'),
      file('modules/review/review.helper.ts'),
      file('modules/review/dto/review.request.ts'),
      file('modules/review/dto/review.dto.ts'),
      file('modules/review/index.ts'),
      file('controllers/app-extra.controller.ts'),
      file('services/app-extra.service.ts'),
      file('common/misc.ts'),
    ]
    expect(checkLayout(files)).toEqual([
      'app.controller.ts: src 루트 허용 파일 아님',
      'modules/review/application/use-case.ts: 허용 하위 폴더(dto·domain·repository·schema·client·guard·pipe) 밖',
      'modules/review/domain/rules/deep.ts: 깊이 3단계 초과',
      'modules/review/domain/labelRules.ts: kebab-case 파일명이 아님',
      'modules/review/infra/review.repository.ts: 허용 하위 폴더(dto·domain·repository·schema·client·guard·pipe) 밖',
      'modules/review/repositories/review.repository.ts: 허용 하위 폴더(dto·domain·repository·schema·client·guard·pipe) 밖',
      'modules/review/review-ingest.service.ts: 기능 루트 파일은 review.{module,controller,service}.ts만 허용',
      'modules/review/review.helper.ts: 기능 루트 파일은 review.{module,controller,service}.ts만 허용',
      'modules/review/dto/review.request.ts: dto/ 파일은 *.dto.ts만 허용',
      'modules/review/index.ts: 앱 내부 배럴(index.ts) 금지',
      'controllers/app-extra.controller.ts: src 루트 허용 폴더(common·modules) 밖',
      'services/app-extra.service.ts: src 루트 허용 폴더(common·modules) 밖',
      'common/misc.ts: common/<config|database|http|mongo|util>/x.ts 형식 아님',
      'modules/catalog/catalog.module.ts: 모듈 파일 누락',
    ])
  })

  it('기능 전용 Guard·Pipe의 잘못된 경로(기능 루트·다른 역할 폴더·복수형 폴더·하위 깊이)와 접미사 누락을 잡아낸다', () => {
    const files = [
      ...rootFiles,
      ...standardModule('admin-auth'),
      file('modules/admin-auth/admin-auth.guard.ts'),
      file('modules/admin-auth/service/admin-auth.guard.ts'),
      file('modules/admin-auth/repository/session.pipe.ts'),
      file('modules/admin-auth/guards/admin-auth.guard.ts'),
      file('modules/admin-auth/pipes/admin-auth.pipe.ts'),
      file('modules/admin-auth/guard/admin-auth.ts'),
      file('modules/admin-auth/guard/session.pipe.ts'),
      file('modules/admin-auth/pipe/admin-auth.guard.ts'),
      file('modules/admin-auth/guard/nested/admin-auth.guard.ts'),
    ]
    expect(checkLayout(files)).toEqual([
      'modules/admin-auth/admin-auth.guard.ts: 기능 루트 파일은 admin-auth.{module,controller,service}.ts만 허용',
      'modules/admin-auth/admin-auth.guard.ts: *.guard.ts는 modules/<기능>/guard/에만 둠',
      'modules/admin-auth/service/admin-auth.guard.ts: 허용 하위 폴더(dto·domain·repository·schema·client·guard·pipe) 밖',
      'modules/admin-auth/service/admin-auth.guard.ts: *.guard.ts는 modules/<기능>/guard/에만 둠',
      'modules/admin-auth/repository/session.pipe.ts: *.pipe.ts는 modules/<기능>/pipe/에만 둠',
      'modules/admin-auth/guards/admin-auth.guard.ts: 허용 하위 폴더(dto·domain·repository·schema·client·guard·pipe) 밖',
      'modules/admin-auth/guards/admin-auth.guard.ts: *.guard.ts는 modules/<기능>/guard/에만 둠',
      'modules/admin-auth/pipes/admin-auth.pipe.ts: 허용 하위 폴더(dto·domain·repository·schema·client·guard·pipe) 밖',
      'modules/admin-auth/pipes/admin-auth.pipe.ts: *.pipe.ts는 modules/<기능>/pipe/에만 둠',
      'modules/admin-auth/guard/admin-auth.ts: guard/ 파일은 *.guard.ts만 허용',
      'modules/admin-auth/guard/session.pipe.ts: guard/ 파일은 *.guard.ts만 허용',
      'modules/admin-auth/guard/session.pipe.ts: *.pipe.ts는 modules/<기능>/pipe/에만 둠',
      'modules/admin-auth/pipe/admin-auth.guard.ts: pipe/ 파일은 *.pipe.ts만 허용',
      'modules/admin-auth/pipe/admin-auth.guard.ts: *.guard.ts는 modules/<기능>/guard/에만 둠',
      'modules/admin-auth/guard/nested/admin-auth.guard.ts: 깊이 3단계 초과',
      'modules/admin-auth/guard/nested/admin-auth.guard.ts: *.guard.ts는 modules/<기능>/guard/에만 둠',
    ])
  })

  it('B-1 예외는 다른 기능 Controller가 올바른 단수 경로의 Guard·Pipe 파일을 import할 때뿐이고, 그 밖의 내부 경로·잘못된 Guard·Pipe·다른 파일·루트 진입점은 잡아낸다', () => {
    const files = [
      file(
        'modules/discovery/discovery.controller.ts',
        [
          // 허용: 올바른 단수 경로의 Guard·Pipe, 공개 표면
          "import { AdminAuthGuard } from '../admin-auth/guard/admin-auth.guard.js'",
          "import { AdminAuthPipe } from '../admin-auth/pipe/admin-auth.pipe.js'",
          "import { AdminAuthModule } from '../admin-auth/admin-auth.module.js'",
          // 거절: 다른 내부 경로, 복수형 폴더, 접미사 불일치·누락, 하위 깊이
          "import type { AdminLoginDto } from '../admin-auth/dto/admin-login.dto.js'",
          "import { AdminAuthController } from '../admin-auth/admin-auth.controller.js'",
          "import { AdminAuthGuard as G2 } from '../admin-auth/guards/admin-auth.guard.js'",
          "import { SessionPipe } from '../admin-auth/guard/session.pipe.js'",
          "import { helper } from '../admin-auth/guard/helper.js'",
          "import { Deep } from '../admin-auth/guard/nested/deep.guard.js'",
        ].join('\n'),
      ),
      // 거절: Controller가 아닌 기능 파일
      file(
        'modules/discovery/discovery.service.ts',
        "import { ADMIN_SESSION_VERIFIER } from '../admin-auth/guard/admin-auth.guard.js'",
      ),
      file(
        'modules/discovery/repository/discovery.repository.ts',
        "import { AdminAuthGuard } from '../../admin-auth/guard/admin-auth.guard.js'",
      ),
      // 거절: src 루트 진입점(기존 정책 유지)
      file(
        'app.module.ts',
        "import { AdminAuthGuard } from './modules/admin-auth/guard/admin-auth.guard.js'",
      ),
      file(
        'cli.ts',
        "import { AdminAuthPipe } from './modules/admin-auth/pipe/admin-auth.pipe.js'",
      ),
      // 허용: 같은 기능 내부
      file(
        'modules/admin-auth/admin-auth.module.ts',
        "import { ADMIN_SESSION_VERIFIER } from './guard/admin-auth.guard.js'",
      ),
    ]
    const internal = (from: string, target: string) =>
      `${from} → ${target}: 타 모듈 내부 직접 import`
    const controller = 'modules/discovery/discovery.controller.ts'
    expect(checkModuleEncapsulation(files)).toEqual([
      internal(controller, 'modules/admin-auth/dto/admin-login.dto.ts'),
      internal(controller, 'modules/admin-auth/admin-auth.controller.ts'),
      internal(controller, 'modules/admin-auth/guards/admin-auth.guard.ts'),
      internal(controller, 'modules/admin-auth/guard/session.pipe.ts'),
      internal(controller, 'modules/admin-auth/guard/helper.ts'),
      internal(controller, 'modules/admin-auth/guard/nested/deep.guard.ts'),
      internal(
        'modules/discovery/discovery.service.ts',
        'modules/admin-auth/guard/admin-auth.guard.ts',
      ),
      internal(
        'modules/discovery/repository/discovery.repository.ts',
        'modules/admin-auth/guard/admin-auth.guard.ts',
      ),
      internal('app.module.ts', 'modules/admin-auth/guard/admin-auth.guard.ts'),
      internal('cli.ts', 'modules/admin-auth/pipe/admin-auth.pipe.ts'),
    ])
  })

  it('Guard·Pipe 예외도 B-2 금지 쌍과 B-3 순환은 통과시키지 않는다', () => {
    const pair = [
      file(
        'modules/catalog/catalog.controller.ts',
        "import { DiscoveryGuard } from '../discovery/guard/discovery.guard.js'",
      ),
    ]
    expect(checkModuleEncapsulation(pair)).toEqual([])
    expect(checkForbiddenPairs(pair)).toEqual([
      'modules/catalog/catalog.controller.ts → modules/discovery/guard/discovery.guard.ts: catalog↔discovery 직접 의존 금지',
    ])

    const cycle = [
      file(
        'modules/review/review.controller.ts',
        "import { AdminAuthGuard } from '../admin-auth/guard/admin-auth.guard.js'",
      ),
      file(
        'modules/admin-auth/guard/admin-auth.guard.ts',
        "import { ReviewService } from '../../review/review.service.js'",
      ),
    ]
    expect(checkModuleEncapsulation(cycle)).toEqual([])
    expect(checkCycles(cycle)).toEqual(['모듈 순환 의존: admin-auth → review → admin-auth'])
  })

  it('process.env를 common/config/ 밖에서 읽으면(점·대괄호·구조 분해) 잡아내고 주석은 무시한다', () => {
    const files = [
      file('common/config/api-config.ts', 'export const port = process.env.PORT'),
      file('main.ts', 'const host = process.env.HOST'),
      file('modules/discovery/discovery.service.ts', "const key = process['env'].YOUTUBE_API_KEY"),
      file('common/database/database.module.ts', 'const { env } = process'),
      file('modules/health/health.service.ts', '// process.env 는 주석이면 무시'),
    ]
    expect(checkConfigBoundary(files)).toEqual([
      'main.ts: process.env는 common/config/에서만 읽음',
      'modules/discovery/discovery.service.ts: process.env는 common/config/에서만 읽음',
      'common/database/database.module.ts: process.env는 common/config/에서만 읽음',
    ])
  })

  it('범용 CommonModule·SharedModule과 DTO 파일의 함수·값 export를 잡아내고 DTO 클래스·형태는 허용한다', () => {
    const files = [
      file('common/util/shared.module.ts'),
      file('modules/review/review.module.ts', 'export class CommonModule {}'),
      file(
        'modules/review/dto/create-review.dto.ts',
        [
          "import { IsString } from 'class-validator'",
          'export class CreateReviewDto { @IsString() title!: string }',
          'export interface ReviewResponse { id: string }',
          "export type ReviewStatus = 'open' | 'closed'",
        ].join('\n'),
      ),
      file('modules/review/dto/parse-review.dto.ts', 'export function parseReview(x: unknown) {}'),
      file('modules/review/dto/review-limit.dto.ts', 'export const REVIEW_LIMIT = 50'),
    ]
    expect(checkNoGenericModules(files)).toEqual([
      'common/util/shared.module.ts: 범용 CommonModule·SharedModule 금지',
      'modules/review/review.module.ts: 범용 CommonModule·SharedModule 금지',
    ])
    expect(checkDtoFiles(files)).toEqual([
      'modules/review/dto/parse-review.dto.ts: dto/에 함수·값 export 금지(DTO 클래스·형태만)',
      'modules/review/dto/review-limit.dto.ts: dto/에 함수·값 export 금지(DTO 클래스·형태만)',
    ])
  })

  it('상대 import에 .js 확장자가 없으면 잡아낸다', () => {
    const files = [file('modules/a/a.service.ts', "import { x } from './dto/x'")]
    expect(checkRelativeImportExtension(files)).toHaveLength(1)
  })

  it('B-1 타 모듈의 module·service import는 허용하고 dto·domain·repository·schema·client·controller와 역할 서비스 직접 import는 잡아낸다', () => {
    const files = [
      file(
        'modules/review/review.service.ts',
        [
          "import { CatalogModule } from '../catalog/catalog.module.js'",
          "import { CatalogService } from '../catalog/catalog.service.js'",
          "import type { ChannelDto } from '../catalog/dto/channel.contract.js'",
          "import { rule } from '../catalog/domain/rule.js'",
          "import { CatalogController } from '../catalog/catalog.controller.js'",
        ].join('\n'),
      ),
      file('app.module.ts', "import { x } from './modules/catalog/repository/repo.repository.js'"),
      file(
        'cli.ts',
        [
          "import { CatalogService } from './modules/catalog/catalog.service.js'",
          "import { CatalogIngestService } from './modules/catalog/catalog-ingest.service.js'",
          "import { table } from './modules/catalog/schema/catalog.schema.js'",
          "import { api } from './modules/catalog/client/catalog-api.client.js'",
        ].join('\n'),
      ),
      file('modules/catalog/catalog.service.ts', "import { rule } from './domain/rule.js'"),
    ]
    expect(checkModuleEncapsulation(files)).toEqual([
      'modules/review/review.service.ts → modules/catalog/dto/channel.contract.ts: 타 모듈 내부 직접 import',
      'modules/review/review.service.ts → modules/catalog/domain/rule.ts: 타 모듈 내부 직접 import',
      'modules/review/review.service.ts → modules/catalog/catalog.controller.ts: 타 모듈 내부 직접 import',
      'app.module.ts → modules/catalog/repository/repo.repository.ts: 타 모듈 내부 직접 import',
      'cli.ts → modules/catalog/catalog-ingest.service.ts: 타 모듈 내부 직접 import',
      'cli.ts → modules/catalog/schema/catalog.schema.ts: 타 모듈 내부 직접 import',
      'cli.ts → modules/catalog/client/catalog-api.client.ts: 타 모듈 내부 직접 import',
    ])
  })

  it('B-2 discovery↔catalog는 공개 표면(module·service)이라도 양방향 모두 잡아낸다', () => {
    const files = [
      file(
        'modules/discovery/discovery.service.ts',
        "import { CatalogService } from '../catalog/catalog.service.js'",
      ),
      file(
        'modules/catalog/catalog.module.ts',
        "import { DiscoveryModule } from '../discovery/discovery.module.js'",
      ),
      file(
        'modules/review/review.service.ts',
        "import { CatalogService } from '../catalog/catalog.service.js'",
      ),
    ]
    expect(checkForbiddenPairs(files)).toEqual([
      'modules/discovery/discovery.service.ts → modules/catalog/catalog.service.ts: discovery↔catalog 직접 의존 금지',
      'modules/catalog/catalog.module.ts → modules/discovery/discovery.module.ts: catalog↔discovery 직접 의존 금지',
    ])
  })

  it('B-3 forwardRef 사용과 모듈 간 순환 의존을 잡아내고 주석 속 forwardRef는 무시한다', () => {
    const files = [
      file(
        'modules/a/a.module.ts',
        "import { forwardRef } from '@nestjs/common'\nimport { B } from '../b/b.module.js'",
      ),
      file(
        'modules/b/b.module.ts',
        "// forwardRef 쓰지 말 것\nimport { C } from '../c/c.service.js'",
      ),
      file('modules/c/c.service.ts', "import { A } from '../a/a.service.js'"),
    ]
    expect(checkCycles(files)).toEqual([
      'modules/a/a.module.ts: forwardRef 사용 금지',
      '모듈 순환 의존: a → b → c → a',
    ])
  })

  it('B-4 domain/은 화이트리스트 밖 패키지(pg·ioredis·bullmq·axios·undici·node:*·@nestjs/*·rxjs)와 repository·schema·client·서비스·fetch·process.env를 잡아낸다', () => {
    const files = [
      file(
        'modules/discovery/domain/channel-filter.ts',
        [
          "import { Injectable } from '@nestjs/common'",
          "import { readFile } from 'node:fs/promises'",
          "import { get } from 'http'",
          "import { map } from 'rxjs'",
          "import { Pool } from 'pg'",
          "import Redis from 'ioredis'",
          "import { Queue } from 'bullmq'",
          "import axios from 'axios'",
          "import { request } from 'undici'",
          "import { client } from '../client/youtube-discovery.client.js'",
          "import { repo } from '../repository/discovery.repository.js'",
          "import { table } from '../schema/discovery.schema.js'",
          "import { DiscoveryService } from '../discovery.service.js'",
          'const key = process.env.YOUTUBE_API_KEY',
          'await fetch(url)',
          '// process.env 와 fetch( 는 주석이면 무시',
        ].join('\n'),
      ),
    ]
    const at = 'modules/discovery/domain/channel-filter.ts'
    const pkg = (name: string) =>
      `${at} → '${name}': domain/은 @aitube/contracts 외 패키지 import 금지`
    expect(checkDomainPurity(files)).toEqual([
      pkg('@nestjs/common'),
      pkg('node:fs/promises'),
      pkg('http'),
      pkg('rxjs'),
      pkg('pg'),
      pkg('ioredis'),
      pkg('bullmq'),
      pkg('axios'),
      pkg('undici'),
      `${at} → modules/discovery/client/youtube-discovery.client.ts: domain/에서 client/ import 금지`,
      `${at} → modules/discovery/repository/discovery.repository.ts: domain/에서 repository/ import 금지`,
      `${at} → modules/discovery/schema/discovery.schema.ts: domain/에서 schema/ import 금지`,
      `${at} → modules/discovery/discovery.service.ts: domain/은 같은 모듈 domain·dto와 common/util만 import`,
      `${at}: domain/에서 fetch 호출 금지`,
      `${at}: domain/에서 process.env 접근 금지`,
    ])
  })

  it('B-4 domain/은 같은 모듈 domain·dto, common/util, @aitube/contracts import만 허용한다', () => {
    const files = [
      file(
        'modules/discovery/domain/channel-filter.ts',
        [
          "import { helper } from './keywords.js'",
          "import type { Evaluation } from '../dto/discovery.contract.js'",
          "import { clamp } from '../../../common/util/number.js'",
          "import type { ChannelDto } from '@aitube/contracts'",
          "import type { Rule } from '@aitube/contracts/discovery'",
        ].join('\n'),
      ),
      file('modules/discovery/domain/keywords.ts', "const doc = 'fetch 없이 순수 함수'"),
      file(
        'modules/discovery/domain/other.ts',
        "import type { X } from '../../catalog/dto/x.contract.js'",
      ),
    ]
    expect(checkDomainPurity(files)).toEqual([
      'modules/discovery/domain/other.ts → modules/catalog/dto/x.contract.ts: domain/은 같은 모듈 domain·dto와 common/util만 import',
    ])
  })

  it('B-5 common/의 modules import와 문자열 리터럴 속 도메인 이름을 잡아낸다', () => {
    const files = [
      ...standardModule('discovery'),
      file(
        'common/http/admin-headers.middleware.ts',
        [
          "import { DiscoveryService } from '../../modules/discovery/discovery.service.js'",
          "const prefix = '/admin/discovery'",
          'const label = `Discovery 미리보기`',
        ].join('\n'),
      ),
    ]
    expect(checkCommonPurity(files)).toEqual([
      'common/http/admin-headers.middleware.ts → modules/discovery/discovery.service.ts: common/ 밖 src import 금지',
      "common/http/admin-headers.middleware.ts: 도메인 이름 'discovery' 하드코딩 금지",
    ])
  })

  it('B-5 식별자·영문자로 이어진 단어(isHealthy·authorization·searchParams·props)와 주석은 오탐하지 않는다', () => {
    const files = [
      ...standardModule('health'),
      ...standardModule('auth'),
      ...standardModule('search'),
      ...standardModule('ops'),
      file(
        'common/http/no-store-headers.middleware.ts',
        [
          "import { Injectable } from '@nestjs/common'",
          'export const isHealthy = true',
          "const header = request.headers['authorization']",
          "const query = url.searchParams.get('q')",
          'function render(props: { loops: number }) { return props.loops }',
          "const message = 'unhealthy upstream; researched'",
          '// health·auth·search·ops 는 주석이면 무시',
          "export const NO_STORE = 'no-store'",
        ].join('\n'),
      ),
    ]
    expect(checkCommonPurity(files)).toEqual([])
  })

  it('B-5 영문자가 아닌 구분자(/ - _ 공백 .)로 둘러싸인 도메인 이름 리터럴은 잡아낸다', () => {
    const files = [
      ...standardModule('health'),
      ...standardModule('auth'),
      file('common/util/a.ts', "const a = 'health-check'"),
      file('common/util/b.ts', 'const b = "x_auth_token"'),
      file('common/util/c.ts', "const c = 'AUTH'"),
    ]
    expect(checkCommonPurity(files)).toEqual([
      "common/util/a.ts: 도메인 이름 'health' 하드코딩 금지",
      "common/util/b.ts: 도메인 이름 'auth' 하드코딩 금지",
      "common/util/c.ts: 도메인 이름 'auth' 하드코딩 금지",
    ])
  })
})

describe('SQL 작성 규칙 — 합성 사례 자체 검증', () => {
  /** 합성 소스의 템플릿 보간은 #{…}로 적고 여기서 \#{…}로 바꾼다(문자열 속 \#{ 경고 회피) */
  const src = (lines: string[]) => lines.join('\n').replaceAll('#{', `$${'{'}`)

  it('sql 템플릿의 소문자·대소문자 섞인 키워드를 잡고, 문자열 리터럴·보간·식별자 일부·주석은 무시한다', () => {
    const files = [
      file(
        'modules/x/repository/x.repository.ts',
        src([
          'const a = sql`select 1 from #{t} limit 0`',
          'const b = sql<number>`Count(*)`',
          'const c = sql`#{t.at} desc nulls last`',
        ]),
      ),
      file(
        'modules/x/repository/ok.repository.ts',
        src([
          // 대문자, 리터럴 속 소문자, 보간 속 소문자, 식별자 일부(reason_code의 in 등), 주석
          "const a = sql`SELECT #{t.order} FROM #{t} WHERE #{t.s} IN ('and', 'or', 'not in') AND reason_code IS NULL`",
          'const b = sql`#{inList(values.map((v) => `select #{v}`))} DESC`',
          '// sql`select from where`',
          "const c = 'select from' + `order by`",
        ]),
      ),
    ]
    expect(checkSqlKeywordCase(files)).toEqual([
      "modules/x/repository/x.repository.ts: sql 템플릿 키워드 'select'는 대문자로 쓴다",
      "modules/x/repository/x.repository.ts: sql 템플릿 키워드 'from'는 대문자로 쓴다",
      "modules/x/repository/x.repository.ts: sql 템플릿 키워드 'limit'는 대문자로 쓴다",
      "modules/x/repository/x.repository.ts: sql 템플릿 키워드 'Count'는 대문자로 쓴다",
      "modules/x/repository/x.repository.ts: sql 템플릿 키워드 'desc'는 대문자로 쓴다",
      "modules/x/repository/x.repository.ts: sql 템플릿 키워드 'nulls'는 대문자로 쓴다",
      "modules/x/repository/x.repository.ts: sql 템플릿 키워드 'last'는 대문자로 쓴다",
    ])
  })

  it('허용 목록은 지정한 파일만 건너뛴다', () => {
    const lower = src(['const a = sql`#{t.s} is null`'])
    const files = [
      file('modules/x/schema/x.schema.ts', lower),
      file('modules/y/schema/y.schema.ts', lower),
    ]
    expect(checkSqlKeywordCase(files, ['modules/x/schema/x.schema.ts'])).toEqual([
      "modules/y/schema/y.schema.ts: sql 템플릿 키워드 'is'는 대문자로 쓴다",
      "modules/y/schema/y.schema.ts: sql 템플릿 키워드 'null'는 대문자로 쓴다",
    ])
  })

  it('sql.raw를 schema/*.schema.ts 밖(리포지토리·서비스·common·src 루트·다른 폴더의 schema 이름)에서 쓰면 잡고, 주석·문자열 속 언급은 무시한다', () => {
    const raw = "const a = sql.raw('1')"
    const files = [
      file('modules/x/schema/x.schema.ts', raw),
      file('modules/x/schema/other.schema.ts', 'sql.raw (`x`)'),
      file('modules/x/repository/x.repository.ts', raw),
      file('modules/x/x.service.ts', 'const q = sql.raw(input)'),
      file('modules/x/domain/x.schema.ts', raw),
      file('common/database/x.ts', raw),
      file('app.module.ts', raw),
      file(
        'modules/x/repository/ok.repository.ts',
        "// sql.raw('주석')\nconst s = 'sql.raw(문자열)'",
      ),
    ]
    expect(checkSqlRawLocation(files)).toEqual([
      'modules/x/repository/x.repository.ts: sql.raw는 modules/<기능>/schema/*.schema.ts에서만 쓴다',
      'modules/x/x.service.ts: sql.raw는 modules/<기능>/schema/*.schema.ts에서만 쓴다',
      'modules/x/domain/x.schema.ts: sql.raw는 modules/<기능>/schema/*.schema.ts에서만 쓴다',
      'common/database/x.ts: sql.raw는 modules/<기능>/schema/*.schema.ts에서만 쓴다',
      'app.module.ts: sql.raw는 modules/<기능>/schema/*.schema.ts에서만 쓴다',
    ])
  })
})

describe('DI 주입 규칙 — 합성 사례 자체 검증', () => {
  it('생성자의 @Inject(PascalCase 클래스)를 잡고 대문자 상수 토큰·주석·문자열 속 언급은 허용한다', () => {
    const files = [
      file(
        'modules/x/x.controller.ts',
        [
          "import { Controller, Inject } from '@nestjs/common'",
          "import { XService } from './x.service.js'",
          '@Controller()',
          'export class XController {',
          '  constructor(@Inject(XService) private readonly service: XService) {}',
          '}',
        ].join('\n'),
      ),
      file(
        'modules/x/x.service.ts',
        [
          '@Injectable()',
          'export class XService {',
          '  constructor(',
          '    @Inject( XRepository ) private readonly repository: XRepository,',
          '    @Inject(YouTubeRawLogRepository) private readonly rawLog: YouTubeRawLogRepository,',
          '    @Inject(YOUTUBE_CONFIG) private readonly config: YouTubeConfig,',
          '  ) {}',
          '}',
        ].join('\n'),
      ),
      file(
        'modules/x/repository/x.repository.ts',
        [
          '/** 예전 방식: @Inject(XService) */',
          "const note = '@Inject(XService)'",
          '@Injectable()',
          'export class XRepository {',
          '  constructor(@Inject(DB) db: Database, @Inject(MONGO_CLIENT) client: MongoClient, @Inject(ADMIN_AUTH_CONFIG) c: C) {}',
          '}',
        ].join('\n'),
      ),
    ]
    expect(checkNoClassTokenInject(files)).toEqual([
      'modules/x/x.controller.ts: @Inject(XService) — 클래스는 @Inject 없이 생성자 타입으로 주입한다',
      'modules/x/x.service.ts: @Inject(XRepository) — 클래스는 @Inject 없이 생성자 타입으로 주입한다',
      'modules/x/x.service.ts: @Inject(YouTubeRawLogRepository) — 클래스는 @Inject 없이 생성자 타입으로 주입한다',
    ])
  })

  it('타입으로 주입하는 클래스를 import type·type 지정자·별칭으로 가져오면 잡는다', () => {
    const files = [
      file(
        'modules/x/x.controller.ts',
        [
          "import type { XService } from './x.service.js'",
          '@Controller()',
          'export class XController {',
          '  constructor(private readonly service: XService) {}',
          '}',
        ].join('\n'),
      ),
      file(
        'modules/x/x.service.ts',
        [
          "import { Injectable } from '@nestjs/common'",
          "import { type XRepository, X_TOKEN } from './repository/x.repository.js'",
          "import type { RawLog as RawLogRepository } from './repository/raw-log.repository.js'",
          '@Injectable()',
          'export class XService {',
          '  constructor(',
          '    private readonly cache: Map<string, number>,',
          '    private readonly repository: XRepository,',
          '    private readonly rawLog: RawLogRepository,',
          '  ) {}',
          '}',
        ].join('\n'),
      ),
    ]
    expect(checkInjectedClassImports(files)).toEqual([
      'modules/x/x.controller.ts: 생성자 주입 클래스 XService은(는) import type 금지 — 값 import로 가져온다',
      'modules/x/x.service.ts: 생성자 주입 클래스 XRepository은(는) import type 금지 — 값 import로 가져온다',
      'modules/x/x.service.ts: 생성자 주입 클래스 RawLogRepository은(는) import type 금지 — 값 import로 가져온다',
    ])
  })

  it('값 import 클래스, @Inject(토큰) 매개변수의 타입 전용 import, Nest 데코레이터 없는 일반 클래스와 주석은 허용한다', () => {
    const files = [
      file(
        'modules/x/x.service.ts',
        [
          "import { Injectable } from '@nestjs/common'",
          "import { type XRow, XRepository } from './repository/x.repository.js'",
          "import type { XConfig } from '../../common/config/api-config.js'",
          "import type { Verifier } from './guard/x.guard.js'",
          '// constructor(private readonly row: XRow)',
          '@Injectable()',
          'export class XService {',
          '  constructor(',
          '    private readonly repository: XRepository,',
          '    @Inject(X_CONFIG) private readonly config: XConfig,',
          '    @Optional()',
          '    @Inject(VERIFIER)',
          '    private readonly verifier: Verifier | undefined,',
          '  ) {}',
          '}',
        ].join('\n'),
      ),
      file(
        'modules/x/client/x.client.ts',
        [
          "import type { Sink } from './x.types.js'",
          'export class XClient {',
          '  constructor(apiKey: string, sink: Sink, fetchImpl: typeof fetch = fetch) {}',
          '}',
        ].join('\n'),
      ),
    ]
    expect(checkInjectedClassImports(files)).toEqual([])
  })
})
