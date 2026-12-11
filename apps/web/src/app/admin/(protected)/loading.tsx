/** 보호 화면 페이지가 API 응답을 기다리는 동안(레이아웃의 사이드바는 그대로 둔다) */
export default function ProtectedAdminLoading() {
  return (
    <p role="status" className="text-sm text-zinc-500">
      불러오는 중…
    </p>
  )
}
