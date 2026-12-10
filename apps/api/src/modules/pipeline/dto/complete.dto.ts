import { DIGEST_PATTERN } from '@aitube/job-contracts'
import { IsObject, IsString, Matches } from 'class-validator'
import { HeartbeatBody } from './lease.dto.js'

/**
 * complete 본문(@aitube/job-contracts completeRequestSchema와 같은 형태): claim에서 받은 세대·epoch·토큰, result의 digest, result.
 * result는 객체인지만 여기서 보고, 잡 종류의 결과 계약(transcriptResultSchema·summaryResultSchema)은 서비스가 검증한다.
 */
export class CompleteJobBody extends HeartbeatBody {
  @IsString()
  @Matches(DIGEST_PATTERN, { message: 'digest는 SHA-256 hex 64자여야 합니다.' })
  digest!: string

  @IsObject()
  result!: Record<string, unknown>
}
