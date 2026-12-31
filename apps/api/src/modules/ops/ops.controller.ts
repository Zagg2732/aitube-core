import { Body, Controller, HttpCode, HttpStatus, Param, Post, Req, UseGuards } from '@nestjs/common'
import type { AckEventResponse, ClaimEventsResponse, OpsConsumer } from './domain/event-delivery.js'
import { AckEventBody, ClaimEventsBody, OpsEventParams } from './dto/event-delivery.dto.js'
import { OpsAuthGuard } from './guard/ops-auth.guard.js'
import { OpsEventDeliveryService } from './ops.service.js'

/** OpsAuthGuard를 통과한 요청 */
interface AuthenticatedConsumer {
  opsConsumer: OpsConsumer
}

/** 운영 API(ROLE=api): 자동화 소비자(n8n)가 운영 이벤트를 임대(claim)하고 보낸 뒤 ack한다. 모든 응답은 no-store(가드) */
@Controller('ops')
@UseGuards(OpsAuthGuard)
export class OpsController {
  constructor(private readonly deliveryService: OpsEventDeliveryService) {}

  /** 아직 ack하지 않은 이벤트를 id 순으로 임대한다(임대 5분). 낼 것이 없으면 events: [] */
  @Post('events/claim')
  @HttpCode(HttpStatus.OK)
  claimEvents(
    @Req() request: AuthenticatedConsumer,
    @Body() body: ClaimEventsBody,
  ): Promise<ClaimEventsResponse> {
    return this.deliveryService.claimEvents(request.opsConsumer, body.limit)
  }

  /** 200 ack(멱등) · 409 임대 토큰 불일치 · 404 전달 기록 없음 */
  @Post('events/:id/ack')
  @HttpCode(HttpStatus.OK)
  ackEvent(
    @Req() request: AuthenticatedConsumer,
    @Param() params: OpsEventParams,
    @Body() body: AckEventBody,
  ): Promise<AckEventResponse> {
    return this.deliveryService.ackEvent(request.opsConsumer, params.id, body.leaseToken)
  }
}
