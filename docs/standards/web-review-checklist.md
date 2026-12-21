# 웹 검수 체크리스트 (apps/web·apps/admin)

두 Next 앱(공개 `apps/web`, 관리자 `apps/admin`)과 공용 패키지 `packages/web-shared`의 기준 diff(`git diff <기준>` + 신규 파일 전체)에 아래 항목을 Pass/Fail로 적용한다. 규칙의 근거는 [`web-structure.md`](./web-structure.md)이고, 앱별 차이는 그 문서 §1.2다. 항목 번호 옆 괄호가 규칙 ID다.

- **판정**: 필수 항목이 하나라도 Fail이면 `CHANGES_REQUESTED`다. Fail에는 파일 위치와 증거(명령·출력, 시험 이름, 파일:줄)를 적는다.
- **조건부 항목**: 해당 변경이 없고 diff에 위반이 없으면 Pass로 기록한다.
- **기존 부채**: 이번 diff가 만들거나 키우지 않은 기존 위반은 판정에 넣지 않고 "기존 부채"에 따로 적는다.
- **근거 의무(P1)**: [백엔드 검수 체크리스트 머리말](./backend-review-checklist.md)의 "근거 의무(대칭)"를 적용한다.

재현 명령은 마지막 절에 모았다. 검색 출력은 검토 후보이고, 기준 diff로 추가하거나 악화한 실제 위반만 Fail로 기록한다.

## A. 실행 검증 (필수)

| #   | 항목                                                                                                        | 증거                    |
| --- | ----------------------------------------------------------------------------------------------------------- | ----------------------- |
| A1  | 웹 코드 변경은 바뀐 앱의 `npm run verify:web`·`npm run verify:admin`으로 검증한다(공용 패키지 변경은 둘 다) | 마지막 출력과 종료 코드 |
| A2  | 공용 코드 변경은 영향 범위에 맞는 기존 검증 명령을 실행한다                                                 | 실행한 명령과 종료 코드 |
| A3  | 문서 전용 변경은 문서·링크·재현 절차를 확인한다                                                             | 확인한 링크·명령        |
| A4  | (WT3) 시험 도구 추가는 별도 승인을 받는다                                                                   | 명령 A4(변경 범위 확인) |

## B. 구조 (필수)

| #   | 반려 항목                                              | 증거                                            |
| --- | ------------------------------------------------------ | ----------------------------------------------- |
| B1  | (W1) 라우트 파일이 조립 밖의 일을 함                   | 명령 B1, diff 검토                              |
| B2  | (W2) feature 폴더 역할·파일 형식·명명·지시어 위치 위반 | 명령 B2, 아키텍처 테스트                        |
| B3  | (W3) 책임 기준과 맞지 않는 분리·통합                   | 파일:줄과 분리 기준                             |
| B4  | (W4) 금지 import, 승격 누락, 금지된 공용 형태          | 아키텍처 테스트 B-6, 명령 B4, 두 위치의 파일:줄 |

- B1: `page.tsx`·`layout.tsx`의 default·Next 규약 밖 export, 보조 컴포넌트·함수 선언, 기능 데이터 목록 렌더링 직접 구현, 직접 `fetch`. 레이아웃 고유의 고정 내비게이션·셸은 허용한다.
- B2: `features/<f>/` 아래 `api/`·`model/`·`components/`·`hooks/`·`types.ts` 밖의 것, `components/`의 `.tsx` 아닌 파일, 같은 이름의 `.tsx`/`.ts` 짝, `features/` 아래 `index.ts` 배럴, 파일·훅 명명, import 뒤의 지시어.
- B3: 한 곳에서만 쓰는 상태 없는 전달 래퍼, 분리 기준(독립 흐름, `'use client'` 영역, 다른 파일이 씀, 단독 분기 시험)에 해당하는데 한 파일에 섞음.
- B4: `features/A → features/B`, `components`·`lib` → `features` import, 두 번째 위치에 생긴 같은 구조를 승격하지 않음, 사용처 1곳 공용 모듈, 쓰지 않는 `variant`·`size`·`as` prop, className만 넘기는 래퍼, 기능 용어를 아는 `src/components/`, CSS-in-JS.

## C. 서버·클라이언트 경계 (필수)

| #   | 반려 항목                                          | 증거                                                |
| --- | -------------------------------------------------- | --------------------------------------------------- |
| C1  | (W5) `'use client'` 범위·경계 props·함수 prop 위반 | `'use client'` 파일:줄과 그 파일이 쓰는 훅·이벤트   |
| C2  | (W6) 서버 전용 모듈의 `import 'server-only'` 누락  | 명령 C2, 명령 A4                                    |
| C3  | (W6) 클라이언트 그래프·env 위치·앱 분리 위반       | 아키텍처 테스트, 명령 C3, 변경분의 실제 import 경로 |

