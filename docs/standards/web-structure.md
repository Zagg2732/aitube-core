# 웹 구조 표준 (apps/web·apps/admin)

이 문서는 두 Next.js App Router 앱, 공개 앱 `apps/web`(`@aitube/web`)과 관리자 앱 `apps/admin`(`@aitube/admin`)에 **공통으로 적용하는** 구조·경계·데이터·변이·표현·시험 규칙의 **정본**이다. 코더와 검수자 모두 이 문서를 따른다. 앱별 차이는 [§1.2](#12-앱별-차이)에만 적고, 그 밖의 규칙에서 "앱"은 두 앱 각각을 뜻한다.

- 요약: [`apps/web/AGENTS.md`](../../apps/web/AGENTS.md), [`apps/admin/AGENTS.md`](../../apps/admin/AGENTS.md)
- 검수 게이트: [`web-review-checklist.md`](./web-review-checklist.md)
- 코드 스타일(가독성·선언 순서·코드 안 명명, 모든 앱 공용): [`code-style.md`](./code-style.md)
- 자동 강제: 검사 로직 `packages/web-shared/testing/web-architecture.ts` 한 곳, 실제 트리 검사는 앱마다 `apps/<앱>/test/unit/architecture.test.ts`, 합성 위반 사례는 `packages/web-shared/test/web-architecture.test.ts`
- 공용 웹 패키지: `packages/web-shared`(`@aitube/web-shared`, [§1.1](#11-공용-웹-패키지-aitubeweb-shared))
- Next API 근거: 설치본 `node_modules/next/dist/docs/`. 버전 차이가 있으니 학습 기억 대신 이 문서를 읽는다.

규칙을 바꾸면 영향을 받는 체크리스트 항목과 아키텍처 검사를 확인한다.

## 0. 공통 규칙 (api와 같음)

백엔드 구조 표준의 다음 규칙을 웹에도 그대로 적용한다. 여기에 다시 쓰지 않는다.

- [§3.2](./backend-structure.md#32-코드-규칙-검증불변식실패-처리주석) G1·G2·G4·G5. G3은 웹에서 "api가 최종 판정하는 업무 규칙을 웹에서 다시 검사하지 않는다"로 읽는다.
- [§9](./backend-structure.md#9-테스트) T1~T4.
- 검수 근거 의무 P1: [백엔드 검수 체크리스트 머리말](./backend-review-checklist.md)의 "근거 의무(대칭)".

## 1. 폴더 구조

```text
apps/<web|admin>/
├── src/
│   ├── app/                              # 라우트: 조립만(W1)
│   │   ├── layout.tsx · page.tsx · globals.css
│   │   ├── (public)/                     # web: 공개 화면
│   │   └── admin/                        # admin: 관리자 화면(URL /admin/*)
│   │       ├── login/{page.tsx,actions.ts}
│   │       └── (protected)/
│   │           ├── layout.tsx
│   │           └── discovery/
│   │               ├── page.tsx · actions.ts      # actions.ts: 이 라우트 전용 액션
│   │               └── error.tsx · loading.tsx    # 필요한 영역에만(W12)
│   ├── features/
│   │   └── <f>/                          # kebab-case 기능
│   │       ├── api/                      # 서버 전용 HTTP 호출('server-only'), 공유 액션 <대상>-actions.ts
│   │       ├── model/                    # React·fetch·env 없는 순수 .ts
│   │       ├── components/               # .tsx만, PascalCase 대표 export 1개
│   │       ├── hooks/                    # useX
│   │       └── types.ts
│   ├── components/                       # 도메인 용어 없는 공용 UI(두 번째 사용처에서 승격)
│   ├── instrumentation.ts                # Next 계측: 기동 줄·onRequestError(§8)
│   └── lib/                              # 도메인 무관 로직, 전송 클라이언트
│       ├── admin-api-client.ts           # admin: 관리자 전송(Bearer, no-store)
│       ├── admin-session.ts              # admin: 세션 쿠키 이름·토큰 읽기
│       ├── api-client.ts                 # 공용 전송 핵심을 이 앱 로거에 묶음(토큰 없음)
│       └── server-logger.ts              # 이 앱 서버 루트 로거(service.name만 정함, §8)
└── test/unit/                            # src 구조를 따라 평탄화, architecture.test.ts
```

### 1.1 공용 웹 패키지 `@aitube/web-shared`

```text
packages/web-shared/
├── src/
│   ├── api-client.ts                     # 전송 핵심: 기준 URL·fetch·시간 초과·ApiResult·api 호출 실패 로그('server-only')
│   ├── server-logger.ts                  # 서버 로그 형식(pino)의 유일한 위치, service.name은 앱이 넘김('server-only', §8)
│   ├── request-error-log.ts              # onRequestError 필드 매핑('server-only', §8)
│   ├── http-status.ts                    # 분기하는 API 상태 코드 이름 상수
│   ├── components/FailureAlert.tsx       # 조회 실패 안내(공통 제목만, 앱별 401 제목은 앱이 넘김)
│   └── tokens.css                        # 공용 디자인 토큰 + 이 패키지 클래스 스캔(@source)
├── testing/web-architecture.ts           # 두 앱 공용 구조 검사(시험 전용, W6). 앱 src에서 import하지 않는다
└── test/                                 # 패키지 모듈 시험(src 구조를 따름)·구조 검사 합성 사례
```

- **두 웹 앱(공개·관리자)이 함께 쓰거나 둘 다 가져야 하는 것만 둔다.** 한 앱만 쓰는 모듈은 그 앱의 `src/lib`·`src/components`에 둔다.
- 도메인 용어(채널·영상·잡 같은 feature 개념)와 엔드포인트·기능 타입을 모른다. `features/`를 import하지 않는다.
- `@aitube/contracts`처럼 빌드 산출물 없이 TS·TSX·CSS 소스를 export한다. 웹 앱은 `next.config.ts`의 `transpilePackages`로 함께 컴파일한다.
- 루트 배럴 없이 모듈마다 하위 경로로 export한다(예: `@aitube/web-shared/server-logger`). 서버 전용 모듈(`api-client`·`server-logger`·`request-error-log`)은 `import 'server-only'`를 두고, 클라이언트에서도 쓰는 모듈(`http-status`·`components/*`)과 한 진입점에 섞지 않는다.
- 상태를 갖지 않는다. 로거·전송 함수처럼 앱마다 값이 다른 것은 팩터리로 내보내고, 앱의 `src/lib`가 한 번 만들어 쓴다(`createServerLogger(service.name)`, `createApiClient(logger)`).
- 앱 `globals.css`는 `@import "tailwindcss"` 다음에 `@import "@aitube/web-shared/tokens.css"`를 둔다. 앱 하나만 쓰는 토큰·스타일은 그 앱 `globals.css`에 남긴다.
- 시험은 `packages/web-shared/test/`에 두고 루트 `verify`·`verify:web`·`verify:admin`이 패키지 `typecheck`·`test`를 실행한다.
- `testing/`은 시험 전용 하위 경로(`@aitube/web-shared/testing/web-architecture`)다. 이미지에는 `src`만 들어가고(Dockerfile COPY), 앱 `src`는 이 경로를 import하지 않는다.

### 1.2 앱별 차이

두 앱은 같은 폴더 구조·규칙을 따르고, 아래만 다르다. 두 앱 사이에는 import가 없다(공유는 §1.1 패키지로만).

| 항목           | 공개 앱 `apps/web`                                                        | 관리자 앱 `apps/admin`                                                                             |
| -------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 라우트         | `app/(public)/**`. 관리자 전용 라우트·feature·세션 모듈이 없다(소스 분리) | `app/admin/**`(URL `/admin/*`, 세션 쿠키 `Path=/admin`). `app/page.tsx`는 `/admin/review`로 보낸다 |
| feature        | `public-video`·`search`·`theme`                                           | `admin-auth`·`catalog`·`discovery`·`pipeline`·`quota`                                              |
| 전송           | `lib/api-client.ts`만(토큰 없음)                                          | `lib/api-client.ts`(로그인 호출) + `lib/admin-api-client.ts`(Bearer·`no-store`·401)                |
| 스타일         | 공개 전용 테마(`data-theme`, `theme-dark` 변형, 공개 디자인 토큰)         | Tailwind 기본 팔레트, OS 설정 `dark:`                                                              |
| `service.name` | `aitube-web`                                                              | `aitube-admin`                                                                                     |
| 개발 포트      | 3000                                                                      | 3002                                                                                               |

공개 앱에 `public/` 파일·`app/` 아이콘 파일(`icon.*`·`apple-icon.*` 등)·새 라우트를 더하면 `infra/Caddyfile`의 `@public` 허용 목록(정확한 경로)도 함께 고친다. 빠지면 운영에서 404다. 관리자 앱은 tailnet 전용이라 Caddy를 거치지 않는다.

## 2. 구조

- **W1. 라우트는 조립만 한다.** `app/**/{page,layout}.tsx`에는 default export와 Next 규약 export(예: `metadata`·`generateMetadata`·`dynamic`·`revalidate`·`viewport` 등)만 둔다. 하는 일은 URL·파라미터 해석, 토큰 읽기, feature `api/` 호출, feature 컴포넌트 조립이다.
  - Fail: 라우트에 보조 컴포넌트·함수를 선언함, 기능 데이터의 목록 렌더링을 직접 구현함, `fetch`를 직접 호출함.
  - 허용: 레이아웃 고유의 고정 내비게이션·셸을 반복 렌더하는 것.
- **W2. feature 폴더는 역할로 나눈다.** `features/<f>/` 아래에는 다음만 둔다.
  - `api/`: 서버 전용 HTTP 호출과, 여러 라우트가 공유하는 `'use server'` 액션
  - `model/`: React·fetch·env가 없는 순수 `.ts`(파서·라벨·필터·href·표시 형식)
  - `components/`: `.tsx`만
  - `hooks/`, `types.ts`
  - 같은 이름의 `.tsx`/`.ts` 짝과 `index.ts` 배럴은 금지한다. 컴포넌트 파일은 PascalCase에 대표 export 1개이고, 그 밖의 파일은 kebab-case, 훅은 `useX`다. 지시어(`'use client'`·`'use server'`)는 import보다 먼저 쓴다.
- **W3. 분리 기준은 줄 수가 아니라 책임이다.** 다음 중 하나에 해당하면 나눈다.
  - 독립적으로 바뀌는 두 흐름
  - `'use client'`가 필요한 영역
  - 다른 파일이 쓰는 영역
  - 단독으로 분기 시험할 대상

  해당하지 않는, 한 곳에서만 쓰는 상태 없는 전달 래퍼는 Fail이다.
- **W4. 공유와 승격.** `features/A → features/B`와 `components|lib → features` import는 금지한다(B-6). 같은 요소 구조·역할(UI 의미·접근성 계약)이 **두 번째 위치에 생기면** 가장 낮은 공통 소유자로 뽑는다.
  - 같은 feature 안에서 생기면 그 feature의 `components/`
  - 두 feature 이상이 쓰고 도메인 용어가 없으면 `src/components/`
  - 도메인 비의존 로직도 같은 기준으로 `src/lib/`로 올린다.
  - 두 웹 앱이 함께 가져야 하는 도메인 비의존 모듈·컴포넌트·토큰은 `packages/web-shared`(§1.1)로 올린다.
  - 금지: 사용처가 1곳인 공용 모듈, 지금 쓰지 않는 `variant`·`size`·`as` prop, className만 넘기는 래퍼, 기능 용어를 아는 `src/components/`, CSS-in-JS.

## 3. 서버·클라이언트 경계와 비밀

- **W5. 서버 컴포넌트가 기본이다.** `'use client'`는 훅·이벤트·브라우저 API를 직접 쓰는 가장 작은 잎에만 붙인다. 경계를 넘는 props는 렌더에 쓰는 직렬화 가능한 필드로 좁힌다. 서버 컴포넌트가 클라이언트 컴포넌트에 넘기는 함수 prop은 Server Function뿐이고, 이름은 `action`·`*Action`이다. 클라이언트 컴포넌트끼리 주고받는 콜백(`onX`)은 이 규칙의 대상이 아니다.
- **W6. 서버 전용 모듈은 정적으로 막는다.**
  - `features/*/api/**`, `lib/*api-client.ts`, `lib/server-logger.ts`와 공용 패키지의 서버 전용 모듈(§1.1)에는 `import 'server-only'`를 둔다. 패키지는 추가하지 않는다(Next 내장 처리). Vitest에서 해석되지 않으면 `vitest.config.ts`에 빈 모듈 alias 한 줄을 둔다.
  - 앱마다 `architecture.test.ts`가 공용 검사(`@aitube/web-shared/testing/web-architecture`)로 다음을 검사한다. 검사 입력은 그 앱의 `src`와 공용 패키지 소스 `packages/web-shared/src`이고, `@aitube/web-shared/<하위 경로>` import는 패키지 `package.json`의 `exports`대로 패키지 소스 파일로 해석해 탐색을 잇는다.
    1. 클라이언트 진입점(`'use client'` 파일)에서 런타임 import·재export를 따라간다. 타입 전용 import는 제외하고, 모듈 수준 `'use server'` 파일의 Server Function 참조에서는 탐색을 멈춘다. 그 외 경로에서 서버 전용 API 모듈(`features/*/api/**`)·전송 클라이언트(`lib/*api-client.ts`)·공용 패키지 서버 전용 모듈(`packages/web-shared/src/{api-client,server-logger,request-error-log}.ts`, 공용 컴포넌트를 거친 전이 도달 포함)·`next/headers`에 도달하면 Fail이다.
    2. `process.env`는 `lib/`과 `features/*/api/`에서만 읽는다. 예외: `instrumentation.ts`의 `process.env.NEXT_RUNTIME` 접근만(§8, 그 파일의 다른 env 읽기는 Fail). 공용 패키지에서는 `packages/web-shared/src/api-client.ts`의 `process.env.API_BASE_URL`만 허용한다(다른 파일·다른 변수는 Fail).
  - 관리자 전용 소스(라우트·feature·세션 모듈 `lib/admin-*`·관리자 전용 문구)는 `apps/admin`에만 두고 `apps/web`에 만들지 않는다(§1.2). 공용 패키지(§1.1)는 공개 빌드에도 들어가므로 관리자 전용 값을 두지 않는다(예: 401 제목은 admin `components/FailureAlert.tsx`가 넘김). 공개 빌드에 관리자 코드가 없는지는 소스 분리만으로 보장되지 않으므로 `apps/web/.next`(`server`·`static`) 산출물 검사로 확인한다.

## 4. 데이터

- **W7. 백엔드 호출은 경로를 모르는 전송 클라이언트 하나를 거친다.**
  - 전송 핵심 `@aitube/web-shared/api-client`가 기준 URL, 연결 실패, 비-JSON 응답 처리를 맡는다. 앱의 `lib/api-client.ts`가 이를 앱 로거에 묶고(토큰 없음), admin의 `lib/admin-api-client.ts`가 그 위에 Bearer, `cache: 'no-store'`, 401을 얹는다.
  - feature `api/` 함수에는 경로·메서드·본문, 그리고 그 엔드포인트에만 있는 상태 코드 → 한국어 문구 표만 둔다.
  - 관리자 api 함수는 `token: string`을 필수 인자로 받는다.
  - 시험 전용 `fetchImpl`·`baseUrl` 주입은 두지 않는다. 시험은 `vi.stubGlobal('fetch')`·`vi.stubEnv`로 한다.
  - 전송 헬퍼가 특정 엔드포인트·기능 타입을 알면 Fail이다.
- **W8. 우리 api 응답은 전송 클라이언트 한 곳에서 계약 타입으로 단언하고, 다시 검사하지 않는다.**
  - 런타임 검사는 두 곳에서만 한 번씩 한다.
    - 신뢰 경계 입력: FormData, URL, 액션 인자
    - 보안 싱크 직전: 쿠키에 쓰기, 경로 세그먼트, `href`·`src`, `redirect` 대상
  - 페이지·카드에서 같은 필드를 다시 검사하면 Fail이다.
  - 전제: web·admin과 api는 한 Compose로 같은 커밋에서 함께 배포한다. **배포 단위가 갈라지면 이 규칙을 재검토한다.**
- **W9. 결과 모양은 하나다.**
  - 전송 결과는 `ApiResult<T>`이고, feature `api/` 함수는 이를 그대로 돌려준다. `data`라는 이름은 쓰지 않는다([code-style §3.6](./code-style.md#3-명명품질)).

    ```ts
    type ApiFailure =
      | { failure: 'unauthorized' | 'unreachable' }
      | { failure: 'http'; status: number }

    type ApiResult<T> = { ok: true; body: T } | ({ ok: false; message: string } & ApiFailure)
    ```

  - `failure`는 호출 측이 실제로 갈라 처리하는 것만 구분한다.

    | 값             | 뜻                                                        | 호출 측 처리                                      |
    | -------------- | --------------------------------------------------------- | ------------------------------------------------- |
    | `unauthorized` | 세션 토큰이 없거나 보호 API가 401                         | 로그인으로 `redirect`(W11·W12)                    |
    | `unreachable`  | 연결 실패·시간 초과(응답 없음)                            | "연결 실패" 제목(W12)                             |
    | `http`         | 응답은 왔으나 성공 계약이 아님(비-2xx 상태, 비-JSON 본문) | "상태 오류" 제목, `status`로 404·409 등 고유 처리 |

  - 원인 세부(시간 초과와 연결 거부, 비-JSON과 오류 상태)는 `message`로만 구분한다.
  - 폼 상태는 `{ ok, message }`에 필요한 도메인 필드만 더한다.
- **W10. 캐시 의도는 범위별로 한 곳에 둔다.**
  - 관리자 요청은 전송 클라이언트의 `no-store`로 막는다. 관리자 page·layout에는 `force-dynamic`을 새로 두지 않는다. 토큰을 읽는 `cookies()`가 fetch보다 먼저 불리므로 경로는 이미 동적이다.
  - 공개 page는 리터럴 `revalidate`, `dynamic`, fetch 옵션 중 하나로 캐시 의도와 갱신 반영 경로를 명시한다.
  - `cacheComponents`가 꺼져 있으므로 `'use cache'`를 쓰지 않는다.
  - 서로 독립인 서버 조회는 `Promise.all`로 묶는다.

## 5. 변이·상태 UI

- **W11. Server Action은 얇은 변이 함수다.**
  - 보호된 관리자 변이의 순서: 현재 세션(토큰) 확인 → 요청 조립에 필요한 입력 확인 → api 호출 → 보호 API의 세션 401이면 로그인으로 `redirect`, 성공이면 영향 경로 `revalidatePath` → 직렬화 가능한 상태 반환.
  - 로그인 액션은 예외다. 자격 증명을 확인해 인증 API를 호출하고, 인증 실패를 폼 상태로 반환하며, 성공하면 세션 쿠키를 설정하고 이동한다.
  - api가 판정하는 업무 규칙은 다시 검사하지 않는다. 예상된 실패는 반환값으로 돌려준다. `redirect`는 갱신 뒤에 부르고 catch로 삼키지 않는다.
  - 위치: 한 라우트 전용은 라우트 옆 `actions.ts`, 여러 라우트가 공유하면 `features/<f>/api/<대상>-actions.ts`. 형제 라우트의 `actions.ts` import는 금지한다.
  - 읽기 전용 액션은 사용자가 펼칠 때만 필요한 한 건 조회에 한해, 이유를 주석으로 적고 쓴다.
- **W12. 상태를 구분해 보여 준다.**
  - 예상된 실패와 빈 결과는 그 자리에 고정 한국어 문구로 보여 준다. 오류 제목은 실제 원인(연결 실패와 상태 오류)을 구분한다.
  - 확인된 부재는 `notFound()`로 처리한다.
  - 예상하지 못한 예외는 영역별 `error.tsx`가 맡는다(`retry`, `error.message`·stack 미노출).
  - 대기는 실제 await를 감싸는 `loading.tsx`·`Suspense`로 처리한다.
  - 보호된 관리자 읽기·변이는 각 page·액션의 세션 확인과 보호 API 401이 맡는다(로그인 경로 제외). 레이아웃 확인은 화면 틀 표시용일 뿐이다.

## 6. 표현

- **W13. 스타일.** Tailwind 클래스는 JSX에 직접 쓰고, 상태 스타일은 `aria-*`·`disabled:` 변형을 우선한다. 전역 CSS는 앱 전체에 적용되는 기본 스타일에 한정하고 루트에서 로드한다. 두 앱 공용 토큰은 `@aitube/web-shared/tokens.css`에서 가져온다(§1.1).
- **W14. 접근성 최소선.**
  - 입력(hidden 제외)에는 보이는 `label`을 단다. 라디오 묶음에는 `fieldset`·`legend`를 쓴다.
  - `button`에는 `type`을 명시한다. 클릭 동작은 `button`·`a`에만 둔다.
  - 결과 문구에는 `role="status"`·`role="alert"`를 쓴다.
  - 현재 항목에는 실제 경로에 맞는 `aria-current`를 쓴다. `nav`가 2개 이상이면 각각 `aria-label`을 단다.
  - `img`에는 `alt`를 단다.
- **W15. 외부 콘텐츠와 공개 화면.**
  - 외부 텍스트(제목·설명·전사·요약)에 `dangerouslySetInnerHTML`을 쓰지 않는다.
  - `iframe`에는 `title`, 인코딩한 id, `referrerPolicy`, 비율(`aspect-video`)이나 크기를 둔다.
  - 공개 페이지는 내용을 설명하는 메타데이터를 제공한다. 같은 라우트 세그먼트에서 고정 값은 `metadata`, 데이터에 따라 바뀌는 값은 `generateMetadata`를 쓰며 둘 중 하나만 export한다.
  - `youtube-nocookie`·facade·타임스탬프 정규화·고지 문구는 D3 명세에서 정한다.

## 7. 시험

- **WT1. 가장 낮은 관찰 층 한 곳에서만 시험한다.**

  | 층                     | 본다                                 |
  | ---------------------- | ------------------------------------ |
  | `model/`               | 분기 망라                            |
  | 전송 클라이언트        | 공통 실패 한 번                      |
  | 엔드포인트 함수        | 경로와 그 엔드포인트 고유 상태       |
  | 액션                   | 인증·갱신 배선, 반환값에 토큰이 없음 |
  | `architecture.test.ts` | 정적 경계                            |

- **WT2. 렌더 시험은 마크업에서만 관찰되는 분기에 한해 둔다.** 예: 조작 요소 표시·숨김, 토큰·개인정보 미표시, 필수 문구, 접근 이름·역할.
  - 동기 컴포넌트에 `renderToStaticMarkup`을 쓰고, 텍스트와 이름 있는 속성으로 단정한다.
  - 금지: async 컴포넌트 직접 await, 속성 순서 정규식, Tailwind 클래스·장식 문자 단정.
- **WT3. 단위 시험은 소켓 서버를 띄우지 않는다.** 브라우저가 필요한 효과(키보드, 재시도 뒤 목록 반영)는 수동 검수 기록으로 남긴다. 시험 도구 추가는 별도 승인을 받는다.

## 8. 서버 로그

- **위치**: 형식은 `@aitube/web-shared/server-logger` 한 곳(`'server-only'`, pino). 앱은 `lib/server-logger.ts`에서 `service.name`만 정해 루트 로거를 하나 만든다(web `aitube-web`, admin `aitube-admin`). api·worker와 같은 형식이다([백엔드 §6.1](./backend-structure.md#61-로그)): 동기 stdout 한 줄 JSON, `level` 글자, `time` ISO 8601 UTC, base는 `service.name`만, 레벨 info 고정, 필드 이름은 OpenTelemetry semantic conventions.
- **진입점**: `instrumentation.ts`가 `NEXT_RUNTIME === 'nodejs'`일 때만 로거를 동적 import한다. `register()`는 기동 info 한 줄(설정값·URL 없음), `onRequestError`는 서버 오류 error 한 줄(`@aitube/web-shared/request-error-log`, 앱 로거를 넘김: `http.request.method`, 쿼리 뗀 `url.path`, `next.route.path`·`next.router.kind`·`next.route.type`, `exception.type`, 프레임(`at …`) 줄만 남긴 `exception.stacktrace`, 있으면 `next.error.digest`). 예외 메시지와 비-Error 값의 원문은 싣지 않는다(Server Action 본문 등 요청 파생 값이 섞일 수 있다).
- **api 호출 실패**: 전송 핵심(`@aitube/web-shared/api-client`, 관리자 호출 포함)만 앱 로거로 남긴다. 응답 없음(`unreachable`·`timeout`·`invalid-base-url`)·본문 읽기 중 끊김(`unreachable`·`timeout`, 받은 상태 포함)·5xx(`http`)·성공 상태의 비-JSON(`invalid-json`)이 error 한 줄이고, 필드는 `http.request.method`, 쿼리 뗀 `url.path`, 받은 상태가 있으면 `http.response.status_code`, `error.type`이다. **4xx는 정상 흐름이라 남기지 않는다**(api 접근 로그가 남김).
- **금지**: 요청·응답 헤더, 쿠키, 관리자 토큰, 본문, 쿼리, API 기준 URL(사용자 정보 포함)을 싣지 않는다. 허용 목록 필드만 싣고, `redact`(`authorization`·`cookie`·`set-cookie`)는 2차 방어다. feature·컴포넌트는 로거를 직접 쓰지 않는다.
