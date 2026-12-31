// 소비자별 이벤트 전달(ops.event_deliveries) Postgres 리포지토리: claim(임대)·ack.
import { Inject, Injectable } from '@nestjs/common'
import { and, asc, eq, getTableName, isNull, lte, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import {
  type Database,
  type DatabaseTransaction,
  DB,
} from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import type { OpsConsumer } from '../domain/event-delivery.js'
import { opsEventDeliveries, opsEvents } from '../schema/ops.schema.js'

/** claim으로 임대한 이벤트 한 건(원장 값 + 배정한 임대 토큰 해시) */
export interface ClaimedEventRow {
  event: typeof opsEvents.$inferSelect
  leaseTokenHash: string
  leaseExpiresAt: Date
  attempts: number
}

export interface ClaimInput {
  consumer: OpsConsumer
  now: Date
  leaseExpiresAt: Date
  /** 이번 claim에 쓸 임대 토큰 해시들. 길이가 최대 건수다(앞에서부터 이벤트 id 순으로 배정) */
  leaseTokenHashes: readonly string[]
}

export type AckResult =
  | { status: 'acked'; ackedAt: Date }
  | { status: 'lease_mismatch' }
  | { status: 'not_found' }

/** claim 후보를 잠글 이벤트 표 별칭(FOR UPDATE OF는 스키마 붙은 이름을 받지 않는다) */
const events = alias(opsEvents, 'e')

@Injectable()
export class OpsEventDeliveryRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * 소비자가 아직 ack하지 않았고 (전달 행 없음 또는 임대 만료)인 이벤트를 id 순으로 잠가 임대한다(한 트랜잭션).
   * 이벤트 행을 FOR UPDATE SKIP LOCKED로 잠가 동시 claim이 같은 이벤트를 고르지 않게 하고,
   * 쓰기의 ON CONFLICT 조건(미ack·만료)이 커밋 직후 경합에서도 살아 있는 임대를 덮어쓰지 않게 한다
   */
  claimEvents(input: ClaimInput): Promise<ClaimedEventRow[]> {
    return dbWrite(getTableName(opsEventDeliveries), '운영 이벤트 claim', () =>
      this.db.transaction((tx) => claimInTransaction(tx, input)),
    )
  }

  /**
   * 임대 토큰 해시가 맞으면 ack한다(임대가 만료됐어도 아직 다시 claim되지 않았으면 받는다).
   * 같은 토큰으로 이미 ack했으면 그때 시각 그대로(멱등), 다른 토큰(다시 claim됨)이면 lease_mismatch, 전달 행이 없으면 not_found
   */
  ackEvent(
    eventId: number,
    consumer: OpsConsumer,
    leaseTokenHash: string,
    now: Date,
  ): Promise<AckResult> {
    const delivery = and(
      eq(opsEventDeliveries.eventId, eventId),
      eq(opsEventDeliveries.consumer, consumer),
    )
    return dbWrite(getTableName(opsEventDeliveries), '운영 이벤트 ack', async () => {
      const [acked] = await this.db
        .update(opsEventDeliveries)
        .set({ ackedAt: now })
        .where(
          and(
            delivery,
            eq(opsEventDeliveries.leaseTokenHash, leaseTokenHash),
            isNull(opsEventDeliveries.ackedAt),
          ),
        )
        .returning({ ackedAt: opsEventDeliveries.ackedAt })
      if (acked?.ackedAt) return { status: 'acked', ackedAt: acked.ackedAt }
      const [current] = await this.db
        .select({
          leaseTokenHash: opsEventDeliveries.leaseTokenHash,
          ackedAt: opsEventDeliveries.ackedAt,
        })
        .from(opsEventDeliveries)
        .where(delivery)
      if (current === undefined) return { status: 'not_found' }
      if (current.leaseTokenHash === leaseTokenHash && current.ackedAt !== null) {
        return { status: 'acked', ackedAt: current.ackedAt }
      }
      return { status: 'lease_mismatch' }
    })
  }
}

/** claimEvents의 트랜잭션 본문: 후보 잠금 → 임대 쓰기 → 쓴 것만 돌려준다 */
async function claimInTransaction(
  tx: DatabaseTransaction,
  { consumer, now, leaseExpiresAt, leaseTokenHashes }: ClaimInput,
): Promise<ClaimedEventRow[]> {
  const candidates = await tx
    .select({ event: events })
    .from(events)
    .leftJoin(
      opsEventDeliveries,
      and(eq(opsEventDeliveries.eventId, events.id), eq(opsEventDeliveries.consumer, consumer)),
    )
    .where(
      or(
        isNull(opsEventDeliveries.id),
        and(isNull(opsEventDeliveries.ackedAt), lte(opsEventDeliveries.leaseExpiresAt, now)),
      ),
    )
    .orderBy(asc(events.id))
    .limit(leaseTokenHashes.length)
    .for('update', { of: events, skipLocked: true })
  if (candidates.length === 0) return []
  const leased = await tx
    .insert(opsEventDeliveries)
    .values(
      candidates.map(({ event }, index) => ({
        eventId: event.id,
        consumer,
        leaseTokenHash: leaseTokenHashes[index],
        leaseExpiresAt,
        attempts: 1,
        claimedAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: [opsEventDeliveries.eventId, opsEventDeliveries.consumer],
      set: {
        leaseTokenHash: sql`EXCLUDED.${sql.identifier(opsEventDeliveries.leaseTokenHash.name)}`,
        leaseExpiresAt: sql`EXCLUDED.${sql.identifier(opsEventDeliveries.leaseExpiresAt.name)}`,
        attempts: sql`${opsEventDeliveries.attempts} + 1`,
        claimedAt: sql`EXCLUDED.${sql.identifier(opsEventDeliveries.claimedAt.name)}`,
      },
      setWhere: and(
        isNull(opsEventDeliveries.ackedAt),
        lte(opsEventDeliveries.leaseExpiresAt, now),
      ),
    })
    .returning({
      eventId: opsEventDeliveries.eventId,
      leaseExpiresAt: opsEventDeliveries.leaseExpiresAt,
      attempts: opsEventDeliveries.attempts,
    })
  // 경합으로 ON CONFLICT 조건에 걸린 이벤트(다른 claim이 방금 임대함)는 RETURNING에 없어 빠진다
  const writtenByEventId = new Map(leased.map((row) => [row.eventId, row]))
  return candidates.flatMap(({ event }, index) => {
    const written = writtenByEventId.get(event.id)
    if (written === undefined) return []
    const { leaseExpiresAt: expiresAt, attempts } = written
    return [{ event, leaseTokenHash: leaseTokenHashes[index], leaseExpiresAt: expiresAt, attempts }]
  })
}
