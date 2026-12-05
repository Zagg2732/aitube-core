// 스크립트 로드 스모크: apps/api/scripts/*.ts가 import하는 src 모듈을 실제 실행 방식
// (Node 타입 스트리핑 strip-only + resolve-ts-extension 훅)으로 불러와, vitest·tsc는 통과하지만
// Node가 거부하는 문법(매개변수 속성·enum 등) 회귀를 잡는다. 스크립트 파일 자체는 실행하지 않는다(부작용 방지).
import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

const API_DIR = path.resolve(import.meta.dirname, '../..')
const SCRIPTS_DIR = path.join(API_DIR, 'scripts')
const HOOK = path.join(SCRIPTS_DIR, 'resolve-ts-extension.ts')

/** `import type`을 뺀 값 import 중 상대 경로 지정자(여러 줄 import 포함) */
const VALUE_IMPORT = /^import\s+(?!type\b)[^;]*?\sfrom\s+'(\.[^']+)'/gm

/** 스크립트 파일들의 import 문을 파싱해 불러올 src 모듈 경로(중복 제거, 정렬) */
function scriptSourceImports(): string[] {
  const targets = new Set<string>()
  for (const name of readdirSync(SCRIPTS_DIR)) {
    if (!name.endsWith('.ts') || name === path.basename(HOOK)) continue
    const source = readFileSync(path.join(SCRIPTS_DIR, name), 'utf8')
    for (const match of source.matchAll(VALUE_IMPORT)) {
      targets.add(path.resolve(SCRIPTS_DIR, match[1]))
    }
  }
  return [...targets].sort()
}

// 자식 프로세스: 로드된 apps/api/src 파일을 기록하는 load 훅을 걸고 대상 모듈을 import만 한 뒤 목록을 출력한다
const CHILD_CODE = `
import { registerHooks } from 'node:module'
const loaded = new Set()
registerHooks({ load(url, context, next) { loaded.add(url); return next(url, context) } })
for (const target of JSON.parse(process.env.SCRIPT_IMPORTS)) await import(target)
const src = process.env.API_SRC_URL
console.log(JSON.stringify([...loaded].filter((url) => url.startsWith(src)).map((url) => url.slice(src.length)).sort()))
`

describe('스크립트 로드 스모크(Node strip-only)', () => {
  it('스크립트 import 문에서 src 대상 모듈을 찾는다', () => {
    const relative = scriptSourceImports().map((file) => path.relative(API_DIR, file))

    expect(relative).toEqual(
      expect.arrayContaining([
        'src/common/database/database-url.ts',
        'src/common/mongo/mongo-url.ts',
        'src/modules/discovery/domain/channel-filter.ts',
        'src/modules/discovery/infra/discovery.repository.ts',
        'src/modules/discovery/infra/youtube-discovery.client.ts',
        'src/modules/discovery/infra/youtube-raw-log.repository.ts',
      ]),
    )
  })

  it('스크립트가 쓰는 src 모듈 전부(간접 import 포함)가 Node 타입 스트리핑으로 로드된다', async () => {
    const targets = scriptSourceImports().map((file) => pathToFileURL(file).href)

    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--import', pathToFileURL(HOOK).href, '--input-type=module', '-e', CHILD_CODE],
      {
        cwd: API_DIR,
        env: {
          ...process.env,
          SCRIPT_IMPORTS: JSON.stringify(targets),
          API_SRC_URL: `${pathToFileURL(path.join(API_DIR, 'src')).href}/`,
        },
      },
    )

    // 간접 import(매퍼·스키마·db-write)까지 실제로 로드됐는지 확인
    expect(JSON.parse(stdout)).toEqual(
      expect.arrayContaining([
        'common/database/db-write.ts',
        'modules/discovery/infra/discovery-row.mapper.ts',
        'modules/discovery/infra/discovery.schema.ts',
        'modules/discovery/infra/discovery.repository.ts',
      ]),
    )
  }, 30_000)
})
