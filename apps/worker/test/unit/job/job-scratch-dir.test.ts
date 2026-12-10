// 잡 작업 폴더 루트 준비(기동 때): 루트 생성 권한과, 이름 형식이 맞는 이전 작업 폴더만 지우는 재기동 정리.
// 루트는 OS 임시 디렉터리 아래에만 만든다.
import { mkdirSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { prepareJobScratchRoot } from '../../../src/modules/job/client/job-scratch-dir.js'
import { makeTempDir, removeTempDir } from '../../support/worker-env.js'

let dir: string

beforeEach(() => {
  dir = makeTempDir()
})

afterEach(() => {
  removeTempDir(dir)
})

describe('작업 폴더 루트 준비(prepareJobScratchRoot)', () => {
  it('루트가 없으면 권한 0700으로 만든다', async () => {
    const root = path.join(dir, 'scratch')
    await expect(prepareJobScratchRoot(root)).resolves.toMatchObject({ removedCount: 0 })
    expect(statSync(root).mode & 0o777).toBe(0o700)
  })

  it('이름이 g<숫자>-e<숫자>-<16자 소문자 hex>인 폴더만 지우고, 그 밖의 파일·폴더는 남긴다', async () => {
    const leftovers = ['g2-e3-0123456789abcdef', 'g10-e1-fedcba9876543210']
    for (const name of leftovers) {
      mkdirSync(path.join(dir, name))
      writeFileSync(path.join(dir, name, 'output.txt'), '합성 산출물')
    }
    const kept = [
      // 사용자 폴더(루트를 잘못 지정한 경우)
      'notes',
      // 형식 끝 고정: hex가 17자
      'g2-e3-0123456789abcdef0',
    ]
    for (const name of kept) mkdirSync(path.join(dir, name))
    // 이름이 맞아도 폴더가 아니면 남긴다
    writeFileSync(path.join(dir, 'g1-e1-0123456789abcdef'), '사용자 파일')

    await expect(prepareJobScratchRoot(dir)).resolves.toMatchObject({
      removedCount: leftovers.length,
    })
    expect(readdirSync(dir).sort()).toEqual([...kept, 'g1-e1-0123456789abcdef'].sort())
  })
  it('루트에 링크와 ..가 섞여 있으면 링크를 따라간 실제 루트만 정리하고, 글자로 정규화한 쪽의 같은 이름 파일은 남긴다', async () => {
    // <dir>/a/link → <dir>/b/sub 이므로 <dir>/a/link/../scratch 의 실제 위치는 <dir>/b/scratch 다
    const name = 'g2-e3-0123456789abcdef'
    mkdirSync(path.join(dir, 'b', 'sub'), { recursive: true })
    mkdirSync(path.join(dir, 'b', 'scratch', name), { recursive: true })
    mkdirSync(path.join(dir, 'a', 'scratch'), { recursive: true })
    writeFileSync(path.join(dir, 'a', 'scratch', name), '사용자 파일')
    symlinkSync(path.join(dir, 'b', 'sub'), path.join(dir, 'a', 'link'))

    // path.join은 `..`를 글자로 지우므로 설정 값처럼 문자열로 잇는다
    const prepared = await prepareJobScratchRoot(`${path.join(dir, 'a', 'link')}/../scratch`)
    expect(prepared.removedCount).toBe(1)
    expect(readdirSync(path.join(dir, 'b', 'scratch'))).toEqual([])
    expect(readdirSync(path.join(dir, 'a', 'scratch'))).toEqual([name])
    expect(prepared.root).toBe(realpathSync(path.join(dir, 'b', 'scratch')))
  })
})
