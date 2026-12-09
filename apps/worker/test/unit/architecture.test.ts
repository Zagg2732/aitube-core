// 백엔드 구조 표준(docs/standards/backend-structure.md §12)의 apps/worker 자동 강제 테스트.
// api 아키텍처 테스트의 핵심 규칙(src 루트 구성, process.env는 common/config에서만, 클래스 @Inject 금지,
// 주입 클래스 import type 금지)을 같은 방식(node:fs로 읽고 정적 분석)으로 worker에 적용한다.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC_DIR = path.resolve(import.meta.dirname, '../../src')

/** src 루트: 진입점(main.ts)과 조립 전용 WorkerAppModule(app.module.ts)만. ROLE·CLI 없음 */
const ROOT_FILES = ['app.module.ts', 'main.ts']
const ROOT_DIRS = ['common', 'modules']
/** process.env를 읽을 수 있는 유일한 위치 */
const CONFIG_DIR = 'common/config/'

interface SourceFile {
  /** src 기준 POSIX 상대 경로 */
  path: string
  source: string
}

/** 문자열 리터럴은 보존하고 주석만 공백으로 지운다(URL의 // 오인 방지) */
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

/** '…'·"…" 문자열 리터럴 내용을 지운다(문자열 속 언급 오탐 방지) */
const maskQuotedStrings = (code: string) =>
  code.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''")

/** 설정 경계: process.env는 common/config/에서만 읽는다(구조 분해·대괄호 접근 포함) */
function checkConfigBoundary(files: readonly SourceFile[]): string[] {
  const envAccess = [
    /\bprocess\s*\.\s*env\b/,
    /\bprocess\s*\[\s*['"`]env['"`]\s*\]/,
    /\{[^}]*\benv\b[^}]*\}\s*=\s*process\b/,
    /\bprocess\s*\.\s*loadEnvFile\b/,
  ]
  return files
    .filter((file) => !file.path.startsWith(CONFIG_DIR))
    .filter((file) => {
      const code = stripComments(file.source)
      return envAccess.some((pattern) => pattern.test(code))
    })
    .map((file) => `${file.path}: process.env는 ${CONFIG_DIR}에서만 읽음`)
}

/** PascalCase(소문자를 포함한) 이름만 클래스 토큰으로 본다. WORKER_CONFIG 같은 대문자 상수 토큰은 제외 */
const CLASS_TOKEN_INJECT = /@Inject\s*\(\s*([A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*)\s*\)/g
/** 생성자 주입이 일어나는 Nest 클래스 데코레이터 */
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

/** @Inject 없이 타입으로 주입하는 클래스를 import type으로 가져오면 design:paramtypes가 Object가 된다 */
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

function loadSourceFiles(root: string): SourceFile[] {
  const files: SourceFile[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir).sort()) {
      const absolute = path.join(dir, entry)
      if (statSync(absolute).isDirectory()) walk(absolute)
      else
        files.push({
          path: path.relative(root, absolute).split(path.sep).join('/'),
          source: readFileSync(absolute, 'utf8'),
        })
    }
  }
  walk(root)
  return files
}

const files = loadSourceFiles(SRC_DIR)
const file = (filePath: string, source = ''): SourceFile => ({ path: filePath, source })

describe('apps/worker 구조 규칙 — 실제 src 검사', () => {
  it('src 루트에는 main.ts·조립 전용 app.module.ts만, 폴더는 common·modules만 있다', () => {
    const rootFiles = files.filter((f) => !f.path.includes('/')).map((f) => f.path)
    expect(rootFiles.sort()).toEqual(ROOT_FILES)
    const rootDirs = readdirSync(SRC_DIR).filter((entry) =>
      statSync(path.join(SRC_DIR, entry)).isDirectory(),
    )
    expect(rootDirs.sort()).toEqual(ROOT_DIRS)
  })

  it('process.env(와 process.loadEnvFile)는 common/config/에서만 쓴다', () => {
    expect(checkConfigBoundary(files)).toEqual([])
  })

  it('DI: 클래스는 @Inject 없이 생성자 타입으로 주입하고 주입 클래스를 import type으로 가져오지 않는다', () => {
    expect(checkNoClassTokenInject(files)).toEqual([])
    expect(checkInjectedClassImports(files)).toEqual([])
  })
})

describe('apps/worker 구조 규칙 — 합성 위반 사례 자체 검증', () => {
  it('process.env·loadEnvFile을 common/config/ 밖에서 쓰면(점·대괄호·구조 분해) 잡아내고 주석은 무시한다', () => {
    const synthetic = [
      file(
        'common/config/worker-config.ts',
        'process.loadEnvFile(f); export const a = process.env.A',
      ),
      file('main.ts', 'const url = process.env.AITUBE_API_URL'),
      file('modules/x/x.service.ts', "const t = process['env'].WORKER_TOKEN"),
      file('modules/x/x.module.ts', 'const { env } = process'),
      file('modules/y/y.service.ts', 'process.loadEnvFile(path)'),
      file('modules/z/z.service.ts', '// process.env 는 주석이면 무시'),
    ]
    expect(checkConfigBoundary(synthetic)).toEqual([
      'main.ts: process.env는 common/config/에서만 읽음',
      'modules/x/x.service.ts: process.env는 common/config/에서만 읽음',
      'modules/x/x.module.ts: process.env는 common/config/에서만 읽음',
      'modules/y/y.service.ts: process.env는 common/config/에서만 읽음',
    ])
  })

  it('생성자의 @Inject(PascalCase 클래스)를 잡고 대문자 상수 토큰·주석·문자열 속 언급은 허용한다', () => {
    const synthetic = [
      file(
        'modules/x/x.service.ts',
        [
          '/** 예전 방식: @Inject(XClient) */',
          "const note = '@Inject(XClient)'",
          '@Injectable()',
          'export class XService {',
          '  constructor(',
          '    @Inject(XClient) private readonly client: XClient,',
          '    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,',
          '  ) {}',
          '}',
        ].join('\n'),
      ),
    ]
    expect(checkNoClassTokenInject(synthetic)).toEqual([
      'modules/x/x.service.ts: @Inject(XClient) — 클래스는 @Inject 없이 생성자 타입으로 주입한다',
    ])
  })

  it('타입으로 주입하는 클래스를 import type·type 지정자로 가져오면 잡고 @Inject(토큰) 매개변수는 허용한다', () => {
    const synthetic = [
      file(
        'modules/x/x.service.ts',
        [
          "import { Injectable } from '@nestjs/common'",
          "import type { XClient } from './client/x.client.js'",
          "import { type YClient } from './client/y.client.js'",
          "import type { WorkerConfig } from '../../common/config/worker-config.js'",
          '@Injectable()',
          'export class XService {',
          '  constructor(',
          '    private readonly x: XClient,',
          '    private readonly y: YClient,',
          '    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,',
          '  ) {}',
          '}',
        ].join('\n'),
      ),
    ]
    expect(checkInjectedClassImports(synthetic)).toEqual([
      'modules/x/x.service.ts: 생성자 주입 클래스 XClient은(는) import type 금지 — 값 import로 가져온다',
      'modules/x/x.service.ts: 생성자 주입 클래스 YClient은(는) import type 금지 — 값 import로 가져온다',
    ])
  })
})
