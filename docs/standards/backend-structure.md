# 백엔드 구조 표준 (apps/api)

이 문서는 `apps/api`의 구조·책임·검증·명명·설정·테스트·마이그레이션 규칙의 **정본**이다. 모델·도구와 무관하게 코더와 검수자 모두 이 문서를 따른다.

- 요약: [`apps/api/AGENTS.md`](../../apps/api/AGENTS.md)
- 검수 게이트: [`backend-review-checklist.md`](./backend-review-checklist.md)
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

## 2. 폴더 구조

```text
apps/api/
├── src/
│   ├── main.ts                 # HTTP 부트스트랩: AppModule 생성, HTTP 설정(DI)으로 listen
│   ├── cli.ts                  # 운영 명령(db:migrate·discovery:*): 명령별 최소 모듈로 애플리케이션 컨텍스트
│   ├── app.module.ts           # 모듈·전역 provider(APP_PIPE 등) 조립만
│   ├── common/                 # 횡단 인프라(도메인 지식 없음)
│   │   ├── config/             # 환경 설정: process.env를 읽는 유일한 위치, 타입 지정 설정 provider
│   │   ├── database/           # Postgres Pool·Drizzle 토큰, 마이그레이션 실행, DB 쓰기 오류
│   │   ├── mongo/              # MongoClient 토큰(부팅 시 미연결), Mongo 오류 정제
│   │   ├── http/               # 범용 필터·가드·인터셉터·미들웨어(필요 시)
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
│           └── client/         # 외부 API 클라이언트와 그 응답 원시 타입·파싱
├── test/{unit,http,db,fixtures,support}/
└── drizzle/                    # 커밋된 마이그레이션 SQL·메타(생성물, 손으로 고치지 않음)
```

- `src` 루트에는 `main.ts`, `cli.ts`, `app.module.ts`만 둔다. 루트 폴더는 `common/`과 `modules/`뿐이다.
- 전역 기술 계층 폴더(`controllers/`, `services/`, `repositories/`, `entities/`, `utils/`, `helpers/`, `shared/` 등)는 만들지 않는다.
- 기능 폴더 하위에는 `dto/`·`domain/`·`repository/`·`schema/`·`client/`만 쓴다. 필요할 때만 만들고 한 단계까지만 둔다(`modules/<기능>/<역할>/x.ts`). 빈 폴더는 두지 않는다.
- 기능 루트에는 `<기능>.{module,controller,service}.ts`만 둔다. 모듈 파일은 필수이고 Controller·Service는 필요할 때만 둔다. 수집처럼 큰 흐름도 별도 루트 서비스 파일이 아니라 `<기능>.service.ts` 안에 둔다.
- 앱 내부 배럴(`index.ts`)과 범용 `CommonModule`·`SharedModule`을 두지 않는다. 공용 인프라는 역할별 모듈(`DatabaseModule`, `MongoModule`, `ApiConfigModule`)로 나눈다.

## 3. 계층별 책임

| 계층       | 한다                                                               | 하지 않는다                                                                                                  |
| ---------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Controller | 라우트·파라미터 바인딩(DTO), Service 호출, 반환                    | 업무 분기·계산, DB·Mongo·외부 API 접근(`repository/`·`schema/`·`client/`·드라이버 import)                    |
| Service    | 업무 흐름, 저장소·클라이언트 조합, 실패 순서(fail-closed)          | Express `Request`/`Response`, `@Req()`/`@Res()`, 헤더·상태코드 직접 조작. Nest 표준 예외 클래스 throw는 허용 |
| Repository | 쿼리, 트랜잭션, 저장소 오류 → 정제된 오류, 행 ↔ 도메인 매핑        | 외부 API 호출·응답 파싱, 범용 오류·문자열 유틸(→ `common/`)                                                  |
| Client     | 외부 API 호출, 응답 원시 타입, 원본 저장 계약(fail-closed)         | 업무 판정, DB 직접 접근                                                                                      |
| Domain     | 순수 함수 규칙                                                     | `@nestjs/*`·`node:*`·드라이버·`fetch`·`process.env`, `repository/`·`schema/`·`client/` import                |
| DTO        | 요청·응답 형태(class-validator 데코레이터 클래스, 인터페이스·타입) | 순수 파서·변환 함수·유틸 export                                                                              |

