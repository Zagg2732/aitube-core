import { FRESH_QUEUE } from '@aitube/job-contracts'
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common'
import type { WorkerConfig } from '../../common/config/worker-config.js'
import { WORKER_CONFIG, WORKER_VERSION } from '../../common/config/worker-config.module.js'

/** 대기 타이머 주기. 값 자체는 의미 없고 이벤트 루프를 붙잡는 용도다 */
// biome-ignore lint/style/noMagicNumbers: 이름 상수의 단위 계산(code-style 3.7 준수)
const IDLE_INTERVAL_MS = 60 * 60_000

/**
 * 워커 감독 프로세스의 생명주기. 지금은 기동·종료 로그만 남기고 종료 신호까지 대기한다.
 */
@Injectable()
export class SupervisorService
  implements OnApplicationBootstrap, BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly logger = new Logger('Supervisor')
  private idle: NodeJS.Timeout | undefined

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(WORKER_VERSION) private readonly version: string,
  ) {}

  /** 종료 신호를 기다리는 중인가 */
  get running(): boolean {
    return this.idle !== undefined
  }

  onApplicationBootstrap(): void {
    // 아직 소비자가 없어 이벤트 루프가 비면 프로세스가 바로 끝난다. 16c의 큐 소비자가 이 역할을 넘겨받는다.
    this.idle = setInterval(() => {}, IDLE_INTERVAL_MS)
    // API는 호스트만, Redis는 아무것도 싣지 않는다(토큰·비밀번호 제외)
    const apiHost = new URL(this.config.api.url).host
    this.logger.log(`워커 기동: 버전 ${this.version}, API ${apiHost}, 큐 ${FRESH_QUEUE}`)
  }

  beforeApplicationShutdown(): void {
    clearInterval(this.idle)
    this.idle = undefined
  }

  onApplicationShutdown(signal?: string): void {
    this.logger.log(`워커 종료(${signal ?? '신호 없음'})`)
  }
}
