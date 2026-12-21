# 코드 스타일 표준 (모든 TS 코드)

이 문서는 `apps/api`·`apps/worker`·`apps/web`·`apps/admin`과 `packages/*`의 TypeScript 코드에 공통으로 적용하는 가독성·선언 순서·명명 규칙의 **정본**이다. 구조·계층·검증 위치는 [`backend-structure.md`](./backend-structure.md)(web·admin은 [`web-structure.md`](./web-structure.md))가 정하고, 이 문서는 그 안에서 코드를 어떻게 쓰는지만 정한다. 두 문서가 겹치면 아래에 적은 예외를 따른다.

- 검수: [`backend-review-checklist.md`](./backend-review-checklist.md) F절. web 검수는 [`web-review-checklist.md`](./web-review-checklist.md) F절이 이 F절을 가리킨다.
- 위반을 보고할 때는 파일:줄과 이 문서의 규칙 번호(예: 2.2)를 적는다.

## 1. 가독성

- **1.1 명시적 코드**: 영리한 축약보다 읽자마자 의도가 보이는 코드를 쓴다.
- **1.2 프레임워크 암묵 동작**: 미들웨어 순서나 내부 플래그처럼 프레임워크의 암묵 동작에 기대는 패턴을 피한다. 피할 수 없으면 이유를 주석으로 남긴다(구조 정본 §3.2 G5의 "왜" 주석).
- **1.3 정규식**: 단순 문자열·URL 판별은 정규식 대신 `startsWith`·`endsWith`·`includes`·`new URL()` 같은 문자열 메서드로 한다. 계약 형식 정의(zod `.regex`, `WORKER_TOKEN_PATTERN` 등)는 예외다. 정규식을 쓸 때는 조건문 안에 인라인으로 쓰지 않고, 의도가 드러나는 이름의 모듈 상수로 분리해 선언한다.
- **1.4 중첩**: 커링(`fn(a)(b)`), 중첩 삼항, 3단계 이상의 조건·콜백 중첩을 쓰지 않는다. 조건 분기는 Early Return으로 평탄화한다.
- **1.5 타입 별칭**: 콜백, 복잡한 유니온, 제네릭 타입을 매개변수에 인라인으로 쓰지 않고 의미 있는 `type` 별칭으로 분리한다.
- **1.6 제네릭**: 실제로 2곳 이상에서 서로 다른 타입으로 쓰이지 않으면 제네릭을 도입하지 않는다.

## 2. 파일 구조·선언 순서

- **2.1 구역 순서**: `import` → 타입(`type`·`interface`) → 모듈 상수(`const`) → 함수·클래스 순서로 쓴다. 함수가 참조하는 상수는 모두 함수보다 위에 두고, 상수와 함수를 번갈아 섞지 않는다.
- **2.2 Top-Down**: `export` 함수를 위에, 보조 헬퍼를 아래에 둔다. 헬퍼는 호이스팅되는 `function` 선언으로 쓰고 화살표 `const` 헬퍼는 쓰지 않는다. 클래스는 public 메서드를 위에, private 메서드를 아래에 둔다. `.tsx`에서는 대표 컴포넌트를 위에, 그 파일 전용 하위 컴포넌트를 아래에 둔다.
- **2.3 지역 변수**: 지역 변수는 함수 상단에 몰아 두지 않고 처음 쓰는 코드 바로 위에 선언한다.

## 3. 명명·품질