- 생성·수정·응답 형태를 한 타입으로 섞지 않는다. 생성 요청(`Create…Dto`), 수정 요청(`Update…Dto`), 응답(`…Response`, 앱 간 공유면 `@aitube/contracts`)을 따로 두고, DB 행 타입을 요청·응답 타입으로 그대로 쓰지 않는다.
- 외부 입력(HTTP 본문·쿼리·경로, 환경 변수, 외부 API JSON, Mongo 문서)에 `any`를 쓰지 않는다. DTO 검증을 거치거나 `unknown`에서 좁혀 쓴다.

## 3.1 Controller가 호출하는 Service 메서드 이름

- 이름은 공개 HTTP 동작과 대상이 드러나게 작성한다. 상태를 바꾸지 않는 단건·요약 조회는 `get<Target>`, 목록 조회는 `get<Target>List`를 사용한다. 예를 들어 `getPreview()`, `getRawLogList(entityId)`, `getRawLog(id)`다.
- 상태 변경은 `create`, `update`, `delete` 또는 `approveChannel`처럼 실제 동작을 나타내는 도메인 동사를 쓴다. `preview()`처럼 명사만으로 동작이 모호한 공개 Service 메서드는 사용하지 않는다.
- 이 규칙은 Controller가 호출하는 공개 Service 경계에만 적용한다. Repository의 `find`·`load` 용례, CLI 진입점, 비공개 Service 메서드에는 확대 적용하지 않는다.

## 4. import 경계 (자동 강제)

- **B-1 기능 캡슐화**: 다른 기능은 `<기능>.module.ts`와 `<기능>.service.ts`만 import한다. `dto/`·`domain/`·`repository/`·`schema/`·`client/`와 Controller는 내부다. `src` 루트(`app.module.ts`·`cli.ts`)도 같은 규칙을 따른다.
- **B-2 Discovery ↔ Catalog 직접 의존 금지**: 두 기능은 서로 어떤 파일도 import하지 않는다(Outbox·상위 오케스트레이션으로 연결).
- **B-3 순환 의존과 `forwardRef` 금지**.
- **B-4 `domain/` 순수성**: 같은 기능의 `domain/`·`dto/`, `common/util/`, `@aitube/contracts`만 import한다.
- **B-5 `common/` 순수성**: `common/`은 `modules/*`를 import하지 않고 기능 이름을 문자열로 하드코딩하지 않는다.
- **설정 경계**: `process.env`는 `src/common/config/`에서만 읽는다. 나머지는 DI로 타입 지정 설정을 받는다.

## 5. 설정 (`src/common/config/`)

- `api-config.ts`: 환경 읽기 함수와 설정 타입을 둔다. 함수는 `env` 인자(기본 `process.env`)로 순수 테스트가 가능하다.
- `api-config.module.ts`: `ApiConfigModule.forFeature('http' | 'database' | 'mongo' | 'youtube')`로 **필요한 설정 provider만** 등록한다. 토큰은 `HTTP_CONFIG`·`DATABASE_CONFIG`·`MONGO_CONFIG`·`YOUTUBE_CONFIG`이다.
- 소비 위치: `DatabaseModule`(database), `MongoModule`(mongo), `DiscoveryModule`(youtube), `AppModule`(http, `main.ts`가 `app.get(HTTP_CONFIG)`로 읽음).
- 환경 전체를 한 번에 검증하지 않는다. 각 설정은 그 설정을 쓰는 컨텍스트에서만 읽는다. `db:migrate` 컨텍스트는 HTTP·Mongo·YouTube 설정을 만들지 않고, HTTP 서버·재평가는 YouTube 키를 요구하지 않는다.
- 값 규칙:

| 설정              | 기본값·규칙                                                                           |
| ----------------- | ------------------------------------------------------------------------------------- |
| `HOST`            | 비면 `127.0.0.1`                                                                      |
| `PORT`            | 비면 `3001`. 0~65535 정수만(0은 임의 포트), 그 밖은 부팅 실패                         |
| `DATABASE_URL`    | 비면 로컬 Compose 값. 드라이버가 받는 형식을 그대로 넘긴다(새 파서로 제한하지 않음)   |
| `MONGODB_URI`     | 비면 로컬 Compose 값. 드라이버에 그대로 넘긴다                                        |
| `YOUTUBE_API_KEY` | 앞뒤 공백 제거, 비면 `null`. 수집 명령만 실행 시점에 요구하고 없으면 기존 안내로 실패 |

- 설정 오류 메시지에 비밀 원문(URI·비밀번호·키)을 싣지 않는다.

