// 아직 조회하는 데이터가 없어 정적으로 만든다. 다음 Ticket에서 공개 피드 조회와 캐시 의도로 교체한다
export const dynamic = 'force-static'

export default function Home() {
  return <p className="mx-auto max-w-page px-gutter py-16 text-mute">요약 피드를 준비 중입니다.</p>
}