- **3.1 함수 동사**: 함수 이름은 구체적인 동사와 목적어로 짓는다. `handle`·`process`·`manage`·`execute`·`do`는 쓰지 않는다. 프레임워크가 정한 이름은 예외다. 예: Nest 수명주기 훅(`onApplicationShutdown` 등), `canActivate`, Next.js 규약 파일의 export. 웹 내부 이벤트 처리 함수의 이름에도 `handle` 금지를 적용한다. React 이벤트 prop 이름(`onX`)은 이 함수 명명 규칙의 적용 대상이 아니다.
- **3.2 접두사와 동작**: 접두사는 실제 동작과 맞춘다.

  | 동작                         | 접두사                       |
  | ---------------------------- | ---------------------------- |
  | 없으면 `null`을 돌려줌       | `find…`                      |
  | 없으면 예외                  | `get…OrThrow`                |
  | boolean을 돌려주는 순수 검사 | `is…`·`has…`·`can…`          |
  | 실패하면 예외                | `validate…`·`assert…`        |
  | 상태 변경                    | `mark…As…`·`save…`·`delete…` |
  - 예외: Controller가 호출하는 Service 공개 메서드 전체(구조 정본 [§3.1](./backend-structure.md#31-controller가-호출하는-service-메서드-이름) 경계)는 §3.1을 따른다. 조회는 `get<Target>`·`get<Target>List`(없으면 404), 상태 변경은 `create`·`update`·`delete`·`approveChannel`처럼 실제 동작을 나타내는 도메인 동사다. 이 경계에서는 위 표 대신 §3.1이 우선하고, Repository·CLI·비공개 메서드에는 위 표를 적용한다.
  - web 관례: `fetch…`·`save…`는 외부 호출에 쓰며 예상 실패를 결과 유니온으로 돌려준다([웹 구조 W9·W11](./web-structure.md)). 문자열·입력을 값으로 바꾸면 `parse…`, 표시 문자열은 `format…`, 링크 경로는 `to…Href`다.
- **3.3 접미사**: 실제 조율 로직이 없으면 `Manager`·`Coordinator`·`Orchestrator`·`Processor`·`Helper` 접미사를 쓰지 않는다.
- **3.4 범용 파일**: `utils.ts`·`helpers.ts`·`common.ts` 같은 범용 파일을 만들지 않고 기능·도메인 단위로 나눈다. `common/util/` 폴더(구조 정본 §2) 안의 파일도 하는 일을 이름으로 드러낸다(예: `canonical-json.ts`).
- **3.5 boolean 이름**: boolean 변수는 `is`·`has`·`can`·`should`로 시작한다. 외부 계약 이름(API JSON 필드, DB 컬럼, env 이름, 외부 라이브러리 옵션, React DOM props(`disabled` 등))은 예외다.
- **3.6 모호한 이름**: `data`·`info`·`res`·`cb`·`fn`·`flag` 같은 모호하거나 축약한 이름을 쓰지 않고, 역할이 드러나는 전체 단어를 쓴다.
- **3.7 매직 값**: 의미가 드러나지 않는 숫자·문자열은 파일 상단의 상수로 분리한다. 시험 데이터와 `0`·`1`·`-1`, JSX 레이아웃 숫자 속성(예: `rows={4}`)은 예외다.

## 4. 강제 방식

Biome로 강제할 수 있는 규칙은 lint(`npm run lint`, `npm run verify`에 포함)로, 나머지는 검수 체크리스트 F절로 판정한다. 아래 표는 설치된 `@biomejs/biome` 2.6.9의 규칙 목록(`configuration_schema.json`)을 기준으로 조사한 결과다. `biome.jsonc`는 `recommended` 프리셋에 더해 표의 Biome 규칙을 모두 `error`로 켠다. `nursery` 규칙은 Biome 버전에 따라 이름·동작이 바뀔 수 있으므로 Biome를 올릴 때 다시 확인한다.

- **1.4 중첩**: 블록·콜백 모두 `max: 2`(3단계부터 위반)다. 시험 파일(`**/test/**`)은 Vitest 구조인 `describe → it` 두 단계를 더해 콜백만 `max: 4`다.
- **2.2**: `useConsistentFunctionStyle`은 `style: "declaration"`이다. 화살표 `const` 함수를 잡고, 인자로 넘기는 인라인 콜백은 허용한다.
- **3.7**: `noMagicNumbers`는 시험 파일에서 끈다(시험 데이터 예외). 이 규칙은 파일 상단 이름 상수의 초기식 안 곱셈·배열 숫자(`30 * 60_000`, `[1, 100]`)도 보고하므로, 그런 상수 선언만 `// biome-ignore lint/style/noMagicNumbers: …`(여러 줄이면 `biome-ignore-start`·`biome-ignore-end`)로 뺀다. HTTP 상태 코드는 이름 상수(api·worker는 Nest `HttpStatus`, web·admin은 `@aitube/web-shared/http-status`)로 쓴다. 웹 로그인 429 분기는 코드 정리 티켓에서 `packages/web-shared/src/http-status.ts`에 이름 상수를 추가해 쓴다.
- **3.5**: 현재 외부 계약 이름 중 걸리는 것이 없어 `ignore`를 두지 않았다. 생기면 그 이름만 `ignore`에 더한다.
- 프레임워크가 요구하는 형태(예: Nest 동적 모듈의 static 전용 클래스)는 그 줄에 `biome-ignore`와 이유를 적는다.

| 규칙 | Biome 규칙                                                                                                                               | 범위·비고                                                                                                                                                                   |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1  | 체크리스트                                                                                                                               |                                                                                                                                                                             |
| 1.2  | 체크리스트                                                                                                                               |                                                                                                                                                                             |
| 1.3  | `performance/useTopLevelRegex`, `nursery/useStringStartsEndsWith`                                                                        | 부분. 함수 안의 정규식 리터럴과 장황한 접두·접미 비교만 잡는다. 상수 이름과 `new RegExp`, 문자열 메서드 선택은 체크리스트                                                   |
| 1.4  | `style/noNestedTernary`, `nursery/noExcessiveNestedBlocks`(`max`), `complexity/noExcessiveNestedCallbacks`(`max`), `style/noUselessElse` | 부분. `max: 2`(시험 콜백 4). 기본값(블록 4, 콜백 5)은 이 규칙보다 느슨하다. 커링은 체크리스트                                                                               |
| 1.5  | 체크리스트                                                                                                                               |                                                                                                                                                                             |
| 1.6  | 체크리스트                                                                                                                               |                                                                                                                                                                             |
| 2.1  | `style/useImportsFirst`                                                                                                                  | 부분. import 위치만 잡는다. 타입 → 상수 → 함수 순서는 체크리스트. `style/useExportsLast`는 2.2와 충돌하므로 켜지 않는다                                                     |
| 2.2  | `nursery/useConsistentFunctionStyle`(`style: "declaration"`)                                                                             | 부분. 화살표 `const` 함수를 잡는다. export 위·헬퍼 아래, public·private 순서는 체크리스트                                                                                   |
| 2.3  | 체크리스트                                                                                                                               | `style/useVarsOnTop`은 `var` 전용이고 방향이 반대라 쓰지 않는다                                                                                                             |
| 3.1  | 체크리스트                                                                                                                               | 후보: `style/useNamingConvention`의 `conventions[].match`. 프레임워크 이름 예외를 표현하기 어렵다                                                                           |
| 3.2  | `nursery/useConsistentBooleanName`                                                                                                       | 부분. boolean을 돌려주는 함수의 `is`·`has` 접두사만 잡는다. 나머지 접두사와 동작의 일치는 체크리스트                                                                        |
| 3.3  | 체크리스트                                                                                                                               | 후보: `style/useNamingConvention`의 `match`(클래스 선택자)                                                                                                                  |
| 3.4  | 체크리스트                                                                                                                               | 후보: `style/useFilenamingConvention`의 `match`                                                                                                                             |
| 3.5  | `nursery/useConsistentBooleanName`(`ignore`·`prefixes`)                                                                                  | 외부 계약 이름은 `ignore`로 뺀다                                                                                                                                            |
| 3.6  | 체크리스트                                                                                                                               |                                                                                                                                                                             |
| 3.7  | `style/noMagicNumbers`                                                                                                                   | 부분. 숫자만 잡고 옵션이 없다. 실측으로 0·1·2·10은 보고하지 않는다(이 문서의 예외보다 넓다). 문자열은 체크리스트, 시험 파일은 `overrides`로 끈다. 상수 초기식은 위 3.7 항목 |
