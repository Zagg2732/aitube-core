# 백엔드 구조 표준 (apps/api)

이 문서는 `apps/api`의 구조·책임·검증·명명·설정·테스트·마이그레이션 규칙의 **정본**이다. 모델·도구와 무관하게 코더와 검수자 모두 이 문서를 따른다. 워커(`apps/worker`)도 이 규칙을 따르고, 다른 점은 [§12](#12-워커-앱-appsworker)에 적는다.

- 요약: [`apps/api/AGENTS.md`](../../apps/api/AGENTS.md)
- 검수 게이트: [`backend-review-checklist.md`](./backend-review-checklist.md)
- 코드 스타일(가독성·선언 순서·코드 안 명명, 모든 앱 공용): [`code-style.md`](./code-style.md)
- 자동 강제: `apps/api/test/unit/architecture.test.ts`

다른 문서와 충돌하면 이 문서가 우선한다. 규칙을 바꿀 때는 이 문서, 요약, 체크리스트, 아키텍처 테스트를 같은 변경에서 함께 고친다.

## 1. 기술 스택 (유지)

다음 스택과 버전은 이 문서로 바꾸지 않는다. 바꾸려면 별도 Ticket과 사용자 승인이 필요하다.

| 영역        | 사용                                                                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 프레임워크  | NestJS(`@nestjs/common`·`core`·`platform-express`), Express                                                                            |
| 요청 검증   | `class-validator` + `class-transformer`, AppModule의 전역 `APP_PIPE`(`ValidationPipe`: `whitelist`·`forbidNonWhitelisted`·`transform`) |
| 저장소      | Drizzle ORM + `pg`(Postgres), `mongodb` 드라이버(Mongo) 직접 사용                                                                      |
| 테스트·빌드 | Vitest(기본 Oxc 변환), `@nestjs/testing`, Nest CLI 빌드, Biome                                                                         |
| 로그        | `nestjs-pino`·`pino`·`pino-http`(api·worker, web·admin은 `pino`만, stdout 한 줄 JSON, [§6.1](#61-로그))                                |

## 2. 폴더 구조

```text
apps/api/
├── src/
│   ├── main.ts                 # 서버 진입점(ROLE 분기): ROLE=api(기본) → AppModule HTTP 앱 listen(경로별 JSON 본문 한도 configureBodyParsers), ROLE=jobs → JobsAppModule 앱 컨텍스트(HTTP 없음, outbox relay·고아 잡 reconciler·승인 채널 수집 예약·공개 영상 통계 수집)
│   ├── cli.ts                  # 운영 명령(db:migrate·discovery:*·worker:register·worker:revoke·settings:summary-model·jobs:failed·jobs:retry·jobs:rerun·search:reindex·search:reindex-video·search:backfill-terms): 명령별 최소 모듈로 애플리케이션 컨텍스트
│   ├── app.module.ts           # 조립만: AppModule(ROLE=api, 모듈·전역 provider APP_PIPE 등)과 JobsAppModule(ROLE=jobs, DatabaseModule·MongoModule + PipelineRelayModule·PipelineCollectionSchedulerModule·CatalogStatsSchedulerModule·SearchIndexSchedulerModule·OpsDailySummarySchedulerModule)
│   ├── common/                 # 횡단 인프라(도메인 지식 없음)
│   │   ├── config/             # 환경 설정: process.env를 읽는 유일한 위치, 타입 지정 설정 provider
│   │   ├── database/           # Postgres Pool·Drizzle 토큰, 마이그레이션 실행, DB 쓰기 오류
│   │   ├── mongo/              # MongoClient 토큰(부팅 시 미연결), Mongo 오류 정제
│   │   ├── youtube/            # YouTube Data API 전송·원본 로그(Mongo), 기능별 응답 매핑은 각 기능 client/
│   │   ├── http/               # 기능 지식이 없는 범용 필터·가드·인터셉터·미들웨어(필요 시, 접근 로그 access-log.middleware.ts)
│   │   ├── logging/            # 로그 형식(stdout 한 줄 JSON, pino)의 유일한 위치와 Nest 로거 모듈(§6.1)
│   │   └── util/               # 도메인 무관 순수 유틸(필요 시)
│   └── modules/
│       └── <기능>/             # kebab-case. 폴더명 = Nest 모듈 = Postgres 스키마
│           ├── <기능>.module.ts       # 필수
│           ├── <기능>.controller.ts   # HTTP 진입점이 있을 때만
│           ├── <기능>.service.ts      # 업무 흐름이 있을 때만(타 기능에 공개하는 유일한 서비스)
│           ├── dto/            # 요청·응답 DTO 클래스/형태: *.dto.ts
│           ├── domain/         # 순수 규칙(프레임워크·I/O 비의존)
│           ├── repository/     # 저장소 접근(Postgres·Mongo)과 행 ↔ 도메인 매퍼(*.mapper.ts)
│           ├── schema/         # Drizzle 테이블 정의(*.schema.ts, drizzle.config.ts가 읽음)
│           ├── client/         # 외부 API 클라이언트와 그 응답 원시 타입·파싱
│           ├── guard/          # 이 기능 전용 Guard: *.guard.ts (예: admin-auth/guard/admin-auth.guard.ts)
│           └── pipe/           # 이 기능 전용 Pipe: *.pipe.ts (예: admin-auth/pipe/admin-auth.pipe.ts)
├── test/{unit,http,db,fixtures,support}/
└── drizzle/                    # 커밋된 마이그레이션 SQL·메타(생성물, 손으로 고치지 않음)
```

- `src` 루트에는 `main.ts`, `cli.ts`, `app.module.ts`만 둔다. 루트 폴더는 `common/`과 `modules/`뿐이다.
- **역할(ROLE)**: 같은 빌드를 `ROLE=api`(기본, HTTP 서버, relay 없음)와 `ROLE=jobs`(HTTP 없이 애플리케이션 컨텍스트, outbox relay·reconciler·승인 채널 수집 예약·공개 영상 통계 수집·검색 색인 대조 실행)로 띄운다. 역할별 루트 모듈은 새 루트 파일 없이 `app.module.ts`에 두고(`AppModule`·`JobsAppModule`), 기능은 역할별 모듈을 `<기능>.module.ts` 안에 나눠 export한다(예: `PipelineModule`(api)·`PipelineRelayModule`·`PipelineCollectionSchedulerModule`·`CatalogStatsSchedulerModule`(jobs)). 알 수 없는 ROLE은 모듈을 만들기 전에 기동 실패한다.
- **기능 모듈**(`src/modules/`):
  - `status`·`health`: 상태·헬스 확인.
  - `admin-auth`: 관리자 로그인·세션, `AdminAuthGuard`.
  - `discovery`: 채널·영상 수집과 1차 판정, 관리자 검토, 승인 채널 수집의 YouTube 단계·수집 기록(승인 예약·수집 실행·수집 영상).
  - `pipeline`: 데이터 수집·정제·관리자 제어(전사·요약 잡, 워커 내부 API, outbox relay·reconciler, 채널 수집 기능·승인 예약 실행기, 관리자 잡·결과 화면·승인 채널 목록 API). 진입점은 관리자·워커용뿐이다. `GET /admin/discovery/channels/approved`는 잡 집계를 붙이므로 URL은 discovery 아래지만 pipeline(`PipelineApprovedChannelController`)이 제공한다(discovery → pipeline 의존을 만들지 않는다).
  - `catalog`: 일반 사용자에게 보이는 공개 카탈로그(무인증 공개 진입점, [§7.1](#71-공개-카탈로그-api-modulescatalog)). 추천 영상 지정과 공개 영상 통계를 소유하고, 통계로 정렬하는 관리자 잡 목록(`GET /admin/pipeline/jobs`)도 조립한다(아래 「관리자 잡 목록」).
  - `search`: 공개 검색 색인(`search` 스키마: 영상별 색인 기록·청크·임베딩)과 색인 흐름([§7.2](#72-검색-색인-modulessearch)), 공개 하이브리드 검색 `GET /search`([§7.3](#73-공개-검색-get-search)). 원천(전사·요약 리비전, 제목)은 pipeline의 `PipelineSearchSourceService`로 읽고, 공개 노출 조건은 catalog의 `CatalogPublicVideoService`로 받는다.
  - `ops`: 운영 이벤트 원장(`ops` 스키마 `ops.events`)과 ROLE=jobs 일일 요약 준비 알림 실행기(`OpsDailySummarySchedulerModule`: Asia/Seoul 09·21시 경계마다 직전 12시간 구간의 `daily_summary.ready`를 `report_id` UNIQUE로 한 행, 놓친 구간은 다음 확인에서 모두 따라잡고 원장이 비면 가장 최근 하나만, payload는 식별자·구간만). ROLE=api `OpsModule`(`OpsController` `/ops/*`, `OpsAuthGuard`: `AUTOMATION_API_TOKEN` Bearer, 소비자 `n8n` 고정, 컨트롤러가 처리한 `/ops/*` 응답은 no-store)은 소비자별 전달 표 `ops.event_deliveries`로 `POST /ops/events/claim`(미ack이고 전달 행 없음 또는 임대 만료인 이벤트를 id 순 `FOR UPDATE OF e SKIP LOCKED`로 잠가 임대 5분, 토큰은 SHA-256만 저장, 재claim은 attempts+1·새 토큰)과 `POST /ops/events/:id/ack`(토큰 일치 200·같은 토큰 재요청 같은 200·불일치 409·전달 기록 없음 404)를 낸다. 최소 한 번 전달이며 시도 상한은 없다. `GET /ops/summaries/:reportId`(읽기 전용, 원장에 없는 reportId 404)는 원장 구간 `[periodStart, periodEnd)`로 회차 판정·새 영상 수(pipeline `PipelineDailyReportService`: 예정 시각마다 completed·quota_exceeded·missed(missed 행)·missing(행 없음)·in_progress·stalled(맡은 지 6시간), 행은 discovery `DiscoveryCollectionReportService`), 구간 새 영상 수(discovery `DiscoveryCollectionReportService`, Postgres만, 완료 수집 `new_video_count` 합, NULL이 섞이면 null), 처리 집계(완료 영수증 종류별·지금 대기·실행·구간 안에 실패해 지금도 FAILED), 공개 영상 수(catalog `CatalogPublicVideoService.countPublicVideos`)를 모은다. `asOf`는 ops 시계, `provisional`은 `asOf < periodEnd + 6h`(`provisionalUntil`). 집계 하나라도 실패하면 전체 500이다. ops는 의존 방향 맨 위라 discovery·pipeline·catalog의 Service만 import하고, 아무 기능도 ops를 import하지 않는다.
- 전역 기술 계층 폴더(`controllers/`, `services/`, `repositories/`, `entities/`, `utils/`, `helpers/`, `shared/` 등)는 만들지 않는다.
- 기능 폴더 하위에는 `dto/`·`domain/`·`repository/`·`schema/`·`client/`·`guard/`·`pipe/`만 쓴다(모두 단수형). 필요할 때만 만들고 한 단계까지만 둔다(`modules/<기능>/<역할>/x.ts`). 빈 폴더는 두지 않는다.
- 기능 루트에는 `<기능>.{module,controller,service}.ts`만 둔다. 모듈 파일은 필수이고 Controller·Service는 필요할 때만 둔다. 수집처럼 큰 흐름도 별도 루트 서비스 파일이 아니라 `<기능>.service.ts` 안에 둔다.
- **Guard·Pipe 소유**: 특정 기능의 규칙(인증·권한·그 기능 입력 변환)을 아는 Guard·Pipe는 그 기능의 `guard/<이름>.guard.ts`·`pipe/<이름>.pipe.ts`에 둔다. `common/http/`에는 기능 이름·기능 서비스를 모르는 범용 HTTP 컴포넌트만 둔다. 요청 DTO 검증은 AppModule에 등록한 전역 `APP_PIPE`(`ValidationPipe`)가 맡고, 기능 Pipe로 옮기거나 중복 등록하지 않는다.
- 앱 내부 배럴(`index.ts`)과 범용 `CommonModule`·`SharedModule`을 두지 않는다. 공용 인프라는 역할별 모듈(`DatabaseModule`, `MongoModule`, `YouTubeModule`, `ApiConfigModule`)로 나눈다.

## 3. 계층별 책임

| 계층       | 한다                                                               | 하지 않는다                                                                                                  |
| ---------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Controller | 라우트·파라미터 바인딩(DTO), Service 호출, 반환                    | 업무 분기·계산, DB·Mongo·외부 API 접근(`repository/`·`schema/`·`client/`·드라이버 import)                    |
| Service    | 업무 흐름, 저장소·클라이언트 조합, 실패 순서(fail-closed)          | Express `Request`/`Response`, `@Req()`/`@Res()`, 헤더·상태코드 직접 조작. Nest 표준 예외 클래스 throw는 허용 |
| Repository | 쿼리, 트랜잭션, 저장소 오류 → 정제된 오류, 행 ↔ 도메인 매핑        | 외부 API 호출·응답 파싱, 범용 오류·문자열 유틸(→ `common/`)                                                  |
| Client     | 외부 API 호출, 응답 원시 타입, 원본 저장 계약(fail-closed)         | 업무 판정, DB 직접 접근                                                                                      |
| Domain     | 순수 함수 규칙                                                     | `@nestjs/*`·`node:*`·드라이버·`fetch`·`process.env`, `repository/`·`schema/`·`client/` import                |
| DTO        | 요청·응답 형태(class-validator 데코레이터 클래스, 인터페이스·타입) | 순수 파서·변환 함수·유틸 export                                                                              |
| Guard      | 핸들러 전 접근 판정(세션·권한), 실패 시 표준 예외(401·403)         | 데이터 조회, 업무 흐름, 클라이언트가 보낸 역할·신원 헤더 신뢰                                                |
| Pipe       | 그 기능 전용 입력 변환·검증(전역 ValidationPipe로 부족할 때만)     | DB·외부 API 접근, 전역 DTO 검증 대체                                                                         |

- 생성·수정·응답 형태를 한 타입으로 섞지 않는다. 생성 요청(`Create…Dto`), 수정 요청(`Update…Dto`), 응답(`…Response`, 앱 간 공유면 `@aitube/contracts`)을 따로 두고, DB 행 타입을 요청·응답 타입으로 그대로 쓰지 않는다.
- 외부 입력(HTTP 본문·쿼리·경로, 환경 변수, 외부 API JSON, Mongo 문서)에 `any`를 쓰지 않는다. DTO 검증을 거치거나 `unknown`에서 좁혀 쓴다.

## 3.1 Controller가 호출하는 Service 메서드 이름

- 이름은 공개 HTTP 동작과 대상이 드러나게 작성한다. 상태를 바꾸지 않는 단건·요약 조회는 `get<Target>`, 목록 조회는 `get<Target>List`를 사용한다. 예를 들어 `getPreview()`, `getRawLogList(entityId)`, `getRawLog(id)`다.
- 상태 변경은 `create`, `update`, `delete` 또는 `approveChannel`처럼 실제 동작을 나타내는 도메인 동사를 쓴다. `preview()`처럼 명사만으로 동작이 모호한 공개 Service 메서드는 사용하지 않는다.
- 이 절은 [code-style.md](./code-style.md) 3.2 접두사 규칙의 예외다. Controller가 호출하는 Service 공개 메서드 전체(조회 `get<Target>`·`get<Target>List`(대상이 없으면 404)와 상태 변경 도메인 동사)에는 code-style 3.2 표 대신 이 절이 우선한다.
- 이 규칙은 Controller가 호출하는 공개 Service 경계에만 적용한다. Repository의 `find`·`load` 용례, CLI 진입점, 비공개 Service 메서드에는 확대 적용하지 않는다.

## 3.2 코드 규칙: 검증·불변식·실패 처리·주석

운영에서 실제로 생기는 실패만 다루고, 이미 보장된 것은 다시 확인하지 않는다. 검수는 [체크리스트 E절](./backend-review-checklist.md#e-코드-간결성시험-필수)로 판정한다.

- **G1 검증 위치**: 검증은 신뢰가 바뀌는 첫 소비 지점에서 조건당 한 번 한다. 경계는 외부 HTTP 입력, 환경 변수·비밀 파일, 외부 API·Mongo 응답, 워커가 받는 api 응답, 그리고 DB에서 읽은 값 중 DB 제약이 계약만큼 보장하지 않는 것이다.
  - 형식·대응 관계·현재 상태는 서로 다른 조건이라 각자의 책임 위치에서 한 번씩 검사한다. DTO 형식 검증과 잠금 안의 lease 판정은 중복이 아니다. 워커가 claim 200 응답의 jobKey·세대를 요청과 대조하는 것도 형식과 다른 대응 관계 조건이다(대조 한 곳, 불일치 대표 시험 1개).
  - 같은 조건을 다음 계층에서 다시 검사하지 않는다. 예: DTO 뒤 Service의 같은 zod 검사, 워커가 송신 전에 자기 요청 본문을 검증하는 것.
- **G2 재검사 금지**: 우리 코드가 만든 값과, 앞선 검증·타입·DB 제약이 보장한 값은 다시 검사하지 않는다. 생성 직후 형식 자가 확인, 서버가 직접 조립한 응답의 `schema.parse`, 같은 조건을 OR로 잇는 것이 여기에 해당한다.
  - 보장 범위가 계약보다 좁으면 G3에 따라 보장을 먼저 넓히고 그다음에 검사를 지운다(제약 먼저, 삭제 나중). 예: outbox 발행 전 재파싱은 DB 제약이 계약(길이 200, generation ≥ 1 등)과 같아진 뒤에 지운다. DB가 내용을 보장하지 않는 JSONB 필드는 그 쓰기 계약을 먼저 완결한다.
  - TS 타입을 좁히기 위해서만 필요한 분기는 허용한다. 단 그 분기에 throw 전용 오류나 시험을 붙이지 않는다.
- **G3 불변식은 DB 제약으로**: 모든 쓰기 경로(CLI·수동 SQL·마이그레이션)에 걸리는 영속 불변식은 PK·FK·UNIQUE·CHECK로 두고, 코드에서 같은 불변식을 재조회·재파싱하지 않는다. 동시성, lease, 영수증 replay, 설정 행 없음(마이그레이션 누락)처럼 실행 중에 바뀌거나 빠질 수 있는 상태는 잠금 트랜잭션 안에서 판정한다.
- **G4 실제 실패만 처리**: 실패 처리는 운영에서 어떻게 생기는지 한 문장으로 말할 수 있을 때만 둔다. 허용하는 원인은 네트워크, 시간 초과, 401·429·5xx, 동시 실행, 재전송, 배포·마이그레이션 누락, 프로세스 재시작이다.
  - 정상 API나 운영 이벤트로는 만들 수 없어 DB 직접 INSERT나 합성 객체로만 재현되는 상태는 불가능 경로다. 처리 코드도 시험도 두지 않는다. 협력 객체를 대신하는 가짜 저장소는 이 합성 객체에 해당하지 않고, DB 제약 자체를 시험하는 직접 INSERT는 예외다.
  - 불가능 경로를 막는 throw가 오히려 외부 입력을 잡히지 않은 500으로 만들면 지운다. 예: 정규 JSON의 유한수 throw는 `1e400` 본문을 500으로 만들고, 지우면 digest 불일치 422나 스키마 400으로 끝난다.
  - 판정이 끝난 뒤의 부수 정리(예: `response.body?.cancel()`)는 `.catch(() => {})` 한 줄로 두고 전용 시험을 두지 않는다.
- **G5 주석**: 주석은 코드로 드러나지 않는 "왜"만 적는다. 예: 보안상 이유(`redirect: 'manual'`), 순서 제약(원본 먼저 저장). 상태 코드 표와 흐름 설명은 계약 파일이나 `docs/standards`의 정본 한 곳에만 쓰고, 다른 곳에서는 링크만 건다.
- **판정 방법**: 새 검사·분기마다 입력 출처를 거슬러 올라간다. 같은 조건을 이미 검사하거나 보장한 곳(생성자, 파서, DB 제약)이 있으면 위반이고, 그 위치를 파일:줄로 적는다. 실패 처리는 운영에서 생기는 경로를 한 문장으로 적지 못하면 위반이다.

## 4. import 경계 (자동 강제)

- **B-1 기능 캡슐화**: 다른 기능은 `<기능>.module.ts`와 `<기능>.service.ts`만 import한다. `dto/`·`domain/`·`repository/`·`schema/`·`client/`·`guard/`·`pipe/`와 Controller는 내부다. `src` 루트(`app.module.ts`·`cli.ts`)도 같은 규칙을 따른다.
  - **Guard·Pipe 예외(유일)**: 다른 기능에 실제로 적용할 Guard·Pipe는, 쓰는 기능의 `<기능>.controller.ts`가 소유 기능의 올바른 단수 경로(`modules/<소유>/guard/*.guard.ts`, `modules/<소유>/pipe/*.pipe.ts`)에서 그 **클래스만** 직접 import하고, Controller(클래스·메서드)에 `@UseGuards()`·`@UsePipes()` 또는 Nest 매개변수 Pipe 지원 지점(`@Param(…, XxxPipe)` 등)으로 명시한다. 예: `DiscoveryController`의 `import { AdminAuthGuard } from '../admin-auth/guard/admin-auth.guard.js'` + `@UseGuards(AdminAuthGuard)`.
  - 같은 파일에 있더라도 공유 유틸·DI 토큰·내부 타입은 예외가 아니다(다른 기능이 가져오지 않는다). Controller 밖의 파일(Service·Repository·Domain 등)과 `src` 루트 진입점(`app.module.ts`·`cli.ts`)은 다른 기능의 Guard·Pipe도 import하지 않는다. 이 예외는 B-2 금지 쌍과 B-3 순환 금지를 풀지 않는다.
  - Guard가 의존하는 provider는 소유 모듈이 제공한다. 관리자 세션 검증기는 `@Global` AdminAuthModule이 `ADMIN_SESSION_VERIFIER`로 제공하고, 그 모듈이 없는 컨텍스트(CLI 등)에서 Guard는 모두 거부한다.
  - 아키텍처 테스트는 경로만 검사한다(다른 기능 Controller → 올바른 단수 경로 Guard·Pipe 파일). 가져온 이름이 Guard·Pipe 클래스이고 데코레이터로 명시됐는지는 검수(체크리스트 B7)에서 확인한다.
- **B-2 Discovery ↔ Catalog 직접 의존 금지**: 두 기능은 서로 어떤 파일도 import하지 않는다(Outbox·상위 오케스트레이션으로 연결).
  - `ops`는 맨 위 오케스트레이션이다: 일일 요약을 위해 discovery·pipeline·catalog의 Service를 읽고, 아무 기능도 ops를 import하지 않는다(순환 없음).
- **B-3 순환 의존과 `forwardRef` 금지**.
- **B-4 `domain/` 순수성**: 같은 기능의 `domain/`·`dto/`, `common/util/`, `@aitube/contracts`만 import한다.
- **B-5 `common/` 순수성**: `common/`은 `modules/*`를 import하지 않고 기능 이름을 문자열로 하드코딩하지 않는다. 기능 이름과 철자가 겹치는 외부 표준 키(OTel 로그 필드 `http.response.status_code`, YouTube Data API 리소스 이름 `search`)만 리터럴 전체 일치로 예외다(아키텍처 테스트 `COMMON_EXTERNAL_KEY_LITERALS`).
- **설정 경계**: `process.env`는 `src/common/config/`에서만 읽는다. 나머지는 DI로 타입 지정 설정을 받는다.

## 5. 설정 (`src/common/config/`)

- `api-config.ts`: 환경 읽기 함수와 설정 타입을 둔다. 함수는 `env` 인자(기본 `process.env`)로 순수 테스트가 가능하다.
- `api-config.module.ts`: `ApiConfigModule.forFeature('http' | 'database' | 'mongo' | 'youtube' | 'adminAuth' | 'redis' | 'relay' | 'reconcile' | 'lease' | 'embedder' | 'queryConcurrency' | 'automationAuth')`로 **필요한 설정 provider만** 등록한다. 토큰은 `HTTP_CONFIG`·`DATABASE_CONFIG`·`MONGO_CONFIG`·`YOUTUBE_CONFIG`·`ADMIN_AUTH_CONFIG`·`REDIS_CONFIG`·`RELAY_CONFIG`·`RECONCILE_CONFIG`·`LEASE_CONFIG`·`EMBEDDER_CONFIG`·`QUERY_CONCURRENCY_CONFIG`·`AUTOMATION_AUTH_CONFIG`이다.
- 소비 위치: `DatabaseModule`(database), `MongoModule`(mongo), `AdminAuthModule`(adminAuth), `PipelineModule`(lease, ROLE=api의 워커 claim·heartbeat), `PipelineRelayModule`(redis·relay·reconcile, ROLE=jobs만), `AppModule`(http, `main.ts`가 `app.get(HTTP_CONFIG)`로 읽음). `YouTubeModule`(`common/youtube/`)은 `YOUTUBE_CONFIG`와 원본 로그 저장소를 제공한다. `DiscoveryModule`·`DiscoveryCollectionModule`의 수집 서비스와 `CatalogStatsSchedulerModule`(ROLE=jobs)의 통계 수집 서비스가 이 토큰을 주입받는다. `main.ts`는 `readRole()`로 ROLE을 읽는다. `SearchModule`(embedder·queryConcurrency, ROLE=api의 공개 검색)과 `SearchIndexModule`(embedder, ROLE=jobs의 검색 색인 실행기와 `search:*` CLI)이 `EMBEDDER_CONFIG`를 쓴다. `OpsModule`(automationAuth, ROLE=api의 운영 API `OpsAuthGuard`)이 `AUTOMATION_AUTH_CONFIG`를 쓴다.
- 환경 전체를 한 번에 검증하지 않는다. 각 설정은 그 설정을 쓰는 컨텍스트에서만 읽는다. `db:migrate` 컨텍스트는 HTTP·Mongo·YouTube·Redis 설정을 만들지 않고, HTTP 서버(ROLE=api)·재평가는 YouTube 키·Redis 설정을 요구하지 않고, `worker:*`·`settings:*`·`jobs:*` CLI는 DB 설정만 쓴다(lease 설정 불필요).
- 값 규칙:

| 설정                         | 기본값·규칙                                                                                                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HOST`                       | 비면 `127.0.0.1`                                                                                                                                                                    |
| `PORT`                       | 비면 `3001`. 0~65535 정수만(0은 임의 포트), 그 밖은 부팅 실패                                                                                                                       |
| `DATABASE_URL`               | 비면 로컬 Compose 값. 드라이버가 받는 형식을 그대로 넘긴다(새 파서로 제한하지 않음)                                                                                                 |
| `MONGODB_URI`                | 비면 로컬 Compose 값. 드라이버에 그대로 넘긴다                                                                                                                                      |
| `YOUTUBE_API_KEY`            | 앞뒤 공백 제거, 비면 `null`. 수집 실행 시점에만 필요하며, 없으면 수집하지 않음                                                                                                      |
| `ROLE`                       | 비면 `api`. `api`·`jobs` 외의 값은 기동 실패                                                                                                                                        |
| `DATABASE_POOL_MAX_API`      | ROLE=api(와 ROLE 없는 CLI)의 pg 풀 최대 연결 수. 비면 10, 1~100 정수                                                                                                                |
| `DATABASE_POOL_MAX_JOBS`     | ROLE=jobs의 pg 풀 최대 연결 수. 비면 2, 1~100 정수                                                                                                                                  |
| `REDIS_URL`                  | ROLE=jobs 필수(기본값 없음, 없으면 기동 실패: fail-closed). `redis://`·`rediss://`만                                                                                                |
| `REDIS_COMMAND_TIMEOUT_MS`   | Redis 명령·큐 발행 대기 상한. 비면 5000, 100~60000 정수                                                                                                                             |
| `RELAY_INTERVAL_MS`          | outbox relay 폴링 주기. 비면 1000, 100~60000 정수                                                                                                                                   |
| `RELAY_BATCH_SIZE`           | relay 한 트랜잭션의 최대 행 수. 비면 50, 1~1000 정수                                                                                                                                |
| `RECONCILE_INTERVAL_MS`      | 고아 잡 reconciler 주기(ROLE=jobs). 비면 300000(5분), 1000~3600000 정수                                                                                                             |
| `RECONCILE_STALE_AFTER_MS`   | 마지막 변경(`updated_at`) 뒤 이만큼 지난 잡만 고아 후보로 본다. 비면 1800000(30분), 60000~86400000 정수                                                                             |
| `LEASE_TTL_MS`               | 워커 lease 수명(claim·heartbeat 연장 단위). 비면 60000, 10000~600000 정수                                                                                                           |
| `JOB_DEADLINE_TRANSCRIBE_MS` | 전사 잡 절대 기한(claim 때 정함, 연장 불가). 비면 1800000(30분), 60000~86400000 정수, `LEASE_TTL_MS`보다 커야 함                                                                    |
| `JOB_DEADLINE_SUMMARIZE_MS`  | 요약 잡 절대 기한. 비면 1800000(30분), 범위·조건은 전사와 같음                                                                                                                      |
| `EMBEDDER_URL`               | ROLE=api·ROLE=jobs·`search:*` CLI 필수(`search:backfill-terms`는 예외, embedder를 부르지 않음. 기본값 없음, 없으면 기동 실패). 사용자 정보 없는 `http://`·`https://`, origin만 쓴다 |
| `QUERY_MAX_CONCURRENCY`      | 공개 검색(ROLE=api) 동시 실행 수([§7.3](#73-공개-검색-get-search)). 비면 4, 1~64 정수                                                                                               |
| `QUERY_QUEUE_LIMIT`          | 공개 검색 대기열 길이. 비면 10, 0~1000 정수(0이면 대기 없이 바로 503)                                                                                                               |
| `QUERY_QUEUE_TIMEOUT_MS`     | 공개 검색 대기 상한. 비면 1000, 100~10000 정수                                                                                                                                      |
| `AUTOMATION_API_TOKEN`       | ROLE=api 운영 API(`/ops/*`, 소비자 n8n)의 Bearer 토큰. 비면 `/ops/*` 전부 401(fail closed), 32자 이상, 공백 문자가 있으면 설정 오류. 원문은 비교 때 SHA-256만 쓴다                  |

- 설정 오류 메시지에 비밀 원문(URI·비밀번호·키)을 싣지 않는다.

## 6. 인프라 라이프사이클

- Postgres Pool·MongoClient·Redis(BullMQ 큐)는 부팅 때 연결하지 않는다. 각 쓰는 쪽이 첫 사용 때 연결하고(Redis는 첫 발행 때), 모듈·provider의 `onApplicationShutdown`이 닫는다. relay·reconciler·채널 수집 예약·영상 통계 수집·검색 색인 루프는 `beforeApplicationShutdown`에서 먼저 멈춰 진행 중 배치·주기를 끝낸 뒤 큐 연결이 닫힌다.
- 수집 순서는 키 확인 → Postgres 사전 점검 → Mongo 연결·인덱스 확인 → 외부 API이다. 원본 저장에 실패하면 가공 데이터를 쓰지 않는다(fail-closed).
- Mongo·DB 오류는 `common/`의 정제 함수(`common/mongo/mongo-error.ts` 등)로 자격 증명을 지운 메시지만 내보내고, 원본 예외를 `cause`로 붙이지 않는다.
- CLI 명령은 그 명령에 필요한 모듈만 import한 애플리케이션 컨텍스트로 실행한다.

## 6.1 로그

- **형식**: 동기 stdout 한 줄 JSON(사건 하나 = 한 줄, 파일 쓰기·transport·worker thread 없음. pino 기본 stdout 대상은 비동기라 Nest 종료 훅의 신호 재종료 때 마지막 줄이 사라진다), 필드 이름은 OpenTelemetry semantic conventions. `level`은 글자(`info`·`warn`·`error` 등), `time`은 ISO 8601 UTC, `msg`, base는 `service.name`(`aitube-api`·`aitube-jobs`, 워커 `aitube-worker`)만이다(pid·hostname 없음). 레벨은 info 고정(env 없음). 형식은 api `common/logging/log-format.ts`, 워커 `common/logging/log-format.ts` 한 곳씩에서만 정한다(두 앱 공용 패키지 없음). `redact`로 `authorization`·`cookie`·`set-cookie` 헤더 경로(`err` 안 포함)를 지운다(허용 목록이 1차 방어).
- **web·admin**: web 서버(`aitube-web`)와 admin 서버(`aitube-admin`)도 같은 형식이다. 정본은 [웹 구조 §8](./web-structure.md#8-서버-로그)(`packages/web-shared/src/server-logger.ts`, 앱이 `service.name`을 넘긴다).
- **Nest 로거**: 기존 `new Logger(...)` 호출은 그대로 두고 nestjs-pino로 출력만 바꾼다. `main.ts`가 `bufferLogs: true`로 부팅 로그를 모았다가 `app.useLogger(app.get(Logger))`(nestjs-pino)로 설치해 JSON으로 내보낸다. 컨텍스트는 nestjs-pino 기본 `context` 필드다. 시험이 `BootstrapOptions.logger`를 넘기면 그 로거를 쓰고 api는 루트 pino 출력(접근 로그 포함)을 끈다. 모듈을 만들다 실패한 부팅 오류는 pino 설치 전이라 Nest 기본 로거로 나온다.
- **접근 로그(ROLE=api)**: `common/http/access-log.middleware.ts`(pino-http)를 `configureHttpApp`이 본문 파서보다 먼저 `app.use`로 등록해 본문 파서 413·400, 가드 401, 라우트 없음 404, 정상 응답 모두 응답 종료 시 정확히 한 줄을 남긴다(Nest 모듈 미들웨어는 `useBodyParser` 뒤에 붙어 본문 파서가 끝낸 응답을 보지 못한다). 레벨은 5xx error, 4xx warn, 그 밖 info. 필드는 허용 목록 `http.request.method`·`url.path`(쿼리·호스트·사용자 정보 제외, origin-form 철자 유지)·`http.response.status_code`·`http.server.request.duration`(초)과 `request.id`(pino-http 기본 genReqId)뿐이고, 메시지는 `METHOD 경로 상태코드`다. 기본 `req`·`res` 직렬화(헤더·쿼리·IP·원격 포트)는 싣지 않는다. 로거 모듈(nestjs-pino `useExisting`)이 그 요청 로거를 이어 요청 중의 앱 로그에도 같은 `request.id`가 붙는다. ROLE=jobs는 접근 로그 없이 같은 형식의 앱 로그만 낸다. CLI(`cli.ts`) 출력은 운영자용 텍스트로 둔다.
- **워커**: 감독 프로세스의 Nest 로그와 잡 자식 프로세스(부모 stdout을 물려받음)의 로그 모두 같은 형식의 pino를 쓴다(자식은 `client/job-child-logger.ts`). 큐 소비 잡 로그는 `job.id`(jobKey)·`job.generation`을, 시작 로그는 `video.id`·`job.type`(kind)·`lease.epoch`도 구조화 필드로 싣는다(§12 로그 규칙).

## 7. 큐·Outbox (ADR 0004)

- 작업 상태의 원천은 Postgres다. **업무 트랜잭션**(잡 생성·상태 변경)은 큐에 직접 넣지 않고 같은 트랜잭션에 Outbox 행만 쓴다(이중 쓰기 금지).
- 큐 발행은 이미 커밋된 Outbox 행을 처리하는 **relay(디스패처)의 잠금 트랜잭션** 안에서만 허용한다: `SELECT … WHERE relayed_at IS NULL ORDER BY id LIMIT n FOR UPDATE SKIP LOCKED` → 행마다 발행 → 발행이 성공한 행만 `relayed_at = NOW()` → 커밋. 실패하면 배치를 롤백하고 다음 주기에 같은 jobId(`<job_key>-g<generation>`)로 다시 발행해 큐가 중복을 흡수한다(at-least-once). relay는 ROLE=jobs에서만 돈다(`modules/pipeline`의 `PipelineRelayService`·`client/job-queue.client.ts`).
- **워커 lease(claim·heartbeat, fencing)**: 워커는 실행 전에 `POST /internal/jobs/:jobKey/claim`으로 lease를 받고 `…/heartbeat`로 연장한다(ROLE=api, `modules/pipeline`의 `WorkerAuthGuard`·`PipelineInternalController`·`PipelineLeaseService`). 판정은 잡 행을 `SELECT … FOR UPDATE`로 잠근 뒤 주입된 서버 시계(`LEASE_CLOCK`) 값 하나로 한다(DB `NOW()`·워커 시계 미사용, 유효 조건은 `만료 시각 > now`). claim 200만 `lease_epoch`·`attempt`를 올린다(lease 만료 뒤 재claim도 한 번으로 센다). 워커 토큰(`pipeline.workers`)과 lease 토큰은 SHA-256 해시만 저장하고 원문은 등록 CLI 출력·claim 응답에서 한 번만 준다. 거절 응답은 계약(`@aitube/job-contracts` lease)의 사유만 담고 세부 원인은 서버 로그에만 남긴다.
- **요약 잡 실행 입력**: 워커는 DB를 읽지 않으므로 summarize 잡의 claim 200 응답에는 `input: { title, segments }`가 더 있다(`summarizeJobInputSchema`, transcribe 응답에는 없다). `segments`는 `params.transcriptJobKey`의 최신 세대 전사 리비전 세그먼트를 정수 ms에서 초로 되돌린 값(`msToSeconds`, 전사 결과 계약의 세그먼트 형태)이고, `title`은 discovery가 수집한 영상 제목(`DiscoveryVideoModule`의 `DiscoveryVideoService`, `discovery.channel_videos.title`)이며 수집하지 않은 영상이면 빈 문자열이다. 둘 다 claim 커밋 뒤 잡 행 잠금 밖에서 읽는다(리비전은 불변이고 제목은 실행 입력일 뿐이다). summarize 잡은 전사 리비전을 쓰는 complete 트랜잭션에서만 만들어지므로 리비전이 없는 경우를 따로 처리하지 않는다(§3.2 G4).
- **분류 잡 실행 입력**: classify의 claim 200 응답은 `title`, `description`, `oneLine`, `keyPoints`, 빈 `examples` 배열을 싣는다. claim 커밋 뒤 discovery의 영상 제목·설명(수집하지 않은 영상은 각각 빈 문자열)과 영상의 최신 요약 리비전(저장 시각·ID 내림차순)을 읽는다. 분류 잡은 요약 리비전을 쓰는 트랜잭션에서 만들어진다. 분류의 절대 기한은 `JOB_DEADLINE_SUMMARIZE_MS`를 공유한다.
- **완료(complete)·영수증**: 워커는 결과를 `POST /internal/jobs/:jobKey/complete`로 낸다(`PipelineCompletionService`·`JobCompletionRepository`). 서버는 잠그기 전에 `@aitube/job-contracts`의 `resultDigest`(키 정렬 정규 JSON의 SHA-256)로 digest를 다시 계산해 다르면 422로 끝내고, 잡 행 `FOR UPDATE` 뒤 lease 판정(`listLeaseMismatches`, heartbeat와 같은 조건)을 한다. 승인되면 한 트랜잭션에서 결과 리비전(불변, UPDATE 경로 없음) → 완료 영수증(`(job_key, generation)` 유일) → 잡 `COMPLETED`·lease 정리 → 후속 잡 INSERT를 쓴다. 같은 키의 후속 잡이 이미 있으면 끝난(COMPLETED·FAILED·CANCELLED) 잡만 같은 문장(`ON CONFLICT DO UPDATE … WHERE`)에서 `QUEUED`·`attempt = 0`·`generation + 1`·실패 기록 삭제로 다시 대기시키고, 진행 중(QUEUED·RUNNING)이면 그대로 둔다. outbox는 새로 만들었거나 다시 대기시켰을 때만 쓴다. 같은 lease·같은 digest 재전송은 기존 영수증을 200으로 다시 준다(멱등). 후속 summarize 잡의 요약 모델은 DB 설정(`pipeline.pipeline_settings` 단일 행, CLI `settings:summary-model`)에서 읽고, job_key는 `summarize-<videoId 11자>-<whisperModel>--<encodeURIComponent(summaryModel)>`다(`@aitube/job-contracts` `summarizeJobKey`, 콜론 없음, 세 값과 전역 1:1). 요약 완료는 같은 요약 모델의 후속 classify 잡을 대기시키며, 키는 `classifyJobKey`가 만든다. classify 결과는 잡의 모델과 대조한 뒤 분류 리비전과 영수증을 남긴다. 영수증은 전사·요약·분류 리비전 ID 중 하나에 연결된다. 키가 같으면 params도 같으므로 이미 있는 잡의 params를 다시 대조하지 않는다(§3.2 G2).
- **전사 반복 감지**: whisper가 같은 문장·어구를 되풀이한 전사는 저장하되 요약하지 않는다. transcribe complete는 잠그기 전에 정규화 전사 segments로 반복을 판정한다(`domain/transcript-repetition.ts` `findTranscriptRepetition`). 비교는 공백·문장부호를 지우고 대소문자를 무시한 텍스트로 하고(정규화해 빈 구간은 제외), 정규화 텍스트가 같은 구간이 연속 5개 이상(규칙 A)이거나 한 구간 안에서 같은 어구(공백으로 나눈 토큰 1개 이상)가 연속 8회 이상(규칙 B)이면 반복이다. 기준값은 `TRANSCRIPT_REPETITION_THRESHOLDS` 한 곳에 있다. 처음 감지된 구간 `{ startSec, endSec, firstSegmentIndex, repeats }`를 전사 리비전 `repetition`(jsonb, 정상은 NULL)에 싣고, 반복이면 후속 summarize 잡·outbox를 쓰지 않는다(리비전·영수증·잡 COMPLETED·replay·lease 판정은 같다). 승인 로그에는 구간 시각·횟수만 남긴다(전사 문장 없음). 관리자 잡 목록(`AdminVideoJobs.transcriptRepetition`)은 전사 잡의 최신 세대 리비전 값을 준다. 다시 돌리려면 재전사(rerun)로 새 세대를 만들고, 새 세대가 정상이면 위 complete 규칙으로 요약이 따라온다.
- **관리자 잡 목록**: `GET /admin/pipeline/jobs?status=&sort=&size=&page=`(관리자, 계약 `AdminJobListResponse`)는 영상 1개 = 1행이다. 조회수·좋아요 정렬에 catalog 통계(`video_stats`)가 필요하고 pipeline은 catalog를 import할 수 없어(B-3) **catalog가 조립한다**(`AdminJobListController`·`AdminJobListService`·`repository/admin-job-list.repository.ts`, 경로는 그대로).
  - pipeline은 `PipelineJobListModule`의 `PipelineJobListService`(`repository/job-list.repository.ts`)로 필터를 건 후보 서브쿼리(videoId·최종 처리 시각 = 대표 전사·요약 잡 중 늦은 변경·게시 시각)와, catalog가 고른 한 쪽 영상들의 대표 잡 행(`selectLatestJobPerVideo`, 전사 반복, 수집 영상 정보)을 준다.
  - catalog는 후보에 공개 피드와 같은 통계 열(`buildPublicStatsFields`: 정기 갱신 우선, 없으면 수집 시점 값)을 붙여 DB에서 정렬한다. 정렬은 모두 내림차순·`NULLS LAST`·동점 videoId 오름차순이고, `OFFSET (page - 1) × size`·`LIMIT size`와 같은 후보의 `COUNT(*)`(total)를 한 번씩 읽는다. 표시하는 게시 시각·조회수·좋아요는 정렬 키와 같은 값이다.
  - 쿼리: `status` = all·active·failed, `sort` = processed(기본)·uploaded·views·likes, `size` ∈ {10, 30, 50, 100}(기본 50), `page` 1~10000(기본 1). 잘못된 값은 400(관리자 웹이 기본값으로 정규화해 보낸다). 끝을 넘는 page는 빈 items와 total이다. 현 규모(수천 편)라 OFFSET과 새 인덱스 없음을 택했다.
- **관리자 결과 상세**: `GET /admin/pipeline/videos/:videoId/result?transcriptGeneration=&summaryGeneration=`(관리자, 계약 `AdminVideoResultResponse`)는 관리자 잡 목록과 같은 대표 잡(`selectLatestJobPerVideo`, 종류별 마지막 변경 잡)의 전사·요약 리비전(세대를 주지 않으면 최신)과 리비전이 있는 세대 목록을 준다. 리비전이 없으면 null, 전사 잡이 없거나 요청한 세대의 리비전이 없으면 404, 형식 오류는 400이다. 요약 본문은 `@aitube/contracts` 형태로 옮겨 싣는다(`repository/video-result.mapper.ts`).
- **실패 종료(FAILED)**: 잡의 실패 종료 상태는 `FAILED`다. 실패 기록은 `jobs.failure_kind`(`@aitube/job-contracts` `JOB_FAILURE_KINDS`)·`failure_stage`(`JOB_FAILURE_STAGES`, 단계 없는 실패는 NULL)·`failed_at`뿐이고 오류 원문·도구 출력은 저장하지 않는다. 불변식은 DB CHECK다: FAILED면 lease(토큰·소유자·만료·기한)를 정리하고 kind·시각이 있으며(`jobs_failed_check`), 그 밖의 상태에는 실패 기록이 없다(`jobs_failure_cleared_check`). epoch·`claimed_at`·attempt는 이력으로 남는다. FAILED가 되는 경로는 셋이다(셋째는 아래 **고아 잡 reconciler**의 세대 상한).
  - **claim 시도 상한**: 잡당 claim 200은 `MAX_JOB_ATTEMPTS`(3)번이다. claim을 이미 3번 받은 잡의 다음 claim(lease가 만료됐거나 QUEUED일 때)은 같은 잠금 트랜잭션에서 잡을 FAILED(`attempts-exhausted`, 단계 없음)로 바꾸고 410 `failed`로 거절한다. lease가 유효한 동안은 423(마지막 시도를 끊지 않는다). 이미 FAILED인 잡(같은 세대)의 claim은 쓰지 않고 410이다. 워커는 410이면 BullMQ 잡을 ACK한다.
  - **fail(영구 실패)**: 워커는 다시 실행해도 결과가 같은 실패(`PERMANENT_FAILURE_KINDS`: yt2script `video-unavailable`·`live-stream`·`invalid-input`, 실행기가 실행하지 않는 잡 `unsupported-job`)를 `POST /internal/jobs/:jobKey/fail`(세대·epoch·lease 토큰 + `{ kind, stage }`, `PipelineFailureService`·`PipelineRepository.failJob`)로 낸다. 잡 행 `FOR UPDATE` 뒤 complete와 같은 lease 판정(`listLeaseMismatches`)을 통과하면 잡을 FAILED로 끝내고 200(잡·세대·epoch·kind·단계·`failedAt`)이다. 같은 세대·epoch·kind·단계로 이미 FAILED면 기존 기록을 200으로 다시 준다(멱등, FAILED는 토큰을 지우므로 epoch로 대조한다). 그 밖은 409 lease-lost, 잡이 없으면 404이고 아무것도 쓰지 않는다. 그 밖의 실패(`tool-missing`·전사·요약 실패 등)는 fail 없이 미뤄 시도 상한에서 끝난다.
  - **운영자 재시도(CLI)**: `jobs:failed`는 FAILED 잡을 최근 실패 순으로 출력한다(jobKey·종류·세대·attempt·kind@단계·실패 시각). `jobs:retry <jobKey>`는 FAILED·CANCELLED 잡만 한 트랜잭션에서 `QUEUED`·`attempt = 0`·`generation + 1`·실패 기록 삭제와 새 세대 outbox 1행을 쓴다(조건부 UPDATE라 동시 재시도는 한 번만 성공). 이전 세대의 큐 잡은 claim에서 409 superseded로 ACK되고 relay가 새 세대를 발행한다. FAILED·CANCELLED가 아닌 잡은 거절한다.
  - **재전사(rerun)**: `POST /admin/pipeline/jobs/:jobKey/rerun`(관리자)과 CLI `jobs:rerun <jobKey>`는 끝난(COMPLETED·FAILED·CANCELLED) 전사 잡을 같은 방식(`QUEUED`·`attempt = 0`·`generation + 1`·실패 기록 삭제·새 세대 outbox 1행)으로 다시 실행한다(`PipelineRepository.rerunTranscribeJob`). 이전 세대 리비전은 지우지 않고 새 세대 리비전이 `(job_key, generation)` 유일로 쌓이며, 소비처는 최신 세대 리비전을 읽는다. 같은 영상의 요약 잡이 QUEUED·RUNNING이면 거절한다(요약이 읽을 전사 세대가 실행 중에 바뀌지 않게). 판정은 전사 행 → 같은 영상의 요약 행 순서로 `FOR UPDATE` 잠근 뒤 한다(complete가 전사 행을 잠근 채 요약 잡을 만드는 순서와 같다). 요약 잡 키·없는 키·진행 중 전사는 409(`JobRetryError`, 계약 `AdminJobRerunResponse`)이고 아무것도 쓰지 않는다. 새 전사가 완료되면 위 complete 규칙으로 요약이 새 세대로 다시 대기한다. 세대 상한은 없다.
- **고아 잡 reconciler**: 큐에서 사라졌거나 끝났는데 DB는 끝나지 않은 잡(고아)을 새 세대로 다시 발행한다. 고아는 Redis 데이터 유실(BullMQ 기록 없음)과 워커의 미룸 쓰기 실패(BullMQ `failed`)로 생긴다. 워커 사망은 BullMQ stalled 재전달이, 미발행 outbox는 relay가 처리하므로 reconciler 대상이 아니다. ROLE=jobs의 `PipelineReconcilerService`가 relay와 같은 수명주기(부팅 시작, 종료 시 진행 중 주기 대기)로 `RECONCILE_INTERVAL_MS`마다 돈다. 기준 시각은 lease 판정과 같은 서버 시계(`LEASE_CLOCK`)다.
  - 후보(DB, `PipelineRepository.listOrphanCandidates`): `QUEUED`·`RUNNING`이고 lease가 무효(없음·만료·절대 기한 경과)이며, `updated_at`이 `RECONCILE_STALE_AFTER_MS` 이전이고, 그 잡의 미발행 outbox 행이 없다.
  - 판정(`domain/reconcile.ts` `decideOrphan`): 후보마다 큐 포트 `findDispatchJobState`(발행과 같은 연결·`REDIS_COMMAND_TIMEOUT_MS` 상한)로 그 세대 jobId의 BullMQ 상태를 읽는다. 기록이 없거나 `completed`·`failed`면 고아이고, 그 밖(waiting·delayed·active 등)은 건드리지 않는다. Redis 조회가 실패하면 그 주기의 나머지를 건너뛴다(복구하지 않고 다음 주기에 다시 본다).
  - 복구: 한 트랜잭션의 조건부 UPDATE(관찰한 세대 그대로·비종료·lease 무효를 다시 확인)로 `QUEUED`·`generation + 1`·lease 정리(attempt·epoch·`claimed_at` 유지)와 새 세대 outbox 1행을 쓴다(`requeueOrphanJob`). 관찰 뒤 claim·complete·fail·다른 복구가 끼었으면 조건이 맞지 않아 아무것도 쓰지 않는다. 큐에 직접 넣지 않고 relay가 발행한다. 이전 세대의 큐 잡이 다시 나타나도 claim에서 409 superseded로 ACK된다.
  - 세대 상한: 이미 `MAX_ORPHAN_GENERATION`(8) 세대인 고아는 더 올리지 않고 같은 조건부 UPDATE로 FAILED(`orphan-exhausted`, 단계 없음)로 끝낸다(`failOrphanJob`, outbox 없음). 운영자 재시도(`jobs:retry`)는 상한이 없다.
  - 로그: 복구마다 경고 1줄(jobKey, 세대 전→후 또는 FAILED, BullMQ 상태), 복구가 1건 이상인 주기만 요약 1줄. 주기 실패는 정제된 메시지(코드만)만 남긴다(접속 URL·비밀번호 없음).
- **취소(CANCELLED)**: 승인이 취소된(보류·거절·초기화) 채널 수집 영상의 **대기(QUEUED)** 잡만 `CANCELLED`가 된다(RUNNING·종료 잡은 그대로). CANCELLED는 lease가 없고(`jobs_cancelled_lease_check`) 끝난 상태다: claim은 409 superseded(워커 ACK), reconciler 후보가 아니다. 운영자 재시도(`jobs:retry`·관리자 재시도)는 FAILED와 같은 규칙으로 CANCELLED도 새 세대로 되돌리고, 재전사(rerun)·후속 요약 재대기도 COMPLETED·FAILED와 같이 CANCELLED를 받는다. 같은 영상을 재승인 수집하면 CANCELLED 잡은 새 세대로 다시 대기한다.
- **채널 수집 기능**: `PipelineChannelCollectionService.collectChannel(channelId, reason, roundId)`(reason `approval_schedule`·`manual`·`scheduled`, 정기 수집만 회차 ID `round_id`를 잇는다)이 승인 상태 확인 → 업로드 목록 조회·선별 → 저장 → 전사 잡 생성 → 결과 기록을 한 번에 한다. 시작(`discovery.channel_collections` running 행)은 후보 행 `FOR UPDATE` 뒤 최신 판정이 승인이고 같은 채널 running이 없을 때만 한다(채널당 running 하나는 부분 UNIQUE도 지킨다). YouTube 단계(목록 `playlistItems.list` 50편 페이지·`videos.list`, 최근 3달·최신순·쇼츠(180초 이하)·생방송·예정 제외·최대 30편)는 discovery `DiscoveryCollectionService`가 하고, 일시 오류는 2·4·8초 간격으로 최대 3번 다시 부른다(쿼터 초과·원본 저장 실패는 바로 실패). 잡은 `CollectionJobRepository`가 outbox 행만 쓴다(전사 잡이 이미 있는 영상은 건너뜀). 완료 행은 고른 영상 수(`video_count`)와 별도로 전사 잡이 새로 생긴 영상 수(`new_video_count`, 재대기·건너뜀 제외, 열 추가 전 행은 NULL)를 남긴다(pipeline이 잡 생성 결과를 discovery `completeCollection`에 넘김). 실패는 코드·재시도 횟수만 남긴다. 수집 중 프로세스가 끝나 10분 넘게 남은 running은 interrupted 실패로 끝낸다. 수동 수집 API가 생기면 `PipelineChannelCollectionModule`을 import해 같은 메서드를 부른다.
- **승인 예약 실행기**: 승인 판정 저장 트랜잭션이 `discovery.collection_schedules`에 판정 시각 + 5분 예약을 만들고, 같은 채널의 다음 판정은 실행 전 예약을 skipped로 끝낸다. ROLE=jobs의 `PipelineCollectionSchedulerService`(relay와 같은 수명주기, 30초 주기)가 시각이 된 예약을 `FOR UPDATE SKIP LOCKED`로 한 번만 집어 fired로 바꾼 뒤 채널 수집 기능을 부르고 시작한 수집을 예약에 잇는다(시작하지 않았으면 skipped). 같은 주기에서 승인 취소 표시(`revoked_at`, 판정 저장이 씀)가 있는 끝난 수집마다 그 채널 수집 영상의 QUEUED 잡을 CANCELLED로 바꾸고(그사이 재승인됐으면 바꾸지 않고) 처리를 기록한다. 판정 저장(ROLE=api)은 pipeline을 부르지 않으므로 취소는 최대 한 주기 늦다.
- **정기 수집 실행기**: ROLE=jobs의 `PipelinePeriodicCollectionService`가 예정 시각(Asia/Seoul 0·9·12·15·18·21시, `domain/periodic-collection.ts`)마다 가장 최근 지난 예정 시각 한 회차만 돈다(여러 회차를 놓쳐도 최근 하나). 회차 기록은 discovery 소유 `discovery.periodic_collection_rounds`(예정 시각마다 한 행, `slot_at` UNIQUE)이고 `DiscoveryCollectionService`의 회차 메서드로 쓴다.
  - **맡기**: 승인 채널 목록을 읽은 뒤 회차 행을 `claimed`(`claimed_at` 서버 시계 `LEASE_CLOCK`, 계획 채널 수)로 `INSERT … ON CONFLICT (slot_at) DO NOTHING`한다. 넣지 못하면 이미 맡은(또는 지나간) 회차라 돌지 않는다(재시작·여러 프로세스에서 한 번).
  - **놓친 회차**: 맡기 전에 가장 늦은 회차 행의 예정 시각을 읽고, 그 뒤부터 이번 회차 앞까지의 예정 시각(`listPeriodicSlotsBetween`)을 맡기와 같은 트랜잭션에서 `missed`로 넣는다(`ON CONFLICT DO NOTHING`). 행이 하나도 없으면(첫 배포) 채우지 않는다.
  - **종료**: 채널을 다 돌거나 할당량 초과로 멈추면 결과 수(완료·실패·건너뜀 채널, 새 잡·재대기, 추정 쿼터)와 종료 사유(`completed`·`quota_exceeded`)·`finished_at`으로 `finished`를 쓴다. 맡은 뒤 프로세스가 죽거나 종료 기록이 실패하면 `claimed`로 남는다(중단 판정은 `claimed_at` + 6시간으로 읽는 쪽(RPT-2)이 하고, 정리기는 없다). 상태별 필수 값은 CHECK(`periodic_collection_rounds_state_fields_check`)가 지킨다.
  - jobs 실행기는 하나를 전제로 한다(운영 compose의 jobs 서비스 하나). 여러 개가 서로 다른 회차를 동시에 맡으면 missed 채움끼리 교착(40P01)할 수 있다(그 확인은 실패해 60초 뒤 다시 본다). 같은 회차를 두 번 맡지 않는 것은 실행기 수와 관계없이 `slot_at` UNIQUE가 지킨다.
  - 옛 단일 행 `periodic_collection_schedule`(`last_slot_at`)은 RPT-1a부터 쓰지 않고, 배포 중 남은 옛 jobs 프로세스를 위해 지우지 않는다(삭제는 백로그).
- **본문 한도**: JSON 본문은 전역 기본(body-parser 100kb)을 유지하고, complete 경로만 `COMPLETE_BODY_LIMIT_BYTES`(16MB)다. `main.ts`의 `configureBodyParsers`가 Nest `useBodyParser`로 complete 전용 파서(POST·JSON·Bearer 헤더 형식일 때만)를 기본 파서보다 먼저 등록한다. 새 경로의 한도를 넓힐 때도 전역 한도를 올리지 않고 이 함수에 경로를 더한다.
- 작업 payload에는 식별자와 최소 파라미터만 넣는다. 엔티티 전체 객체, 비밀 값, 개인정보를 넣지 않는다.

## 7.1 공개 카탈로그 API (`modules/catalog`)

`GET /public/videos?cursor=`(목록)와 `GET /public/videos/:videoId`(상세)는 로그인 없는 공개 웹이 읽는 읽기 전용 경로다. 계약은 `@aitube/contracts`의 `PublicVideoListResponse`·`PublicVideoDetail`이다.

- **배치**:
  - 진입점은 `CatalogController`(관리자·워커 가드 없음)이고, 흐름은 `CatalogService`가 맡는다. 공개 규칙(쪽 나누기·커서·응답 조립)은 `catalog/domain/public-video.ts`에 있다.
  - 대표 요약 조회는 데이터 원천(pipeline 스키마의 잡·요약 리비전)을 소유한 pipeline에 남긴다. `PipelineSummaryModule`이 export하는 `PipelineSummaryService`(`repository/latest-summary.repository.ts`)가 맡고, 대표 잡 선택은 관리자 목록·결과 상세와 같은 `selectLatestJobPerVideo`다.
  - 수집 영상 정보(제목·채널 이름·게시 시각, `DiscoveryVideoService.findCollectedVideos`)와 현재 승인 채널 조건은 pipeline이 읽기에 붙인다. catalog는 discovery를 import하지 않는다(B-2).
  - pipeline이 내보내는 값은 pipeline 쪽 읽기 결과 타입(`LatestSummaryHeadline`·`LatestVideoSummary`: 정규화한 요약 전체·리비전 저장 시각·영상 정보)이다. 공개 계약 타입은 catalog만 만든다.
- **공개 규칙**: 영상마다 관리자 화면과 같은 대표 요약 잡의 **최신 세대 요약 리비전**만 보인다. 요약 리비전이 없는 영상(요약 잡 없음·반복으로 요약을 건너뜀·잡 없음)은 목록에서 빠지고 상세는 404다.
- **현재 승인 채널만**: 영상의 채널(승인 채널 수집 `collected_videos` 우선, 없으면 심사용 최근 업로드 `channel_videos`)의 최신 관리자 판정이 승인인 영상만 보인다. 최신이 보류·거절·심사 초기화인 채널의 영상과 채널을 모르는 영상(수동 제출 등)은 목록에서 빠지고 상세는 404다(데이터는 지우지 않고, 재승인하면 다시 보인다). 조건은 discovery가 만든다(`DiscoveryVideoService.buildApprovedChannelVideoCondition`, 최신 판정 = `(created_at desc, id desc)` 첫 행을 읽는 SQL은 `discovery.repository.ts`의 `selectLatestLabelStatus`로 최근 업로드 대상 조회와 공유). pipeline 대표 요약 조회가 같은 SQL 안에서 정렬·LIMIT 전에 걸어 쪽이 비거나 누락되지 않는다. 관리자 화면은 이 조건 없이 모든 영상을 본다.
- **화이트리스트**:
  - catalog domain이 공개 계약 필드만 하나씩 옮겨 응답을 만든다. 읽기 결과·DB 행·관리자 응답 타입은 펼치거나 재사용하지 않는다.
  - 다음은 싣지 않는다: 요약의 운영 값(`model`·`attempts`·`createdAtMs`), 전사 원문·구간, 반복 정보, 잡 상태·실패·세대 목록, 워커 ID, digest, lease.
  - 공개 필드를 늘릴 때는 계약, 매핑, 키 집합 단위 시험(`test/unit/catalog/public-video.test.ts`)을 같은 변경에서 고친다.
- **목록과 커서**:
  - 목록은 `summarizedAt`(요약 리비전 저장 시각) 내림차순, 같으면 videoId 내림차순으로 20건씩 준다. 한 건 더 읽어 다음 쪽이 있으면 `nextCursor`를 준다.
  - 커서는 마지막 항목의 정렬 키 `[summarizedAt, videoId]`(둘 다 응답에 공개된 값) JSON을 base64url로 싼 값이다.
  - 커서를 해석할 수 없거나 videoId가 영상 ID 형식(`VIDEO_ID_PATTERN`, Service가 domain 파서에 넘긴다)이 아니면 400이다. videoId 형식 오류와 알 수 없는 쿼리도 400(전역 `ValidationPipe`)이다.
- **전역 설정**:
  - 접근 로그(메서드·경로·상태·소요 시간과 request.id만, §6.1)와 기본 JSON 본문 파서(GET이라 본문 없음)는 다른 경로와 같이 적용된다.
  - CORS는 켜지 않는다(공개 웹이 서버에서 호출한다).
  - 관리자 가드가 붙이는 `Cache-Control: no-store`는 공개 경로에 없다.
  - 요청 속도 제한은 이 경로에 없다(배포 단계 과제). 공개 검색은 따로 제한한다([§7.3](#73-공개-검색-get-search)).

## 7.2 검색 색인 (`modules/search`)

공개 검색(S-3)이 읽는 색인을 만든다. 질의 API·공개 범위 필터는 조회 쪽 일이다.

- **원천**: 영상마다 대표 요약 잡(`selectLatestJobPerVideo`)의 최신 세대 요약 리비전과, 대표 전사 잡의 **반복이 아닌** 최신 세대 전사 리비전, discovery 수집 제목(없으면 빈 문자열)이다. 요약 리비전이 없는 영상은 공개되지 않으므로 원천이 아니다. pipeline이 `PipelineSearchSourceModule`(`PipelineSearchSourceService.buildSearchSources`·`findSearchSource`, `repository/search-source.repository.ts`)로 내보낸다. 승인 채널 조건은 걸지 않는다(조회 시점 필터).
- **대조(ROLE=jobs)**: `SearchIndexSchedulerService`가 1분마다 `SearchIndexService.indexStaleVideos`를 부른다. embedder `/embed` 응답의 `model`로 현재 모델을 알아낸 뒤, 색인 기록(`search.video_index`)이 없거나 전사·요약 리비전 ID(`IS DISTINCT FROM`)·모델이 다른 영상을 video_id 순으로 최대 5편 다시 색인한다. 후보는 지난 주기에 고른 마지막 video_id 뒤에서 고르고 끝에 닿으면 처음부터 돈다(성공 여부와 관계없이 전진, 커서는 메모리에만 두어 재시작하면 처음부터). 늘 실패하는 영상이 앞자리를 차지해도 뒤 영상까지 닿게 하려는 것이다. 영상별 실패는 경고만 남기고 다음 영상으로 넘어간다. 원천 텍스트가 모두 비어 청크가 없으면 청크 0개로 색인 기록만 남긴다. 백필도 같은 경로다. 완료 트랜잭션·outbox는 건드리지 않는다. 주기 실패는 정제된 메시지만 경고로 남기고 다음 주기에 다시 고른다.
- **청킹**(`domain/search-chunk.ts`, 결정적): 세그먼트를 순서대로 묶어 passage 토큰(embedder `/tokenize`, 접두사·특수 토큰 포함)이 320을 처음 넘기 직전에서 끊고, 다음 청크는 앞 청크의 마지막 세그먼트부터 시작한다(1세그먼트 겹침). 토큰 수는 늘린 묶음마다 실제로 센다(합으로 어림하지 않는다). 혼자 480(embedder 문서 한도)을 넘거나 8192자를 넘는 세그먼트는 가운데 근처 공백에서 반으로 나누기를 반복하고, 조각은 원본 시각을 그대로 갖는다. `meta` 청크 = 제목·`oneLine`·`keyPoints`·`details` 내용(줄바꿈으로 이음, 480 초과면 같은 규칙으로 나눔, 시각 없음).
- **교체**: 임베딩을 전부 받은 뒤(`/embed` 8개씩, 질의 대기를 줄이려고 S-1 상한 32보다 작게) 한 트랜잭션에서 그 영상 청크 삭제 → 색인 기록 upsert → 청크 삽입 → 청크별 글자 낱말(`search.chunk_terms`) 삽입을 한다. 낱말 행은 청크 FK `ON DELETE CASCADE`라 청크 삭제와 함께 지워진다. embedder 장애·응답 계약 위반·도중 모델 변경이면 쓰지 않는다. 불변식(`kind`별 시각 유무, `(video_id, kind, chunk_index)` 유일, 청크 → 색인 기록 FK)은 DB 제약이다.
- **글자 낱말**(`domain/search-terms.ts`, 순수, 색인·질의 공용): 한글 연속열은 2-gram(1자 연속열은 그대로), 띄어 쓴 한글 낱말 경계에는 앞 낱말 끝 글자 + 뒤 낱말 첫 글자 2-gram을 더하고, 영숫자 낱말은 소문자 통째로 둔다(색인은 1자 영숫자도 저장한다. 256자를 넘는 영숫자 연속열은 해시·base64 같은 잡음이라 저장하지 않는다: tsvector 낱말 한도 2,047바이트를 넘으면 청크 교체·백필 배치 전체가 실패한다). 위치는 저장하지 않는다(`tsvector` 낱말 집합, GIN `fastupdate=off`). 질의는 낱말마다 그 2-gram을 AND로 묶고, 끝 조사(긴 것부터)를 뗀 형태가 2자 이상이면 그 형태를 쓰고, 2자 미만 낱말은 버린다(이 하한은 질의에만 있다). 공백으로 이웃한 두 조각(한글·영숫자, 예: `클로드 코드로`, `챗 GPT`)은 붙여 쓴 형태(`isPair`)도 하나의 낱말로 더한다.
- **CLI**: `search:reindex`(원천이 있는 모든 영상)와 `search:reindex-video <videoId>`(원천이 없으면 exit 1)는 바뀐 것과 관계없이 같은 경로로 다시 색인한다. `search:backfill-terms`는 저장된 청크 글로 `chunk_terms`만 다시 쓴다(청크 id 순 500개씩, 행 upsert라 여러 번 실행해도 같다, embedder를 부르지 않는다). 0023 배포 직후 한 번 실행한다.
- **embedder 클라이언트**(`client/embedder.client.ts`): Node 내장 `fetch`, 요청당 30초 상한, 재시도 없음. 응답(항목 수·토큰 수·`dimensions` = 384·벡터 길이·유한수)은 여기서 한 번 검사하고, 실패는 `EmbedderRequestError`(경로·상태·사유만)다.

## 7.3 공개 검색 (`GET /search`)

`GET /search?q=`(ROLE=api, 무인증)는 공개 웹(S-4)이 서버에서 부르는 검색이다. 계약은 `@aitube/contracts`의 `SearchResponse`다. 진입점 `SearchController`(`SearchModule`, ROLE=api만), 흐름 `SearchService`, 후보 조회 `repository/search.repository.ts`, 순위·발췌 규칙 `domain/search-result.ts`.

- **입력**: `q`는 앞뒤 공백을 지운 뒤 1~100자, 아니면 400(전역 `ValidationPipe`). 응답 `query`는 지운 값이다.
- **후보**: 벡터와 글자 두 방식으로 각각 최대 30개 청크를 고른다. 공개 영상 ID(`CatalogPublicVideoService.findPublicVideoIds`: 공개 피드와 같은 조각 = pipeline 공개 피드 후보 + 최신 관리자 분류 결정, 최종 분류가 공개 분류)는 요청마다 한 번 읽어(질의 임베딩과 함께 시작) 두 후보 SQL에 배열 파라미터 하나(`video_id = ANY($n::TEXT[])`)로 걸고 Top-N 전에 거른다. 서브쿼리로 넣지 않는 것은 플래너가 그 서브쿼리를 1행으로 추정해 글자 후보는 `chunk_terms` 순차 스캔 + 청크×낱말 조인 필터, 벡터 후보는 영상마다 인덱스 스캔(HNSW 미사용)을 고르기 때문이다(LOAD-2 진단). `IN ($1…$n)`은 영상 수가 늘면 바인드 파라미터 상한(65,535)에 닿는다. 공개 영상이 0개면 후보를 조회하지 않고 빈 결과다. 공개 여부는 요청 시작 때 읽은 목록 기준이며, 요청 도중의 공개 해제는 다음 요청부터 반영된다. 보류·거절 채널, 미분류·분류 없음, 요약 없는 영상은 나오지 않는다.
  - 벡터: embedder `/embed`(`kind: query`, embedder가 `query: ` 접두사를 붙인다. 색인은 `passage: `)로 받은 질의 벡터. 안쪽 질의가 질의와 같은 `model_id`·공개 영상 청크를 cosine 거리순 30개(`ORDER BY 거리 LIMIT 30`, HNSW `chunks_embedding_hnsw_idx` m=16·ef_construction=64를 쓸 수 있는 모양)로 고르고, 바깥 질의가 유사도 0.85 미만을 버리고 거리·청크 id순으로 정렬한다. 30위 경계에서 거리가 정확히 같은 청크가 여럿이면 어느 것이 들어올지는 정하지 않는다(안쪽에 id 정렬을 넣으면 HNSW 순서 스캔을 못 쓴다). 같은 트랜잭션에 `hnsw.ef_search=100`·`hnsw.iterative_scan=relaxed_order`(`set_config(…, TRUE)`)를 둔다. 현재 규모(수천 청크)에서는 플래너가 순차 스캔 + 정확 거리를 고르는 것이 정상이고, 결과는 정확 계산과 같다(DB 시험).
  - 글자(좁은 표 `search.chunk_terms`, 넓은 `chunks` 행은 재정렬할 상위 200개만 읽는다): 질의 낱말마다 표 전체 df를 GIN으로 센다(LIMIT 없음, `ts_stat` 쓰지 않음). 전체 청크 수 N은 색인 기록 `chunk_count` 합이다. df/N이 20%를 넘는 낱말은 버리되 가장 드문 기본 낱말 하나는 남긴다. 낱말을 하나라도 맞힌 공개 영상 청크를 맞힌 낱말 idf(BM25형 `ln(1 + (N − df + 0.5)/(df + 0.5))`) 합으로 줄 세워 상위 200개를 고르고, 그 200개를 `word_similarity(q, text)`로 다시 정렬해 30개를 낸다. 후보마다 idf 커버리지(맞힌 기본 낱말 idf 합 ÷ 질의 기본 낱말 idf 합, 붙여 쓴 형태와 df/N 10% 초과 낱말은 빼고, df 0 낱말은 분모에 남는다)를 함께 돌려준다. 기준이 될 기본 낱말이 하나도 없으면(질의가 흔한 핵심어뿐: AI 말뭉치의 `클로드`·`클로드 코드`·`코딩`) 가장 드문 기본 낱말 하나를 기준으로 잰다. 그러지 않으면 커버리지가 모두 0이라 글자만 모드·벡터 0개 질의에서 핵심어 검색이 빈다. 고유 내용어가 df 0인 무관 질의는 그 낱말이 분모에 남으므로 이 대체를 타지 않는다. 붙여 쓴 복합어(`클로드코드로`)도 2-gram이 같아 찾는다.
  - **무관 질의 컷오프**(`filterKeywordCandidates`, 서비스에서 두 후보 조회가 끝난 뒤): 벡터 후보가 있으면 글자 후보를 그대로 쓴다. 벡터 후보가 0개면(주제 밖 신호) 커버리지 0.5 이상만, 글자만 모드(embedder 실패)면 0.3 이상만 남긴다. 흔한 낱말 하나만 맞은 무관 질의(`감자탕 이번`)가 결과를 내지 않게 하려는 것이다.
  - 값 근거(LOAD-2 실험, 실제 embedder·pgvector 이미지, M-BENCH 영상 30편 392청크, 정답 질문 30개·무관 질문 20개): 하이브리드 Recall@10 22/30(S-3 trigram 0.25는 19/30), 무관 질문 20/20 결과 없음, 글자만 모드 12/30·무관 18/20 결과 없음. 구현 코드 경로로 다시 재도 같다(LOAD-2a). 벡터 하한 0.85는 S-3 값 그대로다(무관 최고 유사도 0.847).
- **순위**(RRF k=60): 청크 점수 = 두 방식 순위 r의 1/(60 + r) 합, 영상 점수 = 그 영상 최고 청크 점수(합산 아님), 영상 점수순(같으면 videoId순) 최대 20편, 다음 쪽 없음.
- **구간**: 전사 청크만 구간이 된다. 첫 구간은 최고 점수, 두 번째는 첫 구간과 청크 순번 차가 2 이상인 다음 점수 청크(없으면 1개). 제목·요약(meta) 청크가 일치하면 `matchedMeta: true`이고, 같은 영상에 전사 구간이 있으면 그 구간을 보인다(meta만이면 구간 없음).
- **발췌**: 약 150자. 글자 후보면 질의 단어(긴 것부터, 못 찾으면 끝 글자를 뗀 형태)가 처음 나오는 곳 앞 40자부터, 벡터로만 찾았으면 청크 앞부분. 잘린 쪽에 `…`. 청크 전체 글·전사 전문은 응답에 넣지 않는다.
- **embedder 장애**: 질의 임베딩은 1.5초 상한, 재시도 없음. `EmbedderRequestError`(연결 실패·시간 초과·HTTP 오류·응답 계약 위반)면 경고 로그를 남기고 글자 후보만으로 답한다(`mode: "keyword"`, 200). 글자 후보 조회는 임베딩을 기다리지 않고 함께 시작한다. DB 오류는 다른 경로처럼 500이다.
- **동시 실행 한도**(`SearchService`, `common/util/concurrency-limiter.ts`, 질의 검증 뒤): 서버 CPU가 한계라(LOAD-2 운영 시험: 80명 처리량 약 10.5건/초, 컨테이너 CPU 합계 약 170%/200%) 동시에 도는 검색을 `QUERY_MAX_CONCURRENCY`(기본 4 ≈ 포화 처리량 11건/초 × 처리 0.25초 + embedder 대기 몫)개로 묶는다. 넘친 요청은 FIFO 대기열(`QUERY_QUEUE_LIMIT`, 기본 10 = 11건/초 × 1초)에서 `QUERY_QUEUE_TIMEOUT_MS`(기본 1000 = SLO 1.5초 − 처리 p95 약 0.25초)까지 기다린다. 대기열이 가득 찼거나 대기 시간을 넘기면 바로 503 + `Retry-After`(대기 상한을 올림한 초, 기본 1)로 거절해 받아들인 요청이 SLO 안에서 끝나게 한다. 자리는 실행이 끝나면(성공·실패 모두) 돌려주고, 기다리는 요청이 있으면 바로 넘긴다. 순서는 속도 제한 429(가드) → 질의 검증 400(전역 `ValidationPipe`, 자리를 차지하지 않음) → 자리 획득 → 실행이다. 503은 Service가 `RetryLaterException`(`common/http/retry-after.filter.ts`)을 던지고 Controller의 `@UseFilters(RetryAfterFilter)`가 헤더를 붙인다. 접근 로그에 상태 코드 503(error 레벨)으로 남는다(전용 지표 없음). 상태는 프로세스 메모리(api 인스턴스 하나)다. 변수 이름에 `search`를 쓰지 않는 것은 `common/`이 기능 이름 문자열을 갖지 않는 B-5 때문이다.
- **요청 속도 제한**(`guard/search-rate-limit.guard.ts`, 질의 검증보다 먼저): 클라이언트 키당 고정 창 60초에 30회, 넘으면 429 + `Retry-After`(창이 끝날 때까지 초). 키는 `x-aitube-client-ip` 헤더(web이 넣는다: api는 외부에 노출되지 않고 Caddy는 web만 프록시하므로 내부 헤더를 믿는다), 없으면 소켓 IP. 상태는 프로세스 메모리(api 인스턴스 하나)이고 끝난 창은 창 길이마다 한 번 지운다. 재시작하면 비워진다.
- 결과 캐시·질의 로그는 없다(접근 로그는 경로만 싣고 쿼리 문자열을 싣지 않는다).

## 8. 명명

이 절은 파일·폴더·SQL·DI 명명만 다룬다. 함수·변수·클래스 이름과 선언 순서·가독성은 [`code-style.md`](./code-style.md)를 따른다.

- 파일은 `kebab-case` + 역할 접미사다. `.module`, `.controller`, `.service`, `.dto`(dto/), `.repository`, `.mapper`(repository/), `.schema`(schema/), `.client`·`.types`(client/), `.guard`(기능 guard/ 또는 범용 common/http/), `.pipe`(기능 pipe/ 또는 범용 common/http/), `.filter`, `.interceptor`, `.middleware`(common/http/)를 쓴다.
- 기능 폴더 안에서 `*.guard.ts`는 `guard/`에만, `*.pipe.ts`는 `pipe/`에만 둔다. `guard/`·`pipe/`에는 각 접미사 파일만 둔다. 복수형 폴더(`guards/`·`pipes/`)와 기능 루트·다른 역할 폴더의 Guard·Pipe는 금지다.
- **SQL 키워드 대문자**: Drizzle `` sql`…` `` 안에 직접 쓰는 SQL은 키워드·내장 함수를 대문자로 쓴다(`SELECT`, `FROM`, `WHERE`, `AND`, `OR`, `NOT`, `IN`, `IS`, `NULL`, `ORDER`, `GROUP`, `BY`, `DESC`, `ASC`, `NULLS`, `FIRST`, `LAST`, `LIMIT`, `TRUE`, `FALSE`, `COALESCE`, `COUNT`, `NOW`, `BTRIM`). 예: `` sql`${t.publishedAt} DESC NULLS LAST` ``. 테이블·컬럼은 `${table.column}` 보간으로만 참조하고, 문자열 리터럴 값(`'approved'` 등)은 그대로 둔다. 목록은 아키텍처 테스트의 `SQL_KEYWORDS`와 같게 유지한다.
  - 예외(허용 목록 `SQL_KEYWORD_CASE_EXCEPTIONS`): 현재 없다(discovery 스키마의 CHECK 식은 0013 마이그레이션에서 대문자화했다). CHECK 식 문자열은 drizzle-kit 스냅샷과 같아야 해서 대문자로 바꾸면 마이그레이션이 생기므로, 예외를 두게 되면 그 파일의 **다음 스키마 변경 때 함께 대문자화**하고 허용 목록에서 뺀다. 새 sql 조각은 스키마 파일에서도 대문자로 쓴다.
- **`sql.raw`**: `modules/<기능>/schema/*.schema.ts`에서 **코드 상수로만** 쓴다(요청·DB·외부 값 금지, 인젝션 방지). 그 밖의 동적 값은 `` sql`…${값}…` `` 바인딩 파라미터로 넘긴다.
- ESM 상대 import에는 `.js` 확장자를 붙인다.
- **DI 생성자 주입**: 클래스 provider(Service·Repository 등)는 `@Inject` 없이 매개변수 타입으로만 받는다(`constructor(private readonly repository: PipelineRepository)`). Nest는 `emitDecoratorMetadata`가 내보낸 `design:paramtypes`로 클래스를 찾으며, Nest CLI 빌드(tsc)와 Vitest 기본 변환기(Oxc)가 모두 이 메타데이터를 낸다. `@Inject(토큰)`은 클래스가 아닌 토큰(symbol·string·설정 토큰: `DB`·`POOL`·`MONGO_CLIENT`·`MONGO_URI`·`*_CONFIG`·`YOUTUBE_CLIENT_FACTORY`·`ADMIN_SESSION_VERIFIER`·`JOB_QUEUE`·`LEASE_CLOCK`)에만 쓴다. 주입 클래스는 값 import로 가져오고 `import type`·`type` 지정자로 가져오지 않는다(메타데이터가 `Object`가 되어 주입이 깨진다). 아키텍처 테스트(클래스 `@Inject`·주입 클래스 `import type` 금지)와 `test/unit/dependency-injection.test.ts`(실제 모듈 주입)가 강제한다.
  - 배경: 07d에서 "Vitest(esbuild)가 데코레이터 메타데이터를 내지 않는다"고 보고 클래스에도 `@Inject`를 강제했다. 07s에서 Vitest 기본 변환기가 Oxc이고 메타데이터를 낸다는 것을 확인해(class-validator 동작이 증거) 이 규칙으로 정정했다.

## 9. 테스트

- `test/unit/<기능>|common/`: 단위 테스트(src 계층 폴더는 생략해 평탄화).
- `test/http/<기능>.http.test.ts`: `Test.createTestingModule({ imports: [실제 모듈] }).overrideProvider(…).useValue(…)`로 만든 앱을 `listen(0, '127.0.0.1')`로 띄운다.
- `test/db/*.db.test.ts`: 실제 Postgres·Mongo 통합 테스트. `npm run verify:db`(격리 Compose 프로젝트)로만 실행한다.
- `test/db/*.queue.test.ts`: 실제 Postgres·Redis 통합 테스트(relay, 빌드된 `ROLE=jobs` 프로세스). `npm run verify:queue`(격리 Compose 프로젝트)로만 실행한다.
- 테스트 설명은 한글로 쓰고, 데이터는 합성만 쓴다(`test/fixtures/`). 손으로 만든 가짜 Nest 모듈 대신 실제 모듈 + `overrideProvider`를 쓴다. 고정 포트(3000·3001)·사용자 DB·실제 외부 API를 쓰지 않는다.
- **T1 층별 단일 책임**: 한 업무 분기는 그 분기를 표현할 수 있는 가장 낮은 층 한 곳에서만 망라한다. 위층은 연결이 맞는지와 그 층에서만 생기는 효과만 확인한다.

| 층                   | 책임                                                                                     | 하지 않는 것                                                           |
| -------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 계약 패키지          | 스키마, 키 생성, 정규화, digest 규칙의 대표·경계 사례, 실제 결함 회귀 사례               | 정규식이 이미 보장하는 성질의 전수 조합                                |
| 도메인 단위          | 순수 판정 함수의 분기 망라                                                               | DB·HTTP·로그                                                           |
| 설정·클라이언트 단위 | env 파서, 외부 프로토콜 실패 매핑(시간 초과, 401·429·5xx, 3xx, 응답 계약 위반 대표)      | 송신 전 자기 검증, 정리 실패, 공용 코드를 쓰는 경로마다 같은 규칙 반복 |
| Service 단위         | 도메인에 없는 흐름 결정만(사전 점검 순서, 저장소를 부르지 않는 조건). 단순 위임은 생략   | 도메인 분기 재현                                                       |
| HTTP 통합            | 배선: 가드(401·`no-store`), DTO 400 대표, 본문 한도, 정상 응답 계약 1개와 대표 오류 매핑 | 인메모리 가짜 저장소로 상태 머신 재구현, 업무 분기 망라                |
| DB·큐 통합           | 잠금, 경합, 원자성·롤백, 멱등 재전송, 제약, outbox 발행·기록 순서                        | 도메인 거절 분기를 행만 바꿔 반복, 정상 경로로는 생길 수 없는 손상 행  |

- 비밀 미노출은 출력 채널(HTTP 응답, 로그, 오류, DB)마다 대표 사례 하나씩만 둔다.
- **T2 조합과 경계**: `it.each`와 루프의 각 행은 서로 다른 분기, 독립 조건(예: 권한 비트), 경계, 또는 실제 결함 회귀를 맡는다. 판정 질문은 "이 행을 빼면 어떤 회귀를 놓치는가"이고, 답이 없는 행은 위반이다. 고정된 개수 상한은 두지 않는다. 공용 파서(예: `readIntInRange`)의 형식 오류는 파서 시험 한 곳에서만 다루고, 각 변수는 기본값과 경계만 확인한다.
- **T3 행위 단정**: 상태 코드, 응답 계약, DB 최종 상태, 종료 코드, 비밀 미노출, 부작용 차단(미호출, 행 0건)을 단정한다. 다음은 단정하지 않는다.
  - 로그 문장 전체 일치. 식별자나 사유 코드가 들어 있는지 확인하는 것은 허용한다.
  - 업무 효과가 없는 호출 순서·횟수. 원본 저장과 가공 데이터 쓰기, 발행과 `relayed_at` 기록처럼 업무 효과를 결정하는 순서는 검증한다.
  - 가짜 객체가 제대로 동작하는지 확인하는 메타 시험.
- **T4 검증 명령**: Ticket 번호가 붙은 `verify:N`과 `scripts/verify-<티켓>.mjs`는 새로 만들지 않는다. 기존 `verify`·`verify:db`·`verify:queue`와 Vitest 파일 지정(`npm run -w @aitube/api test -- <파일>`)으로 실행하고, 보고서에 실행한 명령을 적는다. 새 인프라 종류가 처음 필요할 때만 대상 이름의 공용 명령(현재 `verify:db`(Postgres·Mongo), `verify:queue`(+Redis), `verify:compose`(Compose 설정))을 두고, 같은 인프라는 기존 명령을 넓힌다. 실제 DB·Redis가 필요한 검증도 스크립트 단계가 아니라 Vitest 시험(`test/db`)으로 쓴다.

## 10. 마이그레이션

- 스키마는 `src/modules/<기능>/schema/*.schema.ts`에 둔다. 바꾸면 `npm run db:generate`로 SQL을 만들고 리뷰한 뒤 커밋한다. `drizzle-kit push`와 앱 시작 시 자동 마이그레이션은 쓰지 않는다.
- **시드(수동 추가)**: 마이그레이션이 꼭 넣어야 하는 초기 행(예: 0006의 `pipeline.pipeline_settings` 기본 요약 모델)은 같은 변경에서 생성된 SQL 파일 **끝에** `--> statement-breakpoint` 뒤 주석 한 줄과 `INSERT … ON CONFLICT DO NOTHING`만 덧붙인다. 스냅샷·저널은 손대지 않는다(데이터는 스냅샷에 없어 `db:generate`는 계속 "No schema changes"). 이미 적용된 마이그레이션 파일은 고치지 않는다.
- 새 테이블은 같은 마이그레이션에 짧은 `COMMENT ON TABLE`을 넣는다(Drizzle이 생성하지 않음). 같은 변경의 생성 SQL 끝에 덧붙이거나 `--custom` 마이그레이션으로 넣는다. 열 주석(`COMMENT ON COLUMN`)도 같은 방식으로 덧붙인다(예: 0012의 `transcript_revisions.repetition`).
- 적용은 `npm run db:migrate`(빌드 후 `dist/cli.js db:migrate`)로 한다.
- 스키마를 바꾸지 않은 변경(경로 이동 포함)은 `npm run db:generate`의 "No schema changes" 출력과 `git diff --stat <기준> -- apps/api/drizzle` 무변경을 증거로 남기고, 마이그레이션 파일을 만들지 않는다.

## 11. Ticket 작성 요건 (코드·검수 공통)

코드 Ticket과 검수 Ticket에는 다음을 적는다.

1. **필독 경로**: `apps/api/AGENTS.md`, `docs/standards/backend-structure.md`, `docs/standards/backend-review-checklist.md`
2. **파일 경계**: 생성·수정·이동·삭제할 정확한 경로와 소유 기능. 그 밖의 파일을 고쳐야 하면 이유와 증거를 보고한다.
3. **검증 DoD**: `npm run verify`, `npm run verify:db`(DB 관련 시) exit 0, 격리 리소스 잔여 0, 실행할 Vitest 명령과 기대 결과. Ticket 번호 명령·스크립트는 만들지 않는다(§9 T4)
4. **마이그레이션 증거**: 스키마 변경이면 생성·리뷰한 SQL, 아니면 10절의 무변경 증거
5. **기준 diff**: 기준 커밋과 `git diff --stat <기준>` + 신규 파일 목록. 검수는 이 범위 전체(신규 파일 포함)에 체크리스트를 적용한다.
6. **요구 수준의 절제**: "fail-closed", "빠짐없이", 변이·실패 목록은 외부 입력과 실제 장애 지점(§3.2 G1·G4)에만 쓴다. 우리 코드가 만든 값이나 불가능 경로에는 쓰지 않는다.

## 12. 워커 앱 (`apps/worker`)

`@aitube/worker`는 호스트 네이티브 감독 프로세스다. 이 문서의 구조·계층·코드(§3.2)·DI·명명·테스트 규칙을 그대로 따르고, 다른 점만 여기에 적는다. 요약은 [`apps/worker/AGENTS.md`](../../apps/worker/AGENTS.md), 자동 강제는 `apps/worker/test/unit/architecture.test.ts`다.

- **기동 방식**: HTTP 없이 `NestFactory.createApplicationContext(WorkerAppModule)`로 뜬다. ROLE 분기와 `cli.ts`가 없으므로 `src` 루트에는 `main.ts`·`app.module.ts`만 둔다. `main.ts`는 `enableShutdownHooks(['SIGTERM','SIGINT'], { useProcessExit: true })`를 쓴다. 정리를 마친 뒤 같은 신호로 자신을 다시 죽이지 않고 코드 0으로 끝난다.
- **저장소 접근 없음**: DB·Mongo 모듈과 `schema/`·`repository/`를 두지 않는다. 상태는 api의 내부 API(claim·heartbeat·complete·fail)로만 바꾼다.
- **api 클라이언트**: 내부 API 호출은 `modules/job/client/job-api.client.ts`(`JobApiClient`)가 맡는다. Node 내장 `fetch`만 쓰고 응답을 `@aitube/job-contracts` lease·complete 스키마로 검증한다. 요청 본문은 워커가 만든 값이라 송신 전에 검증하지 않는다(§3.2 G1·G2). 응답은 결과 유니온(claim: granted·superseded·failed·lease-active·not-found, heartbeat: extended·lease-lost·not-found, complete: completed(영수증)·rejected(계약 거절 사유), fail: recorded(기록 응답)·rejected(계약 거절 사유), 공통 unauthorized(401)·unavailable(429·5xx·네트워크·시간 초과))으로 돌려주고, 2xx 계약 위반·예상 밖 상태 코드·3xx(리다이렉트를 따라가지 않음)는 `JobApiError`로 던진다. 재시도는 하지 않는다(호출자 정책). 워커 토큰 형식은 api 가드·`worker:register`와 같은 계약 상수 `WORKER_TOKEN_PATTERN`이다.
- **큐 소비**: `modules/job`의 `JobConsumerService`(`job.service.ts`)가 기동 때 `fresh` 큐 소비를 시작하고(`client/job-queue.client.ts`의 `JobQueueConsumer`, BullMQ `Worker` 동시 실행 1, `bullmq`·`ioredis`는 api와 같은 정확 버전), 잡마다 claim한 결과로 BullMQ 잡을 ACK하거나 미룬다. 큐 payload는 우리 relay만 쓰므로 `DispatchPayload` 타입 그대로 쓰고 형식 검사를 두지 않는다. 잡을 failed로 끝내지 않는다(발행 옵션 `attempts: 1`이라 BullMQ 재시도가 없고, relay가 failed 기록을 보존하므로 같은 jobId 재발행도 그 기록에 흡수돼 그 세대는 다시 소비되지 않는다. 재시도·세대는 DB가 소유하고, 미룸 쓰기 실패로 failed가 된 세대는 api reconciler가 새 세대로 다시 발행한다(§7 **고아 잡 reconciler**)). 미룸은 `moveToDelayed` + `DelayedError`다.

| claim 결과                              | BullMQ                                                                                                                              |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `granted`                               | `JOB_RUNNER`(`JobRunner.run(lease, signal)`) 실행, 정상 반환(`completed`·`failed`)이면 ACK. 실행기는 아래 **잡 실행** 규칙을 따른다 |
| `superseded`                            | ACK                                                                                                                                 |
| `failed`(410)                           | ACK + 경고 로그(시도 상한·영구 실패로 끝난 잡. 다시 돌리는 것은 운영자 재시도의 새 세대다)                                          |
| `not-found`                             | ACK + 경고 로그(DB가 기준이라 DB에 없는 잡은 미뤄 둬도 끝나지 않는다)                                                               |
| `lease-active`                          | 응답 `retryAt`까지 미룸                                                                                                             |
| `unavailable`                           | 지금 + `WORKER_RETRY_DELAY_MS` + 지터(0~50%)까지 미룸                                                                               |
| `unauthorized`                          | 같은 간격으로 미룬 뒤 소비를 멈추고 정리 후 0이 아닌 코드로 종료(`main.ts`, 재시작은 launchd)                                       |
| `JobApiError`·실행 오류 등 그 밖의 예외 | 같은 간격으로 미룸 + 오류 로그                                                                                                      |

- **잡 실행**: `JOB_RUNNER`는 `client/job-process.client.ts`의 `ChildProcessJobRunner`다. 잡마다 워커 소유 진입점(`JOB_CHILD_ENTRY`, 기본은 빌드된 `dist/modules/job/client/job-child.js`)을 `fork(…, { detached: true, windowsHide: true })`로 띄워 자식을 새 프로세스 그룹의 리더로 만든다(Windows는 새 프로세스 그룹 + 콘솔 없는 자식: 워커 콘솔의 Ctrl+C가 자식에 직접 가지 않고, 창을 띄우지 않는다).
  - 자식 입력·출력: 부모는 IPC로 `{ kind, params, input(요약·분류 잡), videoId, jobKey, outputDir, whisperModelsDir, audioCacheDir, summaryContextLength }`만 보내고, 자식은 성공하면 결과 객체 하나를 IPC로 돌려주고 코드 0으로 끝난다. 실패하면 분류할 수 있는 실패(yt2script `ProcessingError`, 분류 실행 오류, 실행하지 않는 잡)만 `{ failure: { kind, stage } }`(kind·단계만, 오류 메시지·도구 args·stderr·경로 없음)를 보내고 0이 아닌 코드로 끝난다. lease 토큰·워커 토큰은 자식에 가지 않는다(digest 계산과 complete·fail은 부모가 한다).
  - 진행 메시지: 자식은 결과·실패 메시지보다 먼저 `{ progress }`를 0개 이상 보내고, 부모는 이를 결과로 쓰지 않고 잡 라벨(`job=<jobKey> g<세대>`)을 붙여 정보 로그 한 줄로 남긴다(자식 console 대신). `progress`는 `{ type: 'stage', stage }`(단계 시작) · `{ type: 'percent', stage, percent }`(25·50·75·100 경계를 처음 넘을 때만, 한 번에 여러 경계를 넘으면 가장 높은 것 하나) · `{ type: 'attempt', stage, attempt, attempts }`(percent가 없는 요약의 요청 순번이 바뀔 때만, tokens 콜백은 보내지 않음) · `{ type: 'audio', source: 'cache' | 'download' }`(오디오 단계 시작 대신, 캐시 적중 여부)다. 고르는 규칙은 `client/job-progress.ts`이고 자식에서 걸러 보낸다. 단계 이름·경계·순번·출처만 싣는다(경로·도구 args·출력·제목·전사·요약 본문·토큰 없음).
  - 실행기: 전사·요약은 yt2script를, 분류는 Ollama 채팅 호출을 사용한다. 시험은 `JOB_CHILD_ENTRY` 교체나 preload로 fixture 자식을 띄운다. 실행하지 않았거나 실패한 자식은 결과 없이 0이 아닌 코드로 끝나고, 영구 실패면 부모가 fail로 기록하고 그 밖은 잡이 미뤄진다(아래 **결과**).
    - `client/yt2script-job-executor.ts`: transcribe 잡을 yt2script(`git+https://github.com/Zagg2732/yt2script-ts.git#<고정 SHA>`, 워커 작업공간 의존성. lock의 `resolved`는 npm이 쓰는 `git+ssh` 형태 그대로 두며, SSH를 막은 `npm ci`도 https로 받아 설치된다)의 `processVideo`로 실행한다. 요청은 `videoUrl(videoId)`·잡 `params.whisperModel`·`outputDir`이고 summary는 넘기지 않는다. 의존성은 공개 팩토리(`createWhisperModelCheck`·`createWhisperTranscriber`(모델 폴더)·`createYtDlpVideoInfoFetcher`·`createYtDlpAudioDownloader`·`createFfmpegWavConverter`)와 부르지 않는 요약 자리 채움이다. 결과 문서의 `transcript`에서 `source`·`model`·`language`·`segments`만 돌려준다(초 단위 그대로, ms 정규화는 api). 지원 모델은 `large-v3` 하나다.
    - summarize 잡은 claim 응답의 `input`으로 yt2script `summarize({ title, segments, model: params.summaryModel, contextLength: WORKER_SUMMARY_CONTEXT_LENGTH, retries: 2 }, createOllamaGenerator())`를 부르고, 그 전에 `createOllamaModelCheck()`로 모델을 확인한다. Ollama 주소는 yt2script 기본값(`OLLAMA_URL`)이다. 결과는 요약 본문 필드에 `model`(= `params.summaryModel`)·`createdAt`(요약을 마친 UTC ISO)·`attempts`를 더한 요약 결과 계약 형태다. 결과 형식은 api complete가 계약으로 검증하므로 자식은 다시 검사하지 않는다. 실행기는 Ollama에 올린 모델을 내리지 않는다(keep_alive 제어는 범위 밖, Ollama 기본 유지 시간을 따른다).
    - classify 잡은 claim 응답의 영상 정보·요약·관리자 예시로 프롬프트를 만들고 `params.classificationModel`로 분류한다. yt2script의 모델 확인과 같은 기본 주소를 사용하고, JSON 스키마·temperature 0·think false로 요청한다. 형식 오류는 최대 3회 시도하고 실패하면 `summary-failed`·`classify`를 부모에 보낸다. 이 단계는 워커 IPC에만 쓰이며 영구 실패 계약에는 들어가지 않는다.
  - yt2script 실행기의 실행하지 않는 잡과 실패: `params.whisperModel`이 `large-v3`가 아닌 transcribe 잡은 yt2script를 부르지 않고 `unsupported-job`(단계 없음)으로 끝난다(영구 실패). yt2script `ProcessingError`(모델 없음·도구 없음·영상 불가·전사 실패, 요약의 Ollama 모델 없음·연결 실패·형식 검사 실패 등)는 `kind`·`stage`만 로그와 IPC 실패 메시지에 싣는다(도구 args·stderr·URL·모델 경로·프롬프트·제목·전사 문장 없음). 영구 실패 kind(`video-unavailable`·`live-stream`·`invalid-input`)면 fail로 끝나고, 그 밖(`tool-missing` 포함)은 잡이 미뤄져 claim 시도 상한에서 끝난다. 요약 실패의 세부 원인(context 초과·출력 잘림 등)은 공개 오류 선언(`kind`)으로 구분할 수 없어 `kind`만 남긴다(cause별 처리는 Phase 4). 도구(`yt-dlp`·`ffmpeg`·`whisper-cli`)는 자식 PATH에서 찾고 자식 프로세스 그룹 안에서 돈다(엔진 시험이 그룹 종료로 남는 도구가 없음을 확인한다).
  - 작업 폴더(`client/job-scratch-dir.ts`): 잡마다 `<WORKER_SCRATCH_ROOT>/g<세대>-e<lease_epoch>-<jobHash>`(`jobHash` = sha256(jobKey) hex 앞 16자)를 권한 0700으로 만들어 IPC `outputDir`과 자식 cwd로 준다. 잡 처리가 끝나면(성공은 complete 뒤, 미룸도 같다) 영수증 여부와 관계없이 통째로 지우고, 삭제 실패는 경고 로그만 남긴다. 기동 때(`onModuleInit`, 큐 소비 시작 전) 루트가 없으면 0700으로 만들고 `realpath`로 한 번 해석한 경로를 조회·삭제·잡 폴더 생성에 모두 쓴다. 루트 바로 아래에서 이름이 `g<숫자>-e<숫자>-<16자 소문자 hex>` 형식인 폴더만 지운다(이전 실행이 남긴 폴더). 그 밖의 파일·폴더는 건드리지 않는다(루트를 잘못 지정해도 사용자 파일을 지우지 않게).
  - 자식 환경: 설정 모듈이 만든 최소 환경(`PATH`·`HOME`·`TMPDIR`·`LANG` 중 있는 것, Windows는 `PATH`·`SYSTEMROOT`·`USERPROFILE`·`TEMP`·`TMP` 중 있는 것. `SYSTEMROOT`가 없으면 yt-dlp(Python)가 기동하지 못한다)만 넘긴다. 워커 토큰·Redis URL은 자식과 손자에게 가지 않는다.
  - heartbeat: claim 때 lease 남은 시간을 계약 `HEARTBEAT_INTERVAL_DIVISOR`로 나눈 간격마다 보낸다(앞 요청이 끝난 뒤 다음 간격을 센다). 결과에 따른 분기는 없다. `extended`가 아닌 결과와 클라이언트 오류는 jobKey·세대·결과 종류만 경고 로그로 남기고, lease를 잃어도 자식은 deadline까지 돈다(정합성은 complete의 epoch·토큰 확인이 지킨다).
  - deadline·종료 신호: claim 응답 `deadlineAt`을 넘기거나 `run`의 `signal`(워커 종료 신호)이 abort되면 자식 트리에 유예 종료를 보내고, 5초(`TERMINATE_GRACE_MS`) 안에 자식이 끝나지 않으면 강제 종료를 보낸다. 둘이 겹치면 먼저 온 것 하나만 이 절차를 시작한다. 자식 기동 전에 이미 abort됐으면(claim 중 종료 신호) 기동 직후 같은 절차로 끝낸다.
  - 트리 종료의 플랫폼 분기는 `client/process-tree-kill.ts` 한 곳이다(시점·순서는 공유). macOS는 프로세스 그룹 신호(유예 SIGTERM, 강제 SIGKILL, `process.kill(-pid)`)이고, ESRCH(그룹 없음)와 EPERM(끝나는 중인 프로세스만 남음, 예: SIGTERM 뒤의 `whisper-cli`)은 보낼 대상이 없는 것으로 본다. Windows는 프로세스 그룹·POSIX 신호가 없어 `taskkill /PID <pid> /T`(유예)·`/T /F`(강제)를 기다리지 않고 실행하며 실패(대상 없음 등)는 무시한다. 창 없는 콘솔 프로세스(node·yt-dlp·whisper-cli)는 `/F` 없는 taskkill을 거절하므로 Windows의 유예 단계는 사실상 5초 대기이고 실제 종료는 `/F`다. `/T`는 부모 pid로 트리를 찾아 자식이 이미 죽은 뒤에는 손자를 찾지 못한다(자식이 도구 실행 중에 비정상 종료한 경우만, Job Object는 네이티브 모듈이 필요해 쓰지 않는다).
  - 결과: 자식이 끝나면 heartbeat·타이머·다운로드 슬롯 대기를 멈추고, 남은 손자가 없도록 트리 강제 종료를 한 번 더 보내고(이미 비었으면 무시), 자식이 놓지 않은 다운로드 슬롯을 놓은 뒤 IPC 채널까지 닫히기(`close`)를 기다린다. 신호·deadline·종료 신호 종료는 오류를 던진다(위 표의 실행 오류로 미룸, complete·fail 없음). 비0 종료는 자식이 보낸 실패 kind가 계약의 영구 실패(`PERMANENT_FAILURE_KINDS`)일 때만 claim의 세대·epoch·lease 토큰과 kind·단계로 fail을 보내고, 200이면 `failed`를 반환해 ACK한다. 그 밖의 비0 종료(실패 메시지 없음·영구가 아닌 kind)는 kind·단계를 경고 로그에 남기고 오류로 미룬다. 코드 0이면 받은 결과로 `resultDigest(result)`를 계산해 claim의 세대·epoch·lease 토큰과 함께 complete를 보내고, 200(영수증)이면 `completed`를 반환해 ACK한다. complete·fail의 그 밖의 응답(거절·401·unavailable)과 클라이언트 오류는 오류로 미룬다(다음 claim이 판정한다). 응답별 분기와 complete·fail 재전송은 없고, 미룸 간격은 지수 백오프 없이 `WORKER_RETRY_DELAY_MS` + 지터다.
  - 다운로드 슬롯(워커 전체 YouTube 다운로드 동시 1건): 모든 워커가 같은 Redis 키 하나(`aitube:worker:download-slot`, 값 = 잡마다 새 소유자 토큰)를 `SET NX PX`로 잡는다. 자식은 Redis에 붙지 않는다(위 최소 환경): 전사 자식이 오디오 캐시 미적중으로 yt-dlp를 부르기 직전 IPC `{ downloadSlot: 'acquire' }`를 보내면 부모(`client/download-slot.client.ts`의 `DownloadSlotClient`)가 잡을 때까지 재시도 간격마다 다시 시도한 뒤 `{ downloadSlot: 'granted' }`로 답하고, 자식은 `downloadAudio`가 끝나면(실패 포함) `{ downloadSlot: 'release' }`를 보낸다. 감싸는 구간은 yt-dlp를 부르는 `fetchVideoInfo` → `downloadAudio`뿐이고(`client/job-download-slot.ts`, 캐시 래퍼 안쪽), 캐시가 적중하면 잡지 않는다. 잡은 동안 부모가 만료의 1/3마다 소유자 확인 후 갱신하고(이미 잃었으면 경고만, 다운로드는 그대로 끝낸다), 놓기도 소유자 확인 후 한다(만료 뒤 다른 워커가 잡은 슬롯을 건드리지 않게). 놓을 때는 키를 지우지 않고 Lua 한 번으로 값을 간격 표시값(`gap`, 소유자 토큰과 겹치지 않음)으로 바꾸고 만료를 연속 다운로드 간격(60초)으로 둔다. 그래서 앞 다운로드가 끝난 시점부터 간격 동안 어느 워커도 `SET NX`로 잡지 못하고, 놓은 뒤 늦게 도착한 원 소유자의 갱신·해제는 소유자가 맞지 않아 간격을 바꾸거나 지우지 않는다. 다운로드를 시작하지 않은 슬롯(아래 늦게 잡힌 슬롯)만 간격 없이 지운다. 해제가 실패하거나 워커가 죽어 만료로 풀리면 간격은 보장하지 않는다. 대기 로그는 처음 한 번과 획득 때만 남긴다. 기다리는 것은 트리 종료를 시작하거나(deadline·종료 신호) 자식이 끝날 때까지라 잡 deadline을 넘지 않는다. 그 뒤에는 새 허가를 보내지 않고, 늦게 잡힌 슬롯(진행 중이던 SET의 성공)은 간격 없이 바로 소유자 확인 후 지운다(실패하면 만료에 맡긴다). Windows 유예 중 자식이 살아 있어도 yt-dlp를 새로 시작하지 않는다. 워커가 죽으면 만료로 풀린다. Redis 오류는 코드만 경고로 남기고 획득은 다시 시도하며, 갱신·해제 실패는 만료에 맡긴다. 키·만료(30초)·재시도 간격(1초)·연속 다운로드 간격(60초, `gapMs`)은 `worker-config.ts`의 상수 한 곳(`WorkerConfig.downloadSlot`)이고 env로 바꾸지 않는다(기기 간 값 불일치 방지).
- **lock·stalled**: `lockDuration` 60초(api `LEASE_TTL_MS` 기본값과 같다, 살아 있는 동안 BullMQ가 절반마다 연장), `maxStalledCount`는 사실상 무제한(`Number.MAX_SAFE_INTEGER`)이다. 프로세스 중단·잠자기로 lock이 끊기면 같은 jobId(같은 세대)가 재전달되고 claim이 같은 세대 재claim이나 423으로 흡수한다. claim 200마다 DB attempt가 오르고, 시도 상한(3)을 다 쓴 잡의 다음 claim은 410 failed라 ACK된다(§7 **실패 종료**).
- **종료**: SIGTERM·SIGINT에 새 잡 수신을 멈추고(Windows는 SIGTERM이 오지 않는다: 콘솔 Ctrl+C가 SIGINT다. 콘솔 창을 닫는 것은 SIGHUP이라 정리 경로를 타지 않는다), 큐 소비자(`JobQueueConsumer.close()`)가 handler의 `signal`을 abort해 진행 중 잡의 자식 트리를 위 **잡 실행** 절차로 끝낸다. 그 잡은 complete 없이 미룬 뒤(작업 폴더 삭제) Redis를 닫고 코드 0으로 끝난다. Redis에 한 번도 연결되지 못했으면(받은 잡이 없다) BullMQ의 잡 대기가 끝나지 않으므로 기다리지 않고 닫는다.
- 로그에는 jobKey·세대·결과·지연 시각(큐 소비 잡 로그는 `job.id`·`job.generation` 구조화 필드, 시작 줄은 `video.id`·`job.type`·`lease.epoch`도 필드, §6.1), claim granted 직후 시작 한 줄(영상 ID·종류·lease epoch), 위 진행 메시지, 완료·영구 실패 기록 줄의 총 소요 시간(claim granted부터)만 싣는다(워커 토큰·lease 토큰·Redis URL 없음, Redis 오류는 코드만). claim 응답에 attempt가 없어 시작 줄에 attempt는 싣지 않는다.
- **설정**: `src/common/config/worker-config.ts`가 `process.env`와 `process.loadEnvFile`을 쓰는 유일한 위치다. `WorkerConfigModule`이 `WORKER_CONFIG`·`WORKER_VERSION`을 제공한다. 워커는 역할이 하나라 설정 전체를 기동 때 한 번에 검증한다(fail-closed). 오류 메시지에는 변수 이름과 허용 형식만 싣는다(값·파일 경로 없음).

| 설정                            | 규칙                                                                                                                                                                                                                                                     |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WORKER_ENV_FILE`               | 선택. 비면 `~/.config/aitube-worker/env`(Windows는 `%USERPROFILE%\.config\aitube-worker\env`). 절대 경로만. 권한은 아래 규칙                                                                                                                             |
| `AITUBE_API_URL`                | 필수. `http://`·`https://`, 사용자 정보 없음. 기동 때 연결하지 않는다. 기동 로그에는 호스트만 싣는다                                                                                                                                                     |
| `WORKER_TOKEN`                  | 필수. 43자 base64url(`worker:register`가 발급). 로그·오류에 싣지 않는다                                                                                                                                                                                  |
| `WORKER_API_TIMEOUT_MS`         | api 요청 하나(claim·heartbeat·complete·fail)의 시간 상한(`AbortSignal.timeout`, 본문 읽기 포함). 비면 10000, 1000~60000 정수                                                                                                                             |
| `REDIS_URL`                     | 필수(기본값 없음). 호스트가 있는 소문자 스킴 `redis://`·`rediss://` URL(대문자 등 그 밖의 스킴 거절). 설정 경계에서 파싱해 틀리면 원문 없이 거절한다. 큐 소비자가 기동 뒤 연결한다. 로그에 싣지 않는다                                                   |
| `WORKER_RETRY_DELAY_MS`         | 잡 미룸 기본 간격(api 장애·클라이언트 오류·실행 오류). 비면 15000, 1000~600000 정수. 실제 지연은 지터 0~50%를 더한다                                                                                                                                     |
| `WORKER_SCRATCH_ROOT`           | 필수. 절대 경로. 없으면 기동 때 0700으로 만든다. 잡 작업 폴더의 루트(위 **잡 실행**의 작업 폴더)                                                                                                                                                         |
| `WORKER_WHISPER_MODELS_DIR`     | 필수. 절대 경로(`ggml-<모델>.bin`이 있는 폴더). 모델 파일 유무는 잡마다 yt2script가 확인한다(없으면 그 잡만 미룸)                                                                                                                                        |
| `WORKER_SUMMARY_CONTEXT_LENGTH` | 필수(기본값 없음). 양의 10진 정수. 요약 요청의 Ollama context 길이(토큰, 운영 예시 98304). 요약 모델은 잡 `params.summaryModel`, 형식 재요청 횟수는 코드 상수 2다                                                                                        |
| `WORKER_AUDIO_CACHE_DIR`        | 선택. 비면 macOS `~/Library/Caches/aitube-worker/audio`, Windows `%LOCALAPPDATA%\aitube-worker\audio`(`LOCALAPPDATA`가 없으면 `<홈>\AppData\Local`). 절대 경로만, `WORKER_SCRATCH_ROOT`와 같거나 그 안이면 거절(Windows의 다른 드라이브는 포함이 아니다) |
| `WORKER_HEARTBEAT_URL`          | 선택. 비면 끔. 사용자 정보 없는 `https://` URL(외부 감시 heartbeat). 비밀이라 로그·오류에 싣지 않는다. 아래 **생존 신호**                                                                                                                                |

- **생존 신호**: `modules/liveness`의 `LivenessService`가 `WORKER_HEARTBEAT_URL`로 기동 직후 한 번, 그 뒤 앞 호출이 끝난 때부터 60초마다 GET한다(시간 상한 10초, 2xx만 성공, 리다이렉트 안 따름, 재시도는 다음 주기). 타이머는 `unref`라 프로세스를 붙잡지 않고, 종료 때 타이머와 진행 중 요청을 정리한다. 실패는 잡 처리·claim에 영향이 없고 성공→실패·실패→성공으로 바뀔 때만 한 줄씩 남긴다(주소 미기록). 이 신호는 "워커 프로세스가 살아 있다"만 뜻하고 api·Redis 연결이나 잡 진행과는 별개다.
- **상시 실행(launchd)**: 예시 `apps/worker/launchd/local.aitube.worker.plist`(`RunAtLoad`·`KeepAlive`, `ExitTimeOut` 90초, 로그 파일 경로, 비밀 없는 `PATH`·`LANG`만). 비밀은 기본 env 파일에서 읽는다. 설치·재시작·제거 절차와 절전 방지는 [`apps/worker/AGENTS.md`](../../apps/worker/AGENTS.md)에 있고, 설치는 사용자가 한다. `ExitTimeOut` 90초는 진행 중 claim·complete 응답 대기(`WORKER_API_TIMEOUT_MS` 최대 60초)와 자식 유예 5초를 덮고, Redis 단절로 미룸 기록·연결 종료가 끝나지 않는 종료는 SIGKILL로 회수한다.
- **env 파일 권한**: 파일이 있으면 일반 파일이고 권한이 0600 이하여야 읽는다. 그룹·기타 권한이나 소유자 실행 비트가 있으면 읽기 전에 기동 실패한다. Windows는 권한 비트를 검사하지 않는다(일반 파일 검사는 같다): 접근 제어가 ACL이라 Node의 stat mode는 읽기 전용 속성만 담아(늘 0o666·0o444) 검사하면 모든 파일이 거부된다. 자동 ACL 검사는 두지 않고, 사용자가 `icacls <파일>`로 실제 ACL을 확인해 접근 주체를 워커 실행 계정·SYSTEM·Administrators로 제한한다(실제 DACL은 상속 설정과 파일의 명시 권한에 따르고, 기존 파일 재사용이나 `WORKER_ENV_FILE`로 프로필 밖에 두면 더 넓을 수 있다. 절차는 [`apps/worker/AGENTS.md`](../../apps/worker/AGENTS.md)의 Windows 절). 파일이 없으면 프로세스 환경만 쓰고, 둘 다 있으면 프로세스 환경이 파일보다 우선한다(`process.loadEnvFile`은 이미 있는 변수를 덮어쓰지 않음).
- **비밀 위치**: 워커 비밀은 저장소의 `.env*`가 아니라 저장소 밖 env 파일에 둔다. dotenv 같은 의존성 없이 Node 내장 `process.loadEnvFile`로 읽는다.
- **테스트**: `test/unit`·`test/queue`·`test/engine`을 둔다. `dist/main.js`를 자식 프로세스로 띄우는 시험이 있어 `test`·`test:queue` 스크립트는 먼저 빌드한다. `test/queue/*.queue.test.ts`는 실제 Redis(격리 Compose)와 로컬 가짜 api로 큐 소비와 다운로드 슬롯(경합·연속 다운로드 간격·갱신·소유자 확인 해제·만료)을 시험하며 `npm run verify:queue`로만 실행한다(`vitest.queue.config.ts`, 기본 `test`에서 제외). `test/engine/*.engine.test.ts`는 실제 `yt-dlp`·`ffmpeg`·`whisper-cli`와 large-v3 모델로 yt2script 실행기를 잡 실행기째 돌리는 수동 시험이다(`npm run -w @aitube/worker test:engine`, `vitest.engine.config.ts`, `verify`·`verify:queue`에 넣지 않는다). 사용자가 지정한 시험용 쇼츠만 내려받고, `WORKER_WHISPER_MODELS_DIR`가 없거나 모델 파일·도구가 없으면 건너뛴다. 전사 1편(계약 통과·segments ≥ 1·`model=large-v3`·작업 폴더 삭제)과 처리 도중 종료 1편(자식의 도구 자손 잔여 0)을 확인한다. 요약 엔진 시험(`test/engine/yt2script-summary.engine.test.ts`)은 이 기기의 Ollama와 설치된 `gemma4:12b`로 합성 전사 세그먼트를 요약해(YouTube 접속 없음) 요약 결과 계약 통과·complete 1회와 요약 도중 종료(자손 잔여 0)를 확인하고, 끝난 뒤 Ollama 실행 중 모델은 기록만 한다. Ollama에 닿지 않거나 모델이 없으면 건너뛴다. env 파일과 HOME은 OS 임시 디렉터리에만 만들고, 실제 `~/.config/aitube-worker`를 만들거나 고치지 않는다.
