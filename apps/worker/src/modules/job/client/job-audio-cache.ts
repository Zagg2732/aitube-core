// 워커 로컬 오디오 파일 캐시(<WORKER_AUDIO_CACHE_DIR>/<videoId>/).
// yt-dlp의 fetchVideoInfo·downloadAudio를 감싸 원본 오디오(확장자 그대로)와 info.json을 로컬에 보존한다.
// wav 변환본은 저장하지 않으며, 저장 실패는 경고 로그만 남기고 전사를 막지 않는다.
import type { Dirent } from 'node:fs'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import type { DownloadAudio, FetchVideoInfo, StageProgress, VideoId, VideoInfo } from 'yt2script'
import { jobChildLogger } from './job-child-logger.js'
import type { AudioSource } from './job-process.client.js'

export interface YtDlpClients {
  fetchVideoInfo: FetchVideoInfo
  downloadAudio: DownloadAudio
}

export type CacheWarnLogger = (message: string) => void

/** 오디오 단계에서 캐시 적중 여부를 알린다(진행 로그용) */
export type ReportAudioSource = (source: AudioSource) => void

type AudioDownloadProgress = (progress: StageProgress) => void

interface CachedAudioEntry {
  videoInfo: VideoInfo
  audioPath: string
}

/** 캐시 폴더 안 영상 메타데이터 파일 이름 */
const INFO_FILE_NAME = 'info.json'
/** yt-dlp 어댑터(--output audio.%(ext)s)가 만드는 원본 오디오 파일 이름 접두사 */
const AUDIO_FILE_PREFIX = 'audio.'
/** 오디오 캐시 루트 권한(소유자만 접근) */
const CACHE_DIR_MODE = 0o700
/** 같은 cacheDir 안 원자적 저장용 임시 폴더 접두사 */
const STAGING_DIR_PREFIX = '.tmp-'
/** info.json 들여쓰기 칸 수 */
const INFO_JSON_INDENT = 2
/** 오류 코드가 없는 예외의 대체 표시 */
const UNKNOWN_ERROR_CODE = 'UNKNOWN'

/**
 * yt-dlp의 fetchVideoInfo·downloadAudio를 로컬 오디오 파일 캐시로 감싼다.
 * - 적중(<cacheDir>/<videoId>/에 info.json과 오디오 파일이 모두 있음): yt-dlp를 부르지 않고 info.json을 돌려주며,
 *   오디오는 잡 작업 폴더로 복사해 그 경로를 돌려준다.
 * - 미적중: yt-dlp로 받은 뒤 같은 cacheDir 안 임시 폴더에 쓰고 rename으로 확정한다. 저장 실패는 경고 로그만 남긴다.
 * 오디오를 얻기 시작할 때 적중·미적중을 reportAudioSource로 한 번 알린다.
 */
export function createCachedYtDlp(
  cacheDir: string,
  clients: YtDlpClients,
  reportAudioSource: ReportAudioSource,
  warn: CacheWarnLogger = logCacheWarning,
): YtDlpClients {
  let cachedAudioPath: string | null = null
  let pendingVideoInfo: VideoInfo | null = null

  async function fetchVideoInfo(videoId: VideoId): Promise<VideoInfo> {
    cachedAudioPath = null
    pendingVideoInfo = null
    const cachedEntry = await findCachedAudioEntry(cacheDir, videoId)
    if (cachedEntry !== null) {
      cachedAudioPath = cachedEntry.audioPath
      return cachedEntry.videoInfo
    }
    const fetchedVideoInfo = await clients.fetchVideoInfo(videoId)
    pendingVideoInfo = fetchedVideoInfo
    return fetchedVideoInfo
  }

  async function downloadAudio(
    videoId: VideoId,
    folder: string,
    onProgress?: AudioDownloadProgress,
  ): Promise<string> {
    if (cachedAudioPath !== null) {
      const sourcePath = cachedAudioPath
      cachedAudioPath = null
      reportAudioSource('cache')
      return copyCachedAudio(sourcePath, folder)
    }
    reportAudioSource('download')
    const downloadedPath = await clients.downloadAudio(videoId, folder, onProgress)
    if (pendingVideoInfo !== null) {
      const videoInfo = pendingVideoInfo
      pendingVideoInfo = null
      await saveCachedAudioEntry(cacheDir, videoId, videoInfo, downloadedPath, warn)
    }
    return downloadedPath
  }

  return { fetchVideoInfo, downloadAudio }
}

