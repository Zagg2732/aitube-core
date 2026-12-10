// 잡 작업 폴더(<WORKER_SCRATCH_ROOT>/g<세대>-e<lease_epoch>-<jobHash>). 생성·삭제·재기동 정리 규칙은
// docs/standards/backend-structure.md §12가 정본이다.
import { createHash } from 'node:crypto'
import { mkdir, readdir, realpath, rm } from 'node:fs/promises'
import path from 'node:path'
import type { ClaimGranted } from '@aitube/job-contracts'

/** 작업 폴더 이름 형식. 재기동 정리는 이 형식의 폴더만 지운다(루트를 잘못 지정해도 사용자 파일을 지우지 않게) */
const JOB_SCRATCH_DIR_PATTERN = /^g\d+-e\d+-[0-9a-f]{16}$/
/** jobHash: sha256(jobKey) hex 앞 16자 */
const JOB_HASH_LENGTH = 16
/** 루트·작업 폴더 권한: 자식 산출물(전사·요약 원문)을 소유자만 읽는다 */
const SCRATCH_DIR_MODE = 0o700

/** 기동 때 준비한 루트 */
export interface PreparedScratchRoot {
  /** 링크·`..`를 해석한 실제 경로: 조회·삭제·잡 폴더 생성이 모두 이 경로를 쓴다 */
  root: string
  /** 지운 이전 작업 폴더 개수 */
  removedCount: number
}

/** 기동 때: 루트가 없으면 0700으로 만들고, 이전 실행이 남긴 작업 폴더(이름 형식이 맞는 폴더만)를 지운다 */
export async function prepareJobScratchRoot(configuredRoot: string): Promise<PreparedScratchRoot> {
  await mkdir(configuredRoot, { recursive: true, mode: SCRATCH_DIR_MODE })
  // readdir은 링크를 따라간 물리 경로를, path.join은 `..`를 글자로 지운 경로를 쓴다. 둘이 다른 폴더를 가리키지 않게 한 번 해석한다
  const root = await realpath(configuredRoot)
  const entries = await readdir(root, { withFileTypes: true })
  const leftovers = entries.filter(
    (entry) => entry.isDirectory() && JOB_SCRATCH_DIR_PATTERN.test(entry.name),
  )
  await Promise.all(
    leftovers.map((entry) => rm(path.join(root, entry.name), { recursive: true, force: true })),
  )
  return { root, removedCount: leftovers.length }
}

/** lease 하나의 작업 폴더를 0700으로 만들고 경로를 돌려준다. root는 prepareJobScratchRoot가 해석한 경로다 */
export async function createJobScratchDir(root: string, lease: ClaimGranted): Promise<string> {
  const jobHash = createHash('sha256').update(lease.jobKey).digest('hex').slice(0, JOB_HASH_LENGTH)
  const dir = path.join(root, `g${lease.generation}-e${lease.leaseEpoch}-${jobHash}`)
  await mkdir(dir, { mode: SCRATCH_DIR_MODE })
  return dir
}