- C1: 훅·이벤트·브라우저 API를 직접 쓰지 않는 파일의 `'use client'`, 렌더에 쓰지 않는 필드를 경계 너머로 넘김, 서버→클라이언트 함수 prop이 Server Function이 아니거나 이름이 `action`·`*Action`이 아님. 클라이언트끼리의 `onX` 콜백은 대상이 아니다.
- C2: 두 앱의 `features/*/api/**`·`lib/*api-client.ts`·`lib/server-logger.ts`·`packages/web-shared`의 서버 전용 모듈(`api-client`·`server-logger`·`request-error-log`)에 `import 'server-only'`가 없음, `server-only` 패키지 추가.
- C3: 클라이언트 진입점에서 런타임 import·재export를 따라가(공용 패키지 `@aitube/web-shared/*`는 패키지 소스로 이어서) 서버 전용 API 모듈·전송 클라이언트·공용 패키지 서버 전용 모듈·`next/headers`에 도달함. 타입 전용 import는 제외하고, 모듈 수준 `'use server'` 파일의 Server Function 참조에서는 탐색을 멈춘다. `process.env`를 `lib/`·`features/*/api/` 밖에서 읽음(예외: `instrumentation.ts`의 `process.env.NEXT_RUNTIME` 접근만, 그 파일의 다른 env 읽기는 Fail, 공용 패키지 `packages/web-shared/src`는 `api-client.ts`의 `process.env.API_BASE_URL`만, 다른 파일·변수는 Fail). 공개 앱 `apps/web`에 관리자 라우트(`app/admin`)·관리자 feature·`lib/admin-*`를 둠, 두 앱 사이 import(공유는 `@aitube/web-shared`로만), 공용 패키지에 관리자 전용 값(문구 등)을 둠(공개 빌드에 실린다). W6의 정적 검사가 구현되기 전에는 변경분의 실제 import 경로를 증거로 적는다.

## D. 데이터 (필수)

| #   | 반려 항목                                       | 증거                                           |
| --- | ----------------------------------------------- | ---------------------------------------------- |
| D1  | (W7) 전송 클라이언트 책임 위반                  | 명령 D1, diff 검토                             |
| D2  | (W8) 응답 재검사, 신뢰 경계·보안 싱크 검사 누락 | 재검사 파일:줄과 앞선 단언 위치 / 싱크 파일:줄 |
| D3  | (W9) 결과 모양 위반                             | 타입 선언 파일:줄, 명령 D3                     |
| D4  | (W10) 캐시 의도 위치 위반                       | 명령 D4, diff 검토                             |

- D1: feature `api/`가 전송 클라이언트를 거치지 않고 `fetch`, 기준 URL·Bearer·401·연결 실패·비-JSON 처리를 반복, 관리자 api 함수의 `token`이 필수가 아님, `fetchImpl`·`baseUrl` 주입, 전송 헬퍼가 엔드포인트·기능 타입을 앎.
- D2: 전송 클라이언트 밖에서 우리 api 응답 필드를 다시 검사함. 신뢰 경계 입력(FormData·URL·액션 인자)이나 보안 싱크(쿠키 쓰기·경로 세그먼트·`href`·`src`·`redirect` 대상) 직전 검사가 없음.
- D3: `ApiResult<T>` 밖의 결과 모양, feature `api/`가 결과를 재포장, `data` 이름, 정의 밖의 `failure` 값, 폼 상태에 도메인 필드 밖의 것.
- D4: 관리자 전송의 `no-store` 누락, 관리자 page·layout의 새 `force-dynamic`, 공개 page의 캐시 의도·갱신 반영 경로 누락, `'use cache'`, 독립 서버 조회를 순차 await.

## E. 변이·상태 UI (필수)

| #   | 반려 항목                               | 증거                  |
| --- | --------------------------------------- | --------------------- |
| E1  | (W11) Server Action 순서·위치·범위 위반 | 액션 파일:줄, 명령 E1 |
| E2  | (W12) 상태 구분 표시 위반               | 파일:줄               |

- E1: 보호된 변이가 순서(세션 → 입력 → api → 401 `redirect`/성공 `revalidatePath` → 직렬화 상태)를 어김, api 업무 규칙 재검사, `redirect`를 갱신 전에 부르거나 catch로 삼킴, 액션 위치 위반, 형제 라우트 `actions.ts` import. 읽기 전용 액션은 사용자가 펼칠 때만 필요한 한 건 조회인지와 이유 주석을 함께 확인한다. 로그인 액션은 W11의 예외 흐름으로 판정한다.
- E2: 예상된 실패·빈 결과를 고정 문구로 보여 주지 않음, 연결 실패와 상태 오류 제목이 같음, 확인된 부재에 `notFound()` 없음, `error.tsx`가 `error.message`·stack을 노출하거나 `retry`가 없음, await를 감싸지 않는 `loading.tsx`·`Suspense`, 보호 경로의 세션 확인을 레이아웃에만 둠.

