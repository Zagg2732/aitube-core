// 워커 로컬 오디오 파일 캐시(createCachedYtDlp): 미적중 시 저장·적중 시 복사 및 yt-dlp 미호출·부분 파일 미적중·저장 실패 비차단.
// 실제 yt-dlp와 사용자 경로를 쓰지 않고 가짜 함수와 OS 임시 디렉터리만 쓴다.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DownloadAudio, FetchVideoInfo, VideoId, VideoInfo } from 'yt2script'
import { createCachedYtDlp } from '../../../src/modules/job/client/job-audio-cache.js'
import { makeTempDir, removeTempDir } from '../../support/worker-env.js'

type PartialCacheFile = readonly [name: string, content: string | Buffer]

const VIDEO_ID = 'Synth_vid-1' as VideoId
const VIDEO_INFO: VideoInfo = { title: '합성 영상 제목', liveStatus: 'not_live' }
const AUDIO_FILE_NAME = 'audio.webm'
const AUDIO_BYTES = Buffer.from('합성 원본 오디오 바이트')
const ERROR_CODE_LOG_PATTERN = /code=[A-Z]+/

let dir: string
let cacheDir: string
let workDir: string

beforeEach(() => {
  dir = makeTempDir()
  cacheDir = path.join(dir, 'audio-cache')
  workDir = path.join(dir, 'job-work')
  mkdirSync(workDir)
})

afterEach(() => {
  removeTempDir(dir)
})

