// Mongo 드라이버 오류 메시지의 범용 자격 증명 정제(어느 저장소든 오류를 내보내기 전에 쓴다).

/**
 * Mongo 오류 메시지에서 URI 자격 증명을 지운다. CLI에는 이 정제된 메시지만 전달하고 원본 예외는 cause로 붙이지 않는다.
 */
export function sanitizeMongoMessage(message: string, uri: string): string {
  let text = message.replace(/(mongodb(?:\+srv)?:\/\/)[^@/\s]*@/gi, '$1[REDACTED]@')
  for (const secret of credentialLiterals(uri)) text = text.replaceAll(secret, '[REDACTED]')
  return text
}

/**
 * URI에서 사용자명·비밀번호 리터럴을 문자열 처리로 뽑는다.
 * new URL()은 다중 호스트(mongodb://u:p@h1,h2/)를 거절하므로 쓰지 않는다.
 */
function credentialLiterals(uri: string): string[] {
  const scheme = uri.indexOf('://')
  const rest = scheme >= 0 ? uri.slice(scheme + 3) : uri
  const authority = rest.split(/[/?]/, 1)[0]
  const at = authority.lastIndexOf('@')
  if (at < 0) return []
  const credentials = authority.slice(0, at)
  const colon = credentials.indexOf(':')
  const parts =
    colon < 0 ? [credentials] : [credentials.slice(0, colon), credentials.slice(colon + 1)]
  const literals = parts.flatMap((part) => [part, safeDecode(part)])
  return [...new Set(literals.filter((literal) => literal !== ''))].sort(
    (a, b) => b.length - a.length,
  )
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}
