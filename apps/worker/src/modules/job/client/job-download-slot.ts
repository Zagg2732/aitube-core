// 잡 자식 쪽 다운로드 슬롯: yt-dlp를 실제로 부르는 구간(fetchVideoInfo → downloadAudio)만 워커 전체 슬롯 안에서 돌린다.
// 자식은 Redis 주소를 받지 않으므로 IPC로 부모에 슬롯을 요청하고 허가를 기다린다(부모 쪽은 download-slot.client.ts).
// 오디오 캐시가 적중하면 yt-dlp를 부르지 않으므로, 캐시 래퍼 안쪽의 yt-dlp 클라이언트를 감싸 슬롯을 잡지 않게 한다.
import type { YtDlpClients } from './job-audio-cache.js'
import type { JobChildSlotRequest } from './job-process.client.js'

/** 슬롯 잡기(허가될 때까지 기다림)·놓기 */
export interface DownloadSlot {
  acquire(): Promise<void>
  release(): void
}

/**
 * 부모에 IPC로 요청하는 슬롯. 잡 요청 뒤 부모가 보내는 메시지는 허가뿐이다.
 * 부모가 끝까지 허가하지 않으면(deadline·종료 신호) 부모가 자식을 끝낸다
 */
export function createIpcDownloadSlot(): DownloadSlot {
  return {
    acquire: () =>
      new Promise((resolve) => {
        process.once('message', () => resolve())
        sendSlotRequest({ downloadSlot: 'acquire' })
      }),
    release: () => sendSlotRequest({ downloadSlot: 'release' }),
  }
}

/**
 * yt-dlp 호출을 슬롯 안에서 돌린다: fetchVideoInfo 전에 잡고 downloadAudio가 끝나면(실패 포함) 놓는다.
 * 그 사이에 실패해 downloadAudio까지 가지 못하면(영상 불가·생방송 거절) 자식이 끝날 때 부모가 놓는다
 */
export function withDownloadSlot(clients: YtDlpClients, slot: DownloadSlot): YtDlpClients {
  return {
    fetchVideoInfo: async (videoId) => {
      await slot.acquire()
      return clients.fetchVideoInfo(videoId)
    },
    downloadAudio: async (videoId, folder, onProgress) => {
      try {
        return await clients.downloadAudio(videoId, folder, onProgress)
      } finally {
        slot.release()
      }
    },
  }
}

/** 전송 실패(부모 종료로 채널이 닫힘)는 무시한다: 콜백이 없으면 Node가 'error' 이벤트로 던져 자식이 죽는다 */
function sendSlotRequest(request: JobChildSlotRequest): void {
  process.send?.(request, () => {})
}
