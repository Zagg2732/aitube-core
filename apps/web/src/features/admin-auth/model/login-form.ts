/** 로그인 폼 상태(서버 액션 반환값). 실패 안내만 담는다 */
export type LoginFormState = { message: string } | undefined

/** 아이디·비밀번호 입력 최대 길이(폼 maxLength와 서버 액션 검사가 같이 쓴다) */
export const CREDENTIAL_MAX_LENGTH = 256