## F. 코드 스타일 (필수)

[백엔드 체크리스트 F절](./backend-review-checklist.md#f-코드-스타일-필수)을 그대로 쓴다. 규칙은 [`code-style.md`](./code-style.md)다.

## G. 표현 (필수)

| #   | 반려 항목                        | 증거             |
| --- | -------------------------------- | ---------------- |
| G1  | (W13) 스타일 위치 위반           | 파일:줄          |
| G2  | (W14) 접근성 최소선 누락         | 파일:줄          |
| G3  | (W15) 외부 콘텐츠·공개 화면 위반 | 명령 G3, 파일:줄 |

- G1: Tailwind 클래스는 JSX에 두고 상태 스타일은 `aria-*`·`disabled:` 변형을 우선한다. 전역 CSS가 앱 전체에 적용되는 기본 스타일인지와 루트에서 로드되는지 확인한다.
- G2: 보이는 `label` 없는 입력(hidden 제외), `fieldset`·`legend` 없는 라디오 묶음, `type` 없는 `button`, `button`·`a` 밖의 클릭 동작, 결과 문구의 `role` 없음, 현재 항목의 `aria-current`가 실제 경로 또는 단계와 일치하지 않음, 이름 없는 복수 `nav`, `alt` 없는 `img`.
- G3: 외부 텍스트의 `dangerouslySetInnerHTML`, `iframe`의 `title`·인코딩한 id·`referrerPolicy`·비율이나 크기 누락, 공개 페이지 메타데이터 없음, 한 세그먼트에서 `metadata`와 `generateMetadata`를 함께 export.

## H. 시험 (필수)

공통 규칙 T1~T4는 [백엔드 체크리스트 E4~E7](./backend-review-checklist.md#e-코드-간결성시험-필수)로 판정하고, 웹 고유 항목은 아래로 판정한다.

| #   | 반려 항목                            | 증거                               |
| --- | ------------------------------------ | ---------------------------------- |
| H1  | (WT1) 관찰 층 위반                   | 중복 시험 이름과 하위 층 시험 이름 |
| H2  | (WT2) 렌더 시험 범위·단정 위반       | 시험 이름과 단정 줄, 명령 H2       |
| H3  | (WT3) 소켓 서버, 수동 검수 기록 누락 | 명령 H3, 보고서의 수동 검수 기록   |

- H1: 같은 분기를 가장 낮은 관찰 층 밖에서 다시 망라함(예: 전송 공통 실패를 엔드포인트마다 반복). 액션 시험이 인증·갱신 배선과 반환값의 토큰 미포함을 확인하지 않음.
- H2: 마크업에서만 관찰되지 않는 분기의 렌더 시험, async 컴포넌트 직접 await, 속성 순서 정규식, Tailwind 클래스·장식 문자 단정.
- H3: 단위 시험의 소켓 서버, 브라우저가 필요한 효과(키보드, 재시도 뒤 목록 반영)에 수동 검수 기록이 없음.

## I. 공통 코드 규칙 (필수)

이번 diff가 만든 위반만 Fail이다.

- G1·G2: [백엔드 체크리스트 E1](./backend-review-checklist.md#e-코드-간결성시험-필수)
- G3: 웹에서는 "api가 최종 판정하는 업무 규칙을 다시 검사하지 않는다"로 읽고, 이 체크리스트 E1의 업무 규칙 재검사 여부로 판정한다.
- G4: [백엔드 체크리스트 E3](./backend-review-checklist.md#e-코드-간결성시험-필수)
- G5: [백엔드 구조 §3.2](./backend-structure.md#32-코드-규칙-검증불변식실패-처리주석)의 G5

## 재현 명령

저장소 루트에서 실행한다. `BASE`는 실제 기준 커밋으로 바꾼다(`3b3b91a`는 예시). 블록 전체를 그대로 붙여 실행할 수 있다.

- 출력은 검토 후보다. 각 후보가 기준 diff(신규 파일 포함)로 추가되거나 악화된 것인지 확인하고, 그런 위반만 Fail로 기록한다. 나머지는 기존 부채다.
- grep의 exit 1은 일치 없음이고, 2 이상은 명령 오류다. 블록의 마지막 exit 코드는 판정에 쓰지 않는다.

`W`는 검수할 앱의 `src`다. 두 앱이 모두 바뀌었으면 `W=apps/admin/src`로 바꿔 `# B1`부터 한 번 더 실행한다(`T`도 같은 앱의 `test`로).

```sh
BASE=3b3b91a
W=apps/web/src
T=apps/web/test
# 범위: 기준 diff의 변경 파일과 신규(미추적) 파일
git diff --name-only "$BASE" -- apps/web apps/admin packages/web-shared
git ls-files --others --exclude-standard -- apps/web apps/admin packages/web-shared
# A4 의존성·잠금 파일·버전(변경 범위 확인, 시험 도구 추가 여부)
git diff --stat "$BASE" -- package-lock.json package.json apps/web/package.json apps/admin/package.json packages/web-shared/package.json
# C3 앱 분리: 공개 앱의 관리자 라우트·feature·세션 모듈, 두 앱 사이 import
find -E apps/web/src \( -path '*/app/admin' -o -path '*/lib/admin-*' -o -regex '.*/features/(admin-auth|catalog|discovery|pipeline|quota)' \) -print
grep -rnE "from '[./]*/(admin|web)/src/|@aitube/(admin|web)'" apps/web/src apps/admin/src
# B1 라우트의 규약 밖 export, 보조 함수·컴포넌트 선언, 직접 fetch
ROUTES=$(find "$W/app" -name page.tsx -o -name layout.tsx)
grep -nE '^export ' $ROUTES | grep -vE 'export default |export (const|async function|function) (metadata|generateMetadata|dynamic|revalidate|viewport|generateStaticParams)\b'
grep -nE '^(async )?function |^const [A-Za-z]+ = \(' $ROUTES
grep -nE '\bfetch\(' $ROUTES
# B2 components/의 .tsx 아닌 파일, features/ 아래 배럴
find "$W/features" -path '*/components/*' -type f ! -name '*.tsx'
find "$W/features" -name index.ts
# B4 CSS-in-JS
grep -rnE "from '(styled-components|@emotion/[a-z-]+)'" "$W"
# C2 server-only 누락
for f in $(find "$W/features" -path '*/api/*' -name '*.ts') $(find "$W/lib" -name '*api-client.ts') "$W/lib/server-logger.ts" packages/web-shared/src/{api-client,server-logger,request-error-log}.ts; do grep -q "^import 'server-only'" "$f" || echo "$f"; done
# C3 process.env 위치(instrumentation.ts는 변수명이 끝나는 process.env.NEXT_RUNTIME 접근만 지우고 남은 env 읽기를 본다. NEXT_RUNTIME_X는 후보)
grep -rn 'process\.env' "$W" | grep -vE "^$W/(lib/|features/[a-z0-9-]+/api/)" | sed -E "\#^$W/instrumentation\.ts:#s/process\.env\.NEXT_RUNTIME([^A-Za-z0-9_\$]|\$)/\1/g" | grep 'process\.env'
# C3 공용 패키지 env(api-client.ts의 변수명이 끝나는 process.env.API_BASE_URL 접근만 지우고 남은 env 읽기를 본다)
grep -rn 'process\.env' packages/web-shared/src | sed -E "\#^packages/web-shared/src/api-client\.ts:#s/process\.env\.API_BASE_URL([^A-Za-z0-9_\$]|\$)/\1/g" | grep 'process\.env'
# D1 feature api의 직접 fetch·주입 옵션
grep -rnE '\bfetch\(|fetchImpl|baseUrl\?' "$W"/features/*/api
# D3 data 이름(결과·상태 타입의 data 필드인지 확인)
grep -rnE '\bdata[?]?:' "$W/lib" "$W"/features/*/api
# D4 관리자 force-dynamic 선언(주석 제외), use cache
grep -rnE "^export const dynamic = 'force-dynamic'" apps/admin/src/app/admin
grep -rnE "^[[:space:]]*'use cache'" "$W"
# E1 다른 라우트의 actions import(같은 폴더 ./actions와 features/*/api/*-actions는 걸리지 않음)
grep -rnE "from '(\.\.?/[^']*/|@/app/[^']*/)actions'" "$W/app"
# G3 dangerouslySetInnerHTML
grep -rn 'dangerouslySetInnerHTML' "$W"
# H2 렌더 시험의 Tailwind 클래스·속성 순서 단정
grep -rnE 'class(Name)?=|toMatch\(/<' "$T"
# H3 소켓 서버
grep -rnE '\.listen\(|createServer\(' "$T"
```

## 보고 형식

```text
판정: APPROVED | CHANGES_REQUESTED
기준: <커밋>, 범위: git diff --stat <커밋> + 신규 파일 N개
A1 Pass — verify:web exit 0 (web N) / verify:admin exit 0 (admin N)
…
C2 Fail — apps/admin/src/…:1  <명령과 출력>
D2 Fail — apps/admin/src/…:40  앞선 단언: apps/admin/src/lib/admin-api-client.ts:18
기존 부채(판정 제외): …
수동 검수 기록(WT3): …
```
