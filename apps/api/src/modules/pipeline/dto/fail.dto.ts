import {
  JOB_FAILURE_STAGES,
  type JobFailureStage,
  PERMANENT_FAILURE_KINDS,
  type PermanentFailureKind,
} from '@aitube/job-contracts'
import { IsIn, ValidateIf } from 'class-validator'
import { HeartbeatBody } from './lease.dto.js'

/**
 * fail 본문(@aitube/job-contracts failRequestSchema와 같은 형태): claim에서 받은 세대·epoch·토큰과 영구 실패 kind·단계.
 * 단계가 없으면 null을 보낸다(필드 생략은 400).
 */
export class FailJobBody extends HeartbeatBody {
  @IsIn(PERMANENT_FAILURE_KINDS)
  kind!: PermanentFailureKind

  @ValidateIf((body: FailJobBody) => body.stage !== null)
  @IsIn(JOB_FAILURE_STAGES)
  stage!: JobFailureStage | null
}
