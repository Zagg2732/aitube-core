import { IsNotEmpty, IsString, MaxLength } from 'class-validator'

/** 아이디·비밀번호 입력 길이 상한 */
const CREDENTIAL_MAX_LENGTH = 256

/** POST /admin/auth/login 요청 본문(JSON). 값은 오류 응답·로그에 싣지 않는다 */
export class AdminLoginDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(CREDENTIAL_MAX_LENGTH)
  username!: string

  @IsString()
  @IsNotEmpty()
  @MaxLength(CREDENTIAL_MAX_LENGTH)
  password!: string
}
