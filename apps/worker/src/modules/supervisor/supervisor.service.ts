import { FRESH_QUEUE } from '@aitube/job-contracts'
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common'
import type { WorkerConfig } from '../../common/config/worker-config.js'
import { WORKER_CONFIG, WORKER_VERSION } from '../../common/config/worker-config.module.js'

/**
 * 워커 감독 프로세스의 생명주기 로그. 프로세스는 큐 소비자(JobModule)의 Redis 연결이 유지한다.
 */
@Injectable()
export class SupervisorService implements OnApplicationShutdown {
  private readonly logger = new Logger('Supervisor')

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(WORKER_VERSION) private readonly version: string,
  ) {}

  /** 기동 완료 로그. 신호 처리 등록 뒤에 main이 부른다(이 로그 뒤의 SIGTERM·SIGINT는 항상 정리 경로로 간다) */
  logStarted(): void {
    // API는 호스트만, Redis는 아무것도 싣지 않는다(토큰·비밀번호 제외)
    const apiHost = new URL(this.config.api.url).host
    this.logger.log(`워커 기동: 버전 ${this.version}, API ${apiHost}, 큐 ${FRESH_QUEUE}`)
  }

  onApplicationShutdown(signal?: string): void {
    this.logger.log(`워커 종료(${signal ?? '신호 없음'})`)
  }
}
