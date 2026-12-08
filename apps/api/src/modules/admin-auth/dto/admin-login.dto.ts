import { IsNotEmpty, IsString, MaxLength } from 'class-validator'

/** POST /admin/auth/login 요청 본문(JSON). 값은 오류 응답·로그에 싣지 않는다 */
export class AdminLoginDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  username!: string

  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  password!: string
}
