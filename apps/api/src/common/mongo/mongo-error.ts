// Mongo 드라이버 오류 메시지의 범용 자격 증명 정제(어느 저장소든 오류를 내보내기 전에 쓴다).

/** 메시지 속 mongodb:// · mongodb+srv:// URI의 사용자 정보 부분 */
const URI_USERINFO_PATTERN = /(mongodb(?:\+srv)?:\/\/)[^@/\s]*@/gi
/** authority의 끝: 경로(/) 또는 쿼리(?) 시작 */
const AUTHORITY_END_PATTERN = /[/?]/
const SCHEME_SEPARATOR = '://'
const REDACTED = '[REDACTED]'

/**
 * Mongo 오류 메시지에서 URI 자격 증명을 지운다. CLI에는 이 정제된 메시지만 전달하고 원본 예외는 cause로 붙이지 않는다.
 */
export function sanitizeMongoMessage(message: string, uri: string): string {
  let text = message.replace(URI_USERINFO_PATTERN, `$1${REDACTED}@`)
  for (const secret of listCredentialLiterals(uri)) text = text.replaceAll(secret, REDACTED)
  return text
}

/**
 * URI에서 사용자명·비밀번호 리터럴(인코딩·디코딩 둘 다)을 긴 것부터 뽑는다.
 * new URL()은 다중 호스트(mongodb://u:p@h1,h2/)를 거절하므로 문자열 처리로 한다.
 */
function listCredentialLiterals(uri: string): string[] {
  const scheme = uri.indexOf(SCHEME_SEPARATOR)
  const rest = scheme >= 0 ? uri.slice(scheme + SCHEME_SEPARATOR.length) : uri
  const authority = rest.split(AUTHORITY_END_PATTERN, 1)[0]
  const at = authority.lastIndexOf('@')
  if (at < 0) return []
  const credentials = authority.slice(0, at)
  const colon = credentials.indexOf(':')
  const parts =
    colon < 0 ? [credentials] : [credentials.slice(0, colon), credentials.slice(colon + 1)]
  const literals = parts.flatMap((part) => [part, decodeOrKeep(part)])
  return [...new Set(literals.filter((literal) => literal !== ''))].sort(
    (a, b) => b.length - a.length,
  )
}

/** 잘못된 퍼센트 인코딩이면 원문을 그대로 쓴다 */
function decodeOrKeep(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}