## 6. 인프라 라이프사이클

- Postgres Pool·MongoClient는 부팅 때 연결하지 않는다. 각 쓰는 쪽이 첫 사용 때 연결하고, 모듈의 `onApplicationShutdown`이 닫는다.
- 수집 순서는 키 확인 → Postgres 사전 점검 → Mongo 연결·인덱스 확인 → 외부 API이다. 원본 저장에 실패하면 가공 데이터를 쓰지 않는다(fail-closed).
- Mongo·DB 오류는 `common/`의 정제 함수(`common/mongo/mongo-error.ts` 등)로 자격 증명을 지운 메시지만 내보내고, 원본 예외를 `cause`로 붙이지 않는다.
- CLI 명령은 그 명령에 필요한 모듈만 import한 애플리케이션 컨텍스트로 실행한다.

## 7. 큐·Outbox (ADR 0004)

- 작업 상태의 원천은 Postgres다. 큐 투입은 트랜잭션 안에서 직접 하지 않는다. 같은 트랜잭션에 Outbox 행을 쓰고, 커밋 뒤 디스패처가 넣는다.
- 작업 payload에는 식별자와 최소 파라미터만 넣는다. 엔티티 전체 객체, 비밀 값, 개인정보를 넣지 않는다.

## 8. 명명

- 파일은 `kebab-case` + 역할 접미사다. `.module`, `.controller`, `.service`, `.dto`(dto/), `.repository`, `.mapper`(repository/), `.schema`(schema/), `.client`·`.types`(client/), `.guard`, `.filter`, `.interceptor`, `.middleware`(common/http/)를 쓴다.
- ESM 상대 import에는 `.js` 확장자를 붙인다. DI 생성자 인자에는 `@Inject(토큰 또는 클래스)`를 명시한다(테스트 변환기에서도 동작하게).

## 9. 테스트

- `test/unit/<기능>|common/`: 단위 테스트(src 계층 폴더는 생략해 평탄화).
- `test/http/<기능>.http.test.ts`: `Test.createTestingModule({ imports: [실제 모듈] }).overrideProvider(…).useValue(…)`로 만든 앱을 `listen(0, '127.0.0.1')`로 띄운다.
- `test/db/*.db.test.ts`: 실제 Postgres·Mongo 통합 테스트. `npm run verify:db`(격리 Compose 프로젝트)로만 실행한다.
- 테스트 설명은 한글로 쓰고, 데이터는 합성만 쓴다(`test/fixtures/`). 손으로 만든 가짜 Nest 모듈 대신 실제 모듈 + `overrideProvider`를 쓴다. 고정 포트(3000·3001)·사용자 DB·실제 외부 API를 쓰지 않는다.

## 10. 마이그레이션

- 스키마는 `src/modules/<기능>/schema/*.schema.ts`에 둔다. 바꾸면 `npm run db:generate`로 SQL을 만들고 리뷰한 뒤 커밋한다. `drizzle-kit push`와 앱 시작 시 자동 마이그레이션은 쓰지 않는다.
- 적용은 `npm run db:migrate`(빌드 후 `dist/cli.js db:migrate`)로 한다.
- 스키마를 바꾸지 않은 변경(경로 이동 포함)은 `npm run db:generate`의 "No schema changes" 출력과 `git diff --stat <기준> -- apps/api/drizzle` 무변경을 증거로 남기고, 마이그레이션 파일을 만들지 않는다.

## 11. Ticket 작성 요건 (코드·검수 공통)

코드 Ticket과 검수 Ticket에는 다음을 적는다.

1. **필독 경로**: `apps/api/AGENTS.md`, `docs/standards/backend-structure.md`, `docs/standards/backend-review-checklist.md`
2. **파일 경계**: 생성·수정·이동·삭제할 정확한 경로와 소유 기능. 그 밖의 파일을 고쳐야 하면 이유와 증거를 보고한다.
3. **검증 DoD**: `npm run verify`, `npm run verify:db`(DB 관련 시) exit 0, 격리 리소스 잔여 0, 실행할 Vitest 명령과 기대 결과
4. **마이그레이션 증거**: 스키마 변경이면 생성·리뷰한 SQL, 아니면 10절의 무변경 증거
5. **기준 diff**: 기준 커밋과 `git diff --stat <기준>` + 신규 파일 목록. 검수는 이 범위 전체(신규 파일 포함)에 체크리스트를 적용한다.
