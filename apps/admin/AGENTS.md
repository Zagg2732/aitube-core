<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## 저장소 규칙

- 관리자 앱(`@aitube/admin`)이다. 공개 앱 `apps/web`과 같은 웹 표준을 따르고, 앱별 차이(관리자 세션·Bearer)는 표준 문서에 적혀 있다.
- 구조·경계·데이터·변이·표현·시험 규칙(W1~W15, WT1~WT3)의 정본은 [`docs/standards/web-structure.md`](../../docs/standards/web-structure.md)다.
- 가독성·선언 순서·코드 안 명명은 [`docs/standards/code-style.md`](../../docs/standards/code-style.md)를 따른다.
- 검수는 [`docs/standards/web-review-checklist.md`](../../docs/standards/web-review-checklist.md)를 쓴다.