describe('워커 로컬 오디오 파일 캐시(createCachedYtDlp)', () => {
  it('미적중 시 다운로드를 알리고 yt-dlp로 받아 결과를 돌려주며 <cacheDir>/<videoId>/에 원본 오디오(확장자 그대로)와 info.json을 저장한다', async () => {
    const fakes = createFakeYtDlp()
    const reportAudioSource = vi.fn()
    const warn = vi.fn()
    const cached = createCachedYtDlp(cacheDir, fakes, reportAudioSource, warn)

    const videoInfo = await cached.fetchVideoInfo(VIDEO_ID)
    const audioPath = await cached.downloadAudio(VIDEO_ID, workDir)

    expect(videoInfo).toEqual(VIDEO_INFO)
    expect(audioPath).toBe(path.join(workDir, AUDIO_FILE_NAME))
    expect(fakes.fetchVideoInfo).toHaveBeenCalledTimes(1)
    expect(fakes.downloadAudio).toHaveBeenCalledTimes(1)
    expect(reportAudioSource.mock.calls).toEqual([['download']])
    expect(warn).not.toHaveBeenCalled()

    // 임시 폴더 없이 <videoId> 폴더 하나만 남고 원본 오디오와 info.json만 들어 있다
    expect(readdirSync(cacheDir)).toEqual([VIDEO_ID])
    const entryDir = path.join(cacheDir, VIDEO_ID)
    expect(readdirSync(entryDir).sort()).toEqual([AUDIO_FILE_NAME, 'info.json'])
    expect(JSON.parse(readFileSync(path.join(entryDir, 'info.json'), 'utf8'))).toEqual(VIDEO_INFO)
    expect(readFileSync(path.join(entryDir, AUDIO_FILE_NAME))).toEqual(AUDIO_BYTES)
  })

  it('적중 시 캐시 적중을 알리고 yt-dlp를 호출하지 않고 info.json을 돌려주며, 오디오를 잡 작업 폴더로 복사한다(작업 폴더 삭제 후에도 캐시 유지)', async () => {
    const entryDir = path.join(cacheDir, VIDEO_ID)
    mkdirSync(entryDir, { recursive: true })
    writeFileSync(path.join(entryDir, 'info.json'), JSON.stringify(VIDEO_INFO))
    writeFileSync(path.join(entryDir, 'audio.m4a'), AUDIO_BYTES)

    const fakes = createFakeYtDlp()
    const reportAudioSource = vi.fn()
    const cached = createCachedYtDlp(cacheDir, fakes, reportAudioSource, vi.fn())

    const videoInfo = await cached.fetchVideoInfo(VIDEO_ID)
    const audioPath = await cached.downloadAudio(VIDEO_ID, workDir)

    expect(reportAudioSource.mock.calls).toEqual([['cache']])
    expect(videoInfo).toEqual(VIDEO_INFO)
    expect(audioPath).toBe(path.join(workDir, 'audio.m4a'))
    expect(readFileSync(audioPath)).toEqual(AUDIO_BYTES)
    expect(fakes.fetchVideoInfo).not.toHaveBeenCalled()
    expect(fakes.downloadAudio).not.toHaveBeenCalled()

    // 잡 작업 폴더가 지워져도 캐시 원본은 그대로 남는다
    rmSync(workDir, { recursive: true, force: true })
    expect(readFileSync(path.join(entryDir, 'audio.m4a'))).toEqual(AUDIO_BYTES)
  })

  it.each<[string, readonly PartialCacheFile[]]>([
    ['info.json만 있으면', [['info.json', JSON.stringify(VIDEO_INFO)]]],
    ['오디오 파일만 있으면', [['audio.m4a', AUDIO_BYTES]]],
    [
      'info.json과 audio.<확장자>가 아닌 일반 파일만 있으면',
      [
        ['info.json', JSON.stringify(VIDEO_INFO)],
        ['notes.txt', '운영자 메모'],
      ],
    ],
  ])(
    '캐시 폴더에 %s 미적중으로 받아 완전한 캐시로 복구하고, 다음 잡은 yt-dlp 없이 적중한다',
    async (_label, existingFiles) => {
      const entryDir = path.join(cacheDir, VIDEO_ID)
      mkdirSync(entryDir, { recursive: true })
      for (const [name, content] of existingFiles) {
        writeFileSync(path.join(entryDir, name), content)
      }

      const firstFakes = createFakeYtDlp()
      const firstCached = createCachedYtDlp(cacheDir, firstFakes, vi.fn(), vi.fn())
      await expect(firstCached.fetchVideoInfo(VIDEO_ID)).resolves.toEqual(VIDEO_INFO)
      await expect(firstCached.downloadAudio(VIDEO_ID, workDir)).resolves.toBe(
        path.join(workDir, AUDIO_FILE_NAME),
      )

      expect(firstFakes.fetchVideoInfo).toHaveBeenCalledTimes(1)
      expect(firstFakes.downloadAudio).toHaveBeenCalledTimes(1)
      expect(readdirSync(cacheDir)).toEqual([VIDEO_ID])
      expect(readdirSync(entryDir).sort()).toEqual([AUDIO_FILE_NAME, 'info.json'])
      expect(JSON.parse(readFileSync(path.join(entryDir, 'info.json'), 'utf8'))).toEqual(VIDEO_INFO)
      expect(readFileSync(path.join(entryDir, AUDIO_FILE_NAME))).toEqual(AUDIO_BYTES)

      // 복구된 캐시로 두 번째 잡은 yt-dlp를 호출하지 않고 작업 폴더로 복사한다
      const secondWorkDir = path.join(dir, 'job-work-second')
      mkdirSync(secondWorkDir)
      const secondFakes = createFakeYtDlp()
      const secondCached = createCachedYtDlp(cacheDir, secondFakes, vi.fn(), vi.fn())
      await expect(secondCached.fetchVideoInfo(VIDEO_ID)).resolves.toEqual(VIDEO_INFO)
      const copiedPath = await secondCached.downloadAudio(VIDEO_ID, secondWorkDir)

      expect(copiedPath).toBe(path.join(secondWorkDir, AUDIO_FILE_NAME))
      expect(readFileSync(copiedPath)).toEqual(AUDIO_BYTES)
      expect(secondFakes.fetchVideoInfo).not.toHaveBeenCalled()
      expect(secondFakes.downloadAudio).not.toHaveBeenCalled()
    },
  )

  it('미적중 저장 시 대상 캐시가 이미 있으면 기존 엔트리를 그대로 두고 임시 폴더만 버리며 결과는 정상 반환한다', async () => {
    const fakes = createFakeYtDlp()
    const warn = vi.fn()
    const cached = createCachedYtDlp(cacheDir, fakes, vi.fn(), warn)

    // fetchVideoInfo 시점에는 미적중
    await expect(cached.fetchVideoInfo(VIDEO_ID)).resolves.toEqual(VIDEO_INFO)

    // downloadAudio가 저장하기 전에 다른 실행이 캐시를 먼저 확정
    const entryDir = path.join(cacheDir, VIDEO_ID)
    const existingInfo: VideoInfo = { title: '먼저 확정된 제목', liveStatus: 'not_live' }
    const existingAudio = Buffer.from('먼저 확정된 오디오')
    mkdirSync(entryDir, { recursive: true })
    writeFileSync(path.join(entryDir, 'info.json'), JSON.stringify(existingInfo))
    writeFileSync(path.join(entryDir, 'audio.m4a'), existingAudio)

    await expect(cached.downloadAudio(VIDEO_ID, workDir)).resolves.toBe(
      path.join(workDir, AUDIO_FILE_NAME),
    )

    expect(warn).not.toHaveBeenCalled()
    expect(readdirSync(cacheDir)).toEqual([VIDEO_ID])
    expect(readdirSync(entryDir).sort()).toEqual(['audio.m4a', 'info.json'])
    expect(JSON.parse(readFileSync(path.join(entryDir, 'info.json'), 'utf8'))).toEqual(existingInfo)
    expect(readFileSync(path.join(entryDir, 'audio.m4a'))).toEqual(existingAudio)
  })

  it('캐시 저장에 실패해도 전사를 막지 않고 결과를 돌려주며, 경로 없이 오류 코드만 경고 로그로 남긴다', async () => {
    // cacheDir 위치에 일반 파일을 두어 mkdir/mkdtemp가 EEXIST·ENOTDIR로 실패하게 만든다
    const blockedCacheDir = path.join(dir, 'blocked-cache')
    writeFileSync(blockedCacheDir, '일반 파일')

    const fakes = createFakeYtDlp()
    const warn = vi.fn()
    const cached = createCachedYtDlp(blockedCacheDir, fakes, vi.fn(), warn)

    await expect(cached.fetchVideoInfo(VIDEO_ID)).resolves.toEqual(VIDEO_INFO)
    await expect(cached.downloadAudio(VIDEO_ID, workDir)).resolves.toBe(
      path.join(workDir, AUDIO_FILE_NAME),
    )

    expect(warn).toHaveBeenCalledTimes(1)
    const message = String(warn.mock.calls[0][0])
    expect(message).toContain(VIDEO_ID)
    expect(message).toMatch(ERROR_CODE_LOG_PATTERN)
    expect(message).not.toContain(blockedCacheDir)
    expect(message).not.toContain(workDir)
  })
})

function createFakeYtDlp() {
  const fetchVideoInfo = vi.fn<FetchVideoInfo>().mockResolvedValue(VIDEO_INFO)
  const downloadAudio = vi.fn<DownloadAudio>().mockImplementation(async (_videoId, folder) => {
    const downloadedPath = path.join(folder, AUDIO_FILE_NAME)
    writeFileSync(downloadedPath, AUDIO_BYTES)
    return downloadedPath
  })
  return { fetchVideoInfo, downloadAudio }
}
