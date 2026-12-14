// 잡 자식 쪽 다운로드 슬롯(withDownloadSlot): 오디오 캐시 래퍼 안쪽의 yt-dlp 호출만 슬롯 안에서 돈다.
// 캐시 적중이면 슬롯을 잡지 않고, 미적중이면 yt-dlp 전에 잡고 다운로드가 끝나면(실패 포함) 놓는다.
// 실제 yt-dlp·IPC 대신 가짜 함수와 OS 임시 디렉터리만 쓴다. 부모 쪽 IPC 응답은 job-process.client.test.ts, Redis 경합은 test/queue.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DownloadAudio, FetchVideoInfo, VideoId, VideoInfo } from 'yt2script'
import { createCachedYtDlp } from '../../../src/modules/job/client/job-audio-cache.js'
import {
  type DownloadSlot,
  withDownloadSlot,
} from '../../../src/modules/job/client/job-download-slot.js'
import { makeTempDir, removeTempDir } from '../../support/worker-env.js'

const VIDEO_ID = 'Synth_vid-1' as VideoId
const VIDEO_INFO: VideoInfo = { title: '합성 영상 제목', liveStatus: 'not_live' }
const AUDIO_FILE_NAME = 'audio.webm'

let dir: string
let cacheDir: string
let workDir: string
/** 슬롯·yt-dlp 호출 순서 */
let calls: string[]

beforeEach(() => {
  dir = makeTempDir()
  cacheDir = path.join(dir, 'audio-cache')
  workDir = path.join(dir, 'job-work')
  mkdirSync(workDir)
  calls = []
})

afterEach(() => removeTempDir(dir))

describe('yt-dlp 다운로드 슬롯(withDownloadSlot)', () => {
  it('캐시 미적중이면 yt-dlp 영상 정보 요청 전에 슬롯을 잡고, 오디오를 다 받은 뒤 놓는다', async () => {
    const cached = createCachedYtDlp(cacheDir, createSlottedYtDlp(), vi.fn(), vi.fn())

    await cached.fetchVideoInfo(VIDEO_ID)
    await cached.downloadAudio(VIDEO_ID, workDir)

    expect(calls).toEqual(['acquire', 'fetch', 'download', 'release'])
  })

  it('오디오 다운로드가 실패해도 슬롯을 놓는다', async () => {
    const downloadAudio = vi.fn<DownloadAudio>().mockRejectedValue(new Error('합성 다운로드 실패'))
    const cached = createCachedYtDlp(cacheDir, createSlottedYtDlp(downloadAudio), vi.fn(), vi.fn())

    await cached.fetchVideoInfo(VIDEO_ID)
    await expect(cached.downloadAudio(VIDEO_ID, workDir)).rejects.toThrow('합성 다운로드 실패')

    expect(calls).toEqual(['acquire', 'fetch', 'release'])
  })

  it('오디오 캐시가 적중하면 yt-dlp를 부르지 않으므로 슬롯도 잡지 않는다', async () => {
    const entryDir = path.join(cacheDir, VIDEO_ID)
    mkdirSync(entryDir, { recursive: true })
    writeFileSync(path.join(entryDir, 'info.json'), JSON.stringify(VIDEO_INFO))
    writeFileSync(path.join(entryDir, AUDIO_FILE_NAME), '합성 오디오')
    const cached = createCachedYtDlp(cacheDir, createSlottedYtDlp(), vi.fn(), vi.fn())

    await cached.fetchVideoInfo(VIDEO_ID)
    await cached.downloadAudio(VIDEO_ID, workDir)

    expect(calls).toEqual([])
  })
})

/** 호출 순서를 calls에 적는 가짜 yt-dlp를 가짜 슬롯으로 감싼다 */
function createSlottedYtDlp(downloadAudio?: DownloadAudio) {
  const slot: DownloadSlot = {
    acquire: async () => {
      calls.push('acquire')
    },
    release: () => {
      calls.push('release')
    },
  }
  const fetchVideoInfo = vi.fn<FetchVideoInfo>().mockImplementation(async () => {
    calls.push('fetch')
    return VIDEO_INFO
  })
  const download =
    downloadAudio ??
    vi.fn<DownloadAudio>().mockImplementation(async (_videoId, folder) => {
      calls.push('download')
      const downloadedPath = path.join(folder, AUDIO_FILE_NAME)
      writeFileSync(downloadedPath, '합성 오디오')
      return downloadedPath
    })
  return withDownloadSlot({ fetchVideoInfo, downloadAudio: download }, slot)
}
