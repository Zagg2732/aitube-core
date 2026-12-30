import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common'
import { DbWriteError } from '../../common/database/db-write.js'
import {
  type Clock,
  findLatestSummaryBoundary,
  findNextSummaryBoundary,
  listDueSummaryPeriods,
  OPS_CLOCK,
} from './domain/daily-summary.js'
import { OpsEventRepository } from './repository/ops-event.repository.js'

/** 확인이 DB 장애로 실패했을 때 다시 확인할 때까지의 대기 */
const DAILY_SUMMARY_RETRY_MS = 60_000
const MS_PER_SECOND = 1000

/**
 * 일일 요약 준비 알림 실행기(ROLE=jobs, OpsDailySummarySchedulerModule). 수명주기는 다른 jobs 실행기와 같다.
 * 확인할 때(기동 포함) 마지막으로 낸 구간 뒤에 지난 경계(Asia/Seoul 09·21시)의 구간을 모두 원장에 넣고(첫 배포는 가장 최근 하나만),
 * 다음 경계까지 잔다. 실패하면 로그만 남기고 DAILY_SUMMARY_RETRY_MS 뒤 다시 확인한다.
 * 실행기 하나를 전제로 한다(같은 구간 한 번은 report_id UNIQUE가 지킨다)
 */
@Injectable()
export class OpsDailySummarySchedulerService
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  readonly #logger = new Logger('DailySummary')
  #timer: NodeJS.Timeout | undefined
  #inFlight: Promise<void> | undefined
  #isStopped = false

  constructor(
    private readonly events: OpsEventRepository,
    @Inject(OPS_CLOCK) private readonly clock: Clock,
  ) {}

  onApplicationBootstrap(): void {
    this.#schedule(0)
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.#isStopped = true
    clearTimeout(this.#timer)
    await this.#inFlight
  }

  /** 지난 경계의 daily_summary.ready를 넣는다. 새로 넣은 수 */
  async recordDueDailySummaries(): Promise<number> {
    const lastPeriodEnd = await this.events.findLatestDailySummaryPeriodEnd()
    const periods = listDueSummaryPeriods(lastPeriodEnd, this.clock.now())
    if (periods.length === 0) return 0
    const inserted = await this.events.insertDailySummaryEvents(periods, this.clock.now())
    this.#logger.log(
      `일일 요약 준비 알림 ${inserted}건(구간 끝 ${periods.map(({ end }) => end.toISOString()).join(', ')})`,
    )
    return inserted
  }

  #schedule(delayMs: number): void {
    if (this.#isStopped) return
    this.#timer = setTimeout(() => {
      this.#timer = undefined
      this.#inFlight = this.#runOnce().then((nextDelay) => {
        this.#inFlight = undefined
        this.#schedule(nextDelay)
      })
    }, delayMs)
  }

  /**
   * 한 번 확인하고 다음 확인까지의 대기(ms)를 돌려준다. 확인하는 동안 새 경계가 지났으면(확인이 늦게 끝남) 바로 다시 확인한다.
   * throw하지 않는다
   */
  async #runOnce(): Promise<number> {
    const checkedBoundary = findLatestSummaryBoundary(this.clock.now())
    try {
      await this.recordDueDailySummaries()
    } catch (error) {
      this.#logger.error(
        `일일 요약 확인 실패: ${error instanceof DbWriteError ? error.message : '알 수 없는 오류'}. ${DAILY_SUMMARY_RETRY_MS / MS_PER_SECOND}초 뒤 다시 확인합니다.`,
      )
      return DAILY_SUMMARY_RETRY_MS
    }
    const now = this.clock.now()
    if (findLatestSummaryBoundary(now) > checkedBoundary) return 0
    return findNextSummaryBoundary(now).getTime() - now.getTime()
  }
}
