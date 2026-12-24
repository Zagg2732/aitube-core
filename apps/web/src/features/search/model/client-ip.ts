// 검색 api 호출에 실을 접속자 IP. Caddy가 X-Forwarded-For를 자기 값(접속한 주소)으로 덮어 web에 넘기므로 그 첫 값을 쓴다.

/** web이 받은 요청에서 접속자 IP를 읽는 헤더(Caddy가 설정) */
export const FORWARDED_FOR_HEADER = 'x-forwarded-for'

/** IPv4·IPv6 표기 글자(숫자·16진수·점·콜론)와 길이(IPv6 최장 표기 45자) */
const CLIENT_IP_PATTERN = /^[0-9A-Fa-f.:]{2,45}$/
const FORWARDED_FOR_SEPARATOR = ','

/** X-Forwarded-For 첫 값. 헤더가 없거나 첫 값이 IP 글자·길이가 아니면 null이고, 그때는 api에 IP를 싣지 않는다 */
export function parseClientIp(forwardedFor: string | null): string | null {
  if (forwardedFor === null) return null
  const first = forwardedFor.split(FORWARDED_FOR_SEPARATOR)[0].trim()
  return CLIENT_IP_PATTERN.test(first) ? first : null
}
