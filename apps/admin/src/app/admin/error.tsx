'use client'

/**
 * 관리자 영역의 예상하지 못한 예외. 오류 내용(message·stack)은 화면에 싣지 않고(서버 로그의 digest로 추적),
 * 다시 시도로 이 영역을 다시 불러온다. 예상된 실패는 각 화면이 고정 문구로 보여 준다
 */
export default function AdminError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex flex-1 flex-col items-start gap-4 p-8">
      <p role="alert" className="text-sm text-red-600">
        관리자 화면을 표시하지 못했습니다.
      </p>
      <button
        type="button"
        onClick={() => retry()}
        className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700"
      >
        다시 시도
      </button>
    </main>
  )
}
