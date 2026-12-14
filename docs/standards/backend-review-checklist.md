# 백엔드 검수 체크리스트 (apps/api)

기준 diff(`git diff <기준>` + 신규 파일 전체)에 아래 항목을 Pass/Fail로 적용한다. 규칙의 근거는 [`backend-structure.md`](./backend-structure.md)다.

- **판정**: 필수 항목이 하나라도 Fail이거나 계약 회귀가 있으면 `CHANGES_REQUESTED`다. Fail에는 파일 위치와 재현 증거(명령·출력, 테스트 이름)를 적는다.
- **조건부 항목**: 해당 변경이 없고 diff에 위반이 없으면 Pass로 기록한다.
- **기존 부채**: 이번 diff가 만들거나 키우지 않은 기존 위반은 판정에 넣지 않고 "기존 부채"에 따로 적는다.
- **근거 의무(대칭)**: 방어 코드나 시험의 **추가**를 요구할 때는 "도달 경로 → 피해 → 관찰할 층"을 한 줄로 적는다(nit 포함). **삭제**나 과잉으로 인한 Fail을 요구할 때는 앞선 보장의 파일:줄을 적는다. 둘 다 없는 지적은 Manager가 기각한다.

재현 명령은 마지막 절에 모았다. 저장소 루트에서 실행하며, grep 명령은 출력이 없어야 Pass다.

## A. 실행 검증 (필수)

| #   | 항목                                                                      | 증거                         |
| --- | ------------------------------------------------------------------------- | ---------------------------- |
| A1  | `npm run verify` exit 0                                                   | 마지막 출력과 종료 코드      |
| A2  | DB·Mongo·마이그레이션 관련 변경이면 `npm run verify:db` exit 0, 잔여 0    | `정리: … 잔여 0` 줄, 명령 A2 |
| A3  | 마이그레이션: 스키마를 바꿨으면 생성·리뷰한 SQL이 있고, 아니면 무변경     | 명령 A3                      |
| A4  | 의존성·잠금 파일·버전을 승인 없이 바꾸지 않음                             | 명령 A4                      |
| A5  | 테스트 설명 한글, 합성 데이터, 임시 루프백 포트(`listen(0, '127.0.0.1')`) | diff 검토, 명령 A5           |

- A3 보충: 생성된 마이그레이션 SQL에 손으로 더해도 되는 것은 파일 끝의 시드 `INSERT … ON CONFLICT DO NOTHING`과 주석(`COMMENT ON TABLE`·`COMMENT ON COLUMN`)뿐이다(구조 정본 §10). 그 밖의 수동 수정은 Fail.

## B. 구조 (필수)

| #   | 반려 항목                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 증거                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| B1  | 전역 기술 계층 폴더(`src/controllers`·`services`·`repositories`·`utils`·`shared` 등)나 허용 밖 기능 하위 폴더                                                                                                                                                                                                                                                                                                                                                                      | 명령 B1(`common`·`modules`만), 아키텍처 테스트 구조 규칙                                     |
| B2  | 앱 내부 `index.ts` 배럴, 범용 `CommonModule`·`SharedModule`                                                                                                                                                                                                                                                                                                                                                                                                                        | 명령 B2, 아키텍처 테스트                                                                     |
| B3  | 기능 간 내부 import(B-1), Discovery↔Catalog(B-2), 순환·`forwardRef`(B-3)                                                                                                                                                                                                                                                                                                                                                                                                           | 아키텍처 테스트 B-1~B-3, 명령 B3                                                             |
| B4  | `domain/` 순수성(B-4), `common/`의 기능 의존·기능명 하드코딩(B-5)                                                                                                                                                                                                                                                                                                                                                                                                                  | 아키텍처 테스트 B-4·B-5                                                                      |
| B5  | `src` 루트 파일이 `main.ts`·`cli.ts`·`app.module.ts` 외에 있음. AppModule에 라우트·업무 provider가 있음                                                                                                                                                                                                                                                                                                                                                                            | 명령 B5                                                                                      |
| B6  | `dto/`에 `*.dto.ts` 외 파일, DTO 파일의 함수·값 export(파서·유틸)                                                                                                                                                                                                                                                                                                                                                                                                                  | 아키텍처 테스트, 명령 B6                                                                     |
| B7  | 기능 전용 Guard·Pipe가 소유 기능의 `guard/*.guard.ts`·`pipe/*.pipe.ts` 밖(기능 루트·다른 역할 폴더·복수형 폴더, 기능 지식을 가진 채 `common/http`)에 있음. 다른 기능에서의 import가 예외 범위를 넘음: Controller가 아닌 파일·`src` 루트 진입점의 import, 잘못된 경로, Guard·Pipe 클래스가 아닌 이름(공유 유틸·DI 토큰·내부 타입) import, 가져온 클래스를 `@UseGuards()`·`@UsePipes()`·매개변수 Pipe로 명시하지 않음. 전역 `ValidationPipe`를 AppModule 밖으로 옮기거나 중복 등록함 | 명령 B7(앞 세 줄은 출력 없음이 Pass, 마지막 줄은 검토용 출력), 아키텍처 테스트 구조 규칙·B-1 |
| B8  | DI 생성자에서 클래스 provider를 `@Inject(클래스)`로 받음(`@Inject`는 비클래스 토큰 전용), 주입 클래스를 `import type`·`type` 지정자로 가져옴                                                                                                                                                                                                                                                                                                                                       | 명령 B8, 아키텍처 테스트 DI 규칙, `test/unit/dependency-injection.test.ts`                   |

