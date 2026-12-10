import {
  MODEL_NAME_MAX_LENGTH,
  VIDEO_ID_PATTERN,
  WHISPER_MODEL_PATTERN,
} from '@aitube/job-contracts'
import { IsString, Matches, MaxLength } from 'class-validator'

/**
 * 전사 job 제출 본문(transcribe만). @aitube/job-contracts transcribeJobParamsSchema와 같은 패턴·길이로 검증하는 유일한 지점이다.
 * 알 수 없는 필드는 AppModule의 전역 검증 파이프가 400으로 거절한다.
 */
export class SubmitJobBody {
  @IsString()
  @Matches(VIDEO_ID_PATTERN, { message: 'videoId는 11자 [A-Za-z0-9_-]여야 합니다.' })
  videoId!: string

  @IsString()
  @MaxLength(MODEL_NAME_MAX_LENGTH)
  @Matches(WHISPER_MODEL_PATTERN, {
    message: 'whisperModel은 소문자·숫자를 . _ - 하나로 이은 이름이어야 합니다(예: large-v3).',
  })
  whisperModel!: string
}

/** 제출 결과. created = 이번 요청이 잡을 새로 만듦(201), false = 같은 job_key 잡이 이미 있음(200) */
export interface SubmitJobResponse {
  jobKey: string
  created: boolean
}
