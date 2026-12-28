import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common'
import type { WorkerConfig } from '../../common/config/worker-config.js'
import { WORKER_CONFIG } from '../../common/config/worker-config.module.js'
import { LivenessPingClient, type LivenessPingResult } from './client/liveness-ping.client.js'

/**
 * 외부 감시에 "워커 프로세스가 살아 있다"는 신호만 보낸다. api·Redis 연결이나 잡 처리 상태와는 별개다
 * (그 상태는 api 쪽 잡 기록으로 본다). 기동 직후 한 번, 그 뒤 앞 호출이 끝날 때부터 간격마다 보낸다.
 * 실패는 잡 처리에 영향이 없고, 성공→실패·실패→성공으로 바뀔 때만 한 줄씩 남긴다(주소 미기록).
 */
@Injectable()
export class LivenessService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Liveness')
  private readonly stop = new AbortController()
  private timer: NodeJS.Timeout | undefined
  private isFailing = false

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    private readonly client: LivenessPingClient,
  ) {}

  onApplicationBootstrap(): void {
    if (this.config.liveness.url === null) {
      this.logger.log('외부 감시 heartbeat 끔(WORKER_HEARTBEAT_URL 없음)')
      return
    }
    void this.sendAndSchedule(this.config.liveness.url)
  }

  onApplicationShutdown(): void {
    this.stop.abort()
    clearTimeout(this.timer)
  }

  private async sendAndSchedule(url: string): Promise<void> {
    const result = await this.client.ping(url, this.config.liveness.timeoutMs, this.stop.signal)
    if (this.stop.signal.aborted) return
    this.logTransition(result)
    // 타이머가 프로세스를 붙잡지 않게 한다: 다른 일이 다 끝난 프로세스가 신호만 보내며 살아 있으면 안 된다
    this.timer = setTimeout(
      () => void this.sendAndSchedule(url),
      this.config.liveness.intervalMs,
    ).unref()
  }

  private logTransition(result: LivenessPingResult): void {
    if (result.ok) {
      if (this.isFailing) this.logger.log('외부 감시 heartbeat 복구')
      this.isFailing = false
      return
    }
    if (!this.isFailing) {
      const cause = result.cause === 'status' ? `HTTP ${result.status}` : result.cause
      this.logger.warn(`외부 감시 heartbeat 실패(${cause}). 복구될 때까지 다시 남기지 않습니다`)
    }
    this.isFailing = true
  }
}