## C. 계층 책임 (필수)

| #   | 반려 항목                                                                                                                                                                                                                                                                                                                                                                                   | 증거                                                                                                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C1  | Controller의 업무 로직·DB 접근: 저장소·드라이버·스키마·클라이언트 import, 분기·계산·반복                                                                                                                                                                                                                                                                                                    | 명령 C1, 메서드 본문이 Service 호출·반환 외 로직을 갖는지 diff 검토                                                                                                                  |
| C2  | Service의 HTTP 객체: Express `Request`/`Response`, `@Req()`/`@Res()`, 헤더·상태코드 직접 조작                                                                                                                                                                                                                                                                                               | 명령 C2                                                                                                                                                                              |
| C3  | Repository의 외부 API 호출·응답 파싱, 범용 오류·문자열 유틸(자격 증명 정제 등) 정의                                                                                                                                                                                                                                                                                                         | 명령 C3, diff 검토                                                                                                                                                                   |
| C4  | `process.env`를 `src/common/config/` 밖에서 읽음                                                                                                                                                                                                                                                                                                                                            | 명령 C4, 아키텍처 테스트 설정 경계                                                                                                                                                   |
| C5  | 외부 입력(HTTP 본문·쿼리·경로, 환경, 외부 API·Mongo 문서)에 `any`                                                                                                                                                                                                                                                                                                                           | 명령 C5                                                                                                                                                                              |
| C6  | 생성·수정·응답 타입 혼용, DB 행 타입을 요청·응답 타입으로 직접 노출                                                                                                                                                                                                                                                                                                                         | Controller 시그니처와 `dto/`·`@aitube/contracts` diff 검토: 요청 DTO와 응답 타입이 분리되고, 스키마 `$inferSelect`를 반환형으로 쓰지 않음                                            |
| C7  | 업무 트랜잭션(잡 생성·상태 변경) 안에서 큐 투입(Outbox 대신 직접 발행), relay(디스패처)가 아닌 곳의 큐 발행, relay가 발행 전에 `relayed_at`을 기록함, payload에 전체 객체·비밀·개인정보. 이미 커밋된 Outbox를 처리하는 relay의 잠금 트랜잭션(`FOR UPDATE SKIP LOCKED`) 안 발행은 허용(구조 정본 §7)                                                                                         | 명령 C7(첫 줄 출력 없음이 Pass, 둘째 줄은 검토용), 발행 호출이 relay 잠금 트랜잭션 안에서 발행 성공 뒤 `relayed_at` 기록 순서인지 검토, payload 타입이 식별자·최소 파라미터인지 확인 |
| C8  | Controller→Service 호출 이름이 대상과 동작을 드러내지 않음. 조회는 단건·요약 `get<Target>`, 목록 `get<Target>List`; 변경은 실제 동작의 도메인 동사여야 함. 명사만의 `preview()` 등은 필수 Fail. Repository·CLI·비공개 메서드는 이 검사 밖이다                                                                                                                                               | 실제 diff에서 Controller가 호출하는 공개 Service 선언과 호출부를 대조해 의미 검증하고 Repository·CLI 용례는 제외. 구조 정본 §3.1 기준                                                |
| C9  | Drizzle `` sql`…` `` 템플릿에 직접 쓴 SQL 키워드·내장 함수(`SELECT`·`FROM`·`WHERE`·`AND`·`OR`·`NOT`·`IN`·`IS`·`NULL`·`ORDER`·`GROUP`·`BY`·`DESC`·`ASC`·`NULLS`·`FIRST`·`LAST`·`LIMIT`·`TRUE`·`FALSE`·`COALESCE`·`COUNT`·`NOW`·`BTRIM`)가 대문자가 아님, 테이블·컬럼을 `${table.column}` 보간 대신 이름으로 씀(기존 스키마 `sql.raw` 상수 조건은 예외). 예외는 구조 표준 §8 허용 목록 파일뿐 | 명령 C9, 아키텍처 테스트 SQL 키워드 검사                                                                                                                                             |
| C10 | `sql.raw`를 `modules/<기능>/schema/*.schema.ts` 밖에서 쓰거나, 스키마 안에서도 코드 상수가 아닌 값(요청·DB·외부 값)을 넣음. 동적 값은 `` sql`…${값}…` `` 바인딩이어야 함                                                                                                                                                                                                                    | 명령 C10, 아키텍처 테스트 sql.raw 위치 검사, 스키마의 `sql.raw` 인자 출처 검토                                                                                                       |

