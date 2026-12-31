import { createHash, randomBytes } from 'node:crypto'
import {
  type BeforeApplicationShutdown,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common'
import { DbWriteError } from '../../common/database/db-write.js'
import { CatalogPublicVideoService } from '../catalog/catalog.service.js'
import { DiscoveryCollectionReportService } from '../discovery/discovery.service.js'
import { PipelineDailyReportService } from '../pipeline/pipeline.service.js'
import {
  type Clock,
  findLatestSummaryBoundary,
  findNextSummaryBoundary,
  listDueSummaryPeriods,
  OPS_CLOCK,
} from './domain/daily-summary.js'
import {
  type AckEventResponse,
  type ClaimEventsResponse,
  DEFAULT_CLAIM_LIMIT,
  DELIVERY_LEASE_TTL_MS,
  type OpsConsumer,
} from './domain/event-delivery.js'
import { buildDailySummaryResponse, type DailySummaryResponse } from './domain/summary-report.js'
import { OpsEventRepository } from './repository/ops-event.repository.js'
import { OpsEventDeliveryRepository } from './repository/ops-event-delivery.repository.js'

/** 확인이 DB 장애로 실패했을 때 다시 확인할 때까지의 대기 */
const DAILY_SUMMARY_RETRY_MS = 60_000
const MS_PER_SECOND = 1000
/** 임대 토큰 난수 크기(base64url 43자) */
const LEASE_TOKEN_BYTES = 32

/**
 * 일일 요약 조회(ROLE=api, OpsController). 원장 이벤트의 구간으로 discovery(새 영상 수)·pipeline(회차 판정·처리 집계)·
 * catalog(공개 영상 수)를 읽어 조립한다. 읽기만 하고, 한 집계라도 실패하면 전체가 실패한다(부분 응답 없음)
 */
@Injectable()
export class OpsDailySummaryReportService {
  constructor(
    private readonly events: OpsEventRepository,
    private readonly collections: DiscoveryCollectionReportService,
    private readonly pipeline: PipelineDailyReportService,
    private readonly publicVideos: CatalogPublicVideoService,
    @Inject(OPS_CLOCK) private readonly clock: Clock,
  ) {}

  /** 원장에 없는 reportId는 404 */
  async getDailySummary(reportId: string): Promise<DailySummaryResponse> {
    const event = await this.events.findDailySummaryEvent(reportId)
    if (event === null) throw new NotFoundException('일일 요약 보고가 없습니다.')
    const asOf = this.clock.now()
    const { periodStart: start, periodEnd: end } = event
    const [rounds, newVideos, processing, publicVideos] = await Promise.all([
      this.pipeline.summarizePeriodicRounds(start, end, asOf),
      this.collections.sumCollectedNewVideos(start, end),
      this.pipeline.summarizeProcessing(start, end),
      this.publicVideos.countPublicVideos(),
    ])
    return buildDailySummaryResponse({
      ...event,
      asOf,
      rounds,
      newVideos,
      processing,
      publicVideos,
    })
  }
}

/**
 * 운영 이벤트 전달(ROLE=api, OpsController). 소비자가 claim으로 아직 ack하지 않은 이벤트를 임대해 가고, 보낸 뒤 ack한다.
 * 임대 토큰 원문은 claim 응답에만 싣고 DB에는 SHA-256만 둔다. 판정은 주입된 서버 시계로 한다.
 * ack가 실패하면 임대 만료 뒤 같은 이벤트가 새 토큰으로 다시 나간다(최소 한 번 전달: 응답 attempt가 2 이상)
 */
@Injectable()
export class OpsEventDeliveryService {
  constructor(
    private readonly deliveries: OpsEventDeliveryRepository,
    @Inject(OPS_CLOCK) private readonly clock: Clock,
  ) {}

  async claimEvents(
    consumer: OpsConsumer,
    limit = DEFAULT_CLAIM_LIMIT,
  ): Promise<ClaimEventsResponse> {
    const now = this.clock.now()
    // 토큰 원문은 서비스만 알고 저장소에는 해시만 넘긴다
    const tokenByHash = new Map(
      Array.from({ length: limit }, () => {
        const token = generateLeaseToken()
        return [hashLeaseToken(token), token] as const
      }),
    )
    const claimed = await this.deliveries.claimEvents({
      consumer,
      now,
      leaseExpiresAt: new Date(now.getTime() + DELIVERY_LEASE_TTL_MS),
      leaseTokenHashes: [...tokenByHash.keys()],
    })
    return {
      events: claimed.map(({ event, leaseTokenHash, leaseExpiresAt, attempts }) => ({
        id: event.id,
        kind: event.kind,
        schemaVersion: event.schemaVersion,
        reportId: event.reportId,
        periodStart: event.periodStart.toISOString(),
        periodEnd: event.periodEnd.toISOString(),
        payload: event.payload,
        leaseToken: tokenByHash.get(leaseTokenHash) as string,
        leaseExpiresAt: leaseExpiresAt.toISOString(),
        attempt: attempts,
      })),
    }
  }

  /** 200 ack(같은 토큰 재요청도 같은 응답) · 409 임대 토큰 불일치(다시 claim됨) · 404 전달 기록 없음 */
  async ackEvent(
    consumer: OpsConsumer,
    eventId: number,
    leaseToken: string,
  ): Promise<AckEventResponse> {
    const result = await this.deliveries.ackEvent(
      eventId,
      consumer,
      hashLeaseToken(leaseToken),
      this.clock.now(),
    )
    if (result.status === 'not_found') throw new NotFoundException('전달 기록이 없는 이벤트입니다.')
    if (result.status === 'lease_mismatch') {
      throw new ConflictException('임대 토큰이 맞지 않습니다(다시 claim된 이벤트).')
    }
    return { id: eventId, ackedAt: result.ackedAt.toISOString() }
  }
}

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

/** 임대 토큰 원문: 난수의 base64url. claim 응답에서 한 번만 내보낸다 */
function generateLeaseToken(): string {
  return randomBytes(LEASE_TOKEN_BYTES).toString('base64url')
}

/** 저장·비교용 SHA-256(hex). DB에는 이 값만 둔다 */
function hashLeaseToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}