/** <cacheDir>/<videoId>/에 info.json과 audio.<확장자> 파일이 모두 있으면 읽어서 돌려준다. 하나라도 없으면 null */
async function findCachedAudioEntry(
  cacheDir: string,
  videoId: string,
): Promise<CachedAudioEntry | null> {
  const entryDir = path.join(cacheDir, videoId)
  let entries: Dirent[]
  try {
    entries = await readdir(entryDir, { withFileTypes: true })
  } catch {
    return null
  }
  const hasInfoFile = entries.some((entry) => entry.isFile() && entry.name === INFO_FILE_NAME)
  const audioEntry = entries.find(isCachedAudioFile)
  if (!hasInfoFile || !audioEntry) return null
  try {
    const rawJson = await readFile(path.join(entryDir, INFO_FILE_NAME), 'utf8')
    const videoInfo = JSON.parse(rawJson) as VideoInfo
    return { videoInfo, audioPath: path.join(entryDir, audioEntry.name) }
  } catch {
    return null
  }
}

/** yt-dlp 어댑터 출력 규칙(audio.<확장자>)에 맞는 일반 파일인지 */
function isCachedAudioFile(entry: Dirent): boolean {
  return (
    entry.isFile() &&
    entry.name.startsWith(AUDIO_FILE_PREFIX) &&
    entry.name.length > AUDIO_FILE_PREFIX.length
  )
}

/** 캐시 오디오 파일을 잡 작업 폴더로 복사하고 복사본 경로를 돌려준다(원본 파일명·확장자 유지) */
async function copyCachedAudio(sourcePath: string, folder: string): Promise<string> {
  const destinationPath = path.join(folder, path.basename(sourcePath))
  await copyFile(sourcePath, destinationPath)
  return destinationPath
}

/**
 * 같은 cacheDir 안 임시 폴더에 info.json과 원본 오디오를 쓴 뒤 rename으로 확정한다.
 * 충돌 시 대상이 완전한 엔트리면 그대로 두고 임시 폴더만 버리며, 불완전한 부분 폴더면 교체한다.
 * 그 밖의 실패는 임시 폴더를 정리하고 경로·도구 출력 없이 오류 코드만 경고 로그로 남긴다.
 */
async function saveCachedAudioEntry(
  cacheDir: string,
  videoId: string,
  videoInfo: VideoInfo,
  audioPath: string,
  warn: CacheWarnLogger,
): Promise<void> {
  let stagingDir: string | undefined
  try {
    await mkdir(cacheDir, { recursive: true, mode: CACHE_DIR_MODE })
    stagingDir = await mkdtemp(path.join(cacheDir, `${STAGING_DIR_PREFIX}${videoId}-`))
    await writeFile(
      path.join(stagingDir, INFO_FILE_NAME),
      JSON.stringify(videoInfo, null, INFO_JSON_INDENT),
    )
    await copyFile(audioPath, path.join(stagingDir, path.basename(audioPath)))
    await publishStagingDir(cacheDir, videoId, stagingDir)
  } catch (error) {
    if (stagingDir) await rm(stagingDir, { recursive: true, force: true }).catch(() => {})
    const code = (error as NodeJS.ErrnoException).code ?? UNKNOWN_ERROR_CODE
    warn(`오디오 캐시 저장 실패(videoId=${videoId}, code=${code})`)
  }
}

/**
 * 임시 폴더를 대상 경로로 rename한다.
 * 충돌(EEXIST·ENOTEMPTY) 시 대상이 완전한 캐시 엔트리면 그대로 두고 임시 폴더만 버린다.
 * 대상이 불완전한 부분 폴더면 지운 뒤 임시 폴더로 교체한다.
 */
async function publishStagingDir(
  cacheDir: string,
  videoId: string,
  stagingDir: string,
): Promise<void> {
  const targetDir = path.join(cacheDir, videoId)
  try {
    await rename(stagingDir, targetDir)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code !== 'EEXIST' && code !== 'ENOTEMPTY') throw error
    if ((await findCachedAudioEntry(cacheDir, videoId)) !== null) {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => {})
      return
    }
    await rm(targetDir, { recursive: true, force: true })
    await rename(stagingDir, targetDir)
  }
}

function logCacheWarning(message: string): void {
  jobChildLogger.warn(message)
}