## D. 설정·보안·라이프사이클 (필수)

| #   | 반려 항목                                                                                                                                      | 증거                                                                                                                                       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| D1  | 설정 기본값·의미 회귀: HOST 기본 `127.0.0.1`, PORT 기본 3001·0 허용·범위 밖 거절, DB·Mongo 기본 URI, 드라이버 URI 그대로 전달, YouTube 키 trim | `test/unit/common/api-config.test.ts`                                                                                                      |
| D2  | `db:migrate`가 HTTP·Mongo·YouTube 설정을 요구하거나, HTTP·재평가가 YouTube 키를 요구                                                           | `test/unit/cli.test.ts` 명령별 모듈 구성 테스트, `test/http/discovery.http.test.ts` 부팅 테스트, `discovery.service.test.ts` 재평가 테스트 |
| D3  | 부팅 시 DB·Mongo 연결, 종료 시 미정리                                                                                                          | HTTP 부팅 테스트(닿지 않는 DB·Mongo로 `/health` 200), 모듈 `onApplicationShutdown`                                                         |
| D4  | 수집 fail-closed 회귀(키 → PG → Mongo → API 순서, 원본 저장 실패 시 가공 미쓰기)                                                               | `test/unit/discovery/discovery.service.test.ts` 사전 점검·저장 실패 케이스                                                                 |
| D5  | 오류·로그·응답에 URI 자격 증명·키·원본 예외(`cause`) 노출 증가                                                                                 | `test/unit/common/mongo-error.test.ts`, 관련 HTTP·DB 테스트의 비밀 미포함 단정                                                             |

## E. 코드 간결성·시험 (필수)

규칙은 구조 정본 [§3.2](./backend-structure.md#32-코드-규칙-검증불변식실패-처리주석)(G1~G4)와 [§9](./backend-structure.md#9-테스트)(T1~T4)다. 이번 diff가 만든 위반만 Fail이다.

| #   | 반려 항목                                                                                                                                                                                                                                                    | 증거                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| E1  | 검증 위치·재검사(G1·G2): 같은 조건을 다음 계층에서 다시 검사함, 우리 코드가 만든 값이나 앞선 검증·타입·DB 제약이 보장한 값을 다시 검사함(생성 직후 자가 확인, 서버가 조립한 응답의 `schema.parse`, 같은 조건의 OR), 워커가 송신 전에 자기 요청 본문을 검증함 | 새 검사의 입력 출처를 거슬러 찾은 앞선 검사·보장 위치 파일:줄                                                |
| E2  | 불변식 위치(G3): 모든 쓰기 경로에 걸리는 영속 불변식을 DB 제약 대신 코드에서 재조회·재파싱함, 실행 중 바뀌는 상태(동시성·lease·replay·설정 행 없음)를 잠금 밖에서 판정함                                                                                     | 불변식을 보장하는 스키마 제약 파일:줄 또는 잠금 트랜잭션 밖 판정 위치                                        |
| E3  | 실패 처리(G4): 운영에서 생기는 경로를 한 문장으로 말할 수 없는 처리 코드·시험, DB 직접 INSERT나 합성 객체로만 재현되는 경로의 처리(협력 객체 가짜 저장소, DB 제약 시험의 직접 INSERT는 제외), 부수 정리 실패의 전용 처리·시험                                | 해당 코드·시험 파일:줄과 재현 수단(직접 INSERT·합성 객체)                                                    |
| E4  | 층별 책임(T1): 한 업무 분기를 가장 낮은 층 밖에서 다시 망라함, HTTP 통합에서 인메모리 가짜 저장소로 상태 머신을 재구현함, 비밀 미노출을 출력 채널당 대표 사례보다 많이 반복함                                                                                | 같은 분기를 망라하는 하위 층 시험 이름과 중복 시험 이름                                                      |
| E5  | 조합(T2): `it.each`·루프의 행이 "이 행을 빼면 놓치는 회귀"가 없음, 공용 파서의 형식 오류를 변수마다 반복함                                                                                                                                                   | 행 위치와 그 행이 맡는 분기·경계·회귀가 없다는 근거                                                          |
| E6  | 단정(T3): 로그 문장 전체 일치, 업무 효과가 없는 호출 순서·횟수 단정, 가짜 객체를 검증하는 메타 시험                                                                                                                                                          | 시험 이름과 단정 줄                                                                                          |
| E7  | 검증 명령(T4): Ticket 번호 `verify:N`을 새로 만듦. 새 `verify:<이름>` 키나 `scripts/verify-*.mjs`가 처음 필요한 인프라 종류를 위한 공용 명령이 아님(Ticket·기능 주제 이름, 이미 있는 인프라는 기존 명령을 넓혀야 함)                                         | 명령 E7. 새 명령마다 대상 인프라 이름과 기존 `verify`·`verify:db`(Vitest 파일 지정 포함)로 덮을 수 없는 이유 |

## F. 코드 스타일 (필수)

규칙은 [`code-style.md`](./code-style.md)다. 이번 diff가 만든 위반만 Fail이다. apps/web 검수에도 같은 문서와 이 F절을 쓴다.

| #   | 반려 항목                                                                                        | 증거                                             |
| --- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| F1  | `code-style.md` 1.1~3.7 위반(가독성·선언 순서·명명). Biome lint가 이미 잡는 규칙은 A1로 판정한다 | 파일:줄과 규칙 번호(예: `apps/api/src/…:12` 2.2) |

## 재현 명령

```sh
BASE=<기준 커밋>
# A2 격리 리소스 잔여(각 0)
docker ps -a --format '{{.Names}}' | grep -c aitube-verify
docker volume ls -q | grep -c aitube-verify
docker network ls --format '{{.Name}}' | grep -c aitube-verify
# A3 스키마 무변경 증거
npm run db:generate                      # "No schema changes"
git diff --stat "$BASE" -- apps/api/drizzle
# A4 의존성·잠금 파일·버전
git diff --stat "$BASE" -- package-lock.json package.json apps/api/package.json apps/web/package.json packages/contracts/package.json
# A5 고정 포트
grep -rnE "listen\((3000|3001)" apps/api/test
# B1 src 루트 폴더(common·modules만)
find apps/api/src -mindepth 1 -maxdepth 1 -type d
# B2 배럴·범용 모듈
find apps/api/src -name index.ts
grep -rnE "class (Common|Shared)Module" apps/api/src
# B3 forwardRef
grep -rn "forwardRef" apps/api/src
# B5 src 루트 파일, AppModule 라우트
ls apps/api/src/*.ts
grep -nE "controllers:|@(Get|Post|Put|Patch|Delete)\(" apps/api/src/app.module.ts
# B7 Guard·Pipe 위치(기능 guard/·pipe/·범용 common/http/ 밖이면 출력. common/http의 기능 지식은 B-5가 잡는다)
find apps/api/src -name '*.guard.ts' -o -name '*.pipe.ts' | grep -vE '^apps/api/src/(modules/[a-z0-9-]+/guard/[a-z0-9.-]+\.guard|modules/[a-z0-9-]+/pipe/[a-z0-9.-]+\.pipe|common/http/[a-z0-9.-]+\.(guard|pipe))\.ts$'
# B7 다른 기능 guard/·pipe/ import가 Controller 밖에 있거나(출력 = Fail), Controller에서도 올바른 접미사 파일이 아님(출력 = Fail)
grep -rnE "from '(\.\./)+[a-z0-9-]+/(guard|pipe)/" apps/api/src | grep -vE '^apps/api/src/modules/[a-z0-9-]+/[a-z0-9-]+\.controller\.ts:'
grep -nE "from '\.\./[a-z0-9-]+/(guard|pipe)/" apps/api/src/modules/*/*.controller.ts | grep -vE "/guard/[a-z0-9.-]+\.guard\.js'|/pipe/[a-z0-9.-]+\.pipe\.js'"
# B7 전역 ValidationPipe 위치(출력 = Fail)
grep -rln "ValidationPipe" apps/api/src | grep -v '^apps/api/src/app.module.ts$'
# B7 검토용(출력 있음): 다른 기능 Guard·Pipe import 줄. 가져온 이름이 Guard·Pipe 클래스뿐이고 @UseGuards·@UsePipes·매개변수 Pipe로 쓰이는지 확인
grep -nE "from '\.\./[a-z0-9-]+/(guard|pipe)/" apps/api/src/modules/*/*.controller.ts
# B8 클래스 토큰 @Inject(PascalCase 이름, 출력 = Fail. 대문자 상수 토큰 DB·MONGO_CLIENT 등은 걸리지 않음)
grep -rnE '@Inject\(\s*[A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*\s*\)' apps/api/src
# B6 DTO 파일의 함수·값 export
grep -rnE "export (default )?(async )?function|export (const|let|var)" apps/api/src/modules | grep "/dto/"
# C1 Controller의 저장소·드라이버·스키마·클라이언트 import
grep -nE "from '(drizzle-orm|pg|mongodb)|/(repository|schema|client)/" apps/api/src/modules/*/*.controller.ts
# C2 Service의 HTTP 객체
grep -nE "from 'express'|@(Req|Res)\(|\.status\(|setHeader" apps/api/src/modules/*/*.service.ts
# C3 Repository의 외부 API 호출·범용 정제 함수
grep -nE "fetch\(|function (sanitize|redact)" apps/api/src/modules/*/repository/*.ts
# C4 설정 밖 process.env
grep -rn "process\.env" apps/api/src | grep -v "^apps/api/src/common/config/"
# C5 any
grep -rnE ": any\b|as any\b|<any>" apps/api/src
# C9 소문자 SQL 키워드가 있는 sql 템플릿 줄(검토용, 정확한 판정은 아키텍처 테스트: 리터럴·보간 제외). 허용 목록 파일은 제외
grep -rnE 'sql(<[^>]*>)?`' apps/api/src | grep -v 'modules/discovery/schema/discovery.schema.ts' | grep -E '\b(select|from|where|and|or|not|in|is|null|order|group|by|desc|asc|nulls|first|last|limit|true|false|coalesce|count|now|btrim)\b'
# C10 sql.raw 위치(출력 = Fail)
grep -rn 'sql\.raw' apps/api/src | grep -vE '^apps/api/src/modules/[a-z0-9-]+/schema/[^/]+\.schema\.ts:'
# C10 검토용: 스키마의 sql.raw 줄(인자가 코드 상수뿐인지 확인)
grep -rn 'sql\.raw' apps/api/src/modules/*/schema
# C7 큐 투입 위치(출력 = Fail): 큐 발행 어댑터(modules/pipeline/client/job-queue.client.ts) 밖의 큐 add·enqueue
grep -rnE "\.add\(|enqueue" apps/api/src | grep -v '^apps/api/src/modules/pipeline/client/job-queue.client.ts:'
# C7 검토용(출력 있음): 큐 포트 발행 호출. relay(PipelineRelayService → PipelineRepository.relayPendingOutbox 잠금 트랜잭션)에서만 쓰이는지 확인
grep -rnE "\.publish\(" apps/api/src
# E7 Ticket 번호 검증 명령 신규(출력 = Fail)
git diff "$BASE" -- package.json | grep -E '^\+.*"verify:[0-9]+"'
# E7 검토용(출력 있음): 추가·변경된 verify 키와 새 scripts/verify-* 파일. 각각 처음 필요한 인프라 종류의 공용 명령인지 확인
git diff "$BASE" -- package.json | grep -E '^\+.*"verify:'
{ git diff --name-only --diff-filter=A "$BASE" -- scripts; git ls-files --others --exclude-standard scripts; } | grep -E '^scripts/verify-'
```

## 보고 형식

```text
판정: APPROVED | CHANGES_REQUESTED
기준: <커밋>, 범위: git diff --stat <커밋> + 신규 파일 N개
A1 Pass — verify exit 0 (api N, web N)
…
C3 Fail — apps/api/src/…:12  <명령과 출력>
E1 Fail — apps/api/src/…:40  앞선 보장: apps/api/src/…:18
기존 부채(판정 제외): …
```
