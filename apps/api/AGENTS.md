# apps/api 작업 지침

정본은 [`docs/standards/backend-structure.md`](../../docs/standards/backend-structure.md)이고, 검수 게이트는 [`docs/standards/backend-review-checklist.md`](../../docs/standards/backend-review-checklist.md)다. 이 파일은 요약이다.

## 핵심 규칙

1. 코드는 `src/modules/<기능>/`에 둔다. 루트에는 `<기능>.module.ts`(필수)와 필요할 때만 `<기능>.controller.ts`·`<기능>.service.ts`를 두고, 하위 폴더는 `dto/`·`domain/`·`repository/`·`schema/`·`client/`·`guard/`·`pipe/`만 쓴다(단수형). 기능 전용 Guard는 `guard/*.guard.ts`, Pipe는 `pipe/*.pipe.ts`에 두고, `common/http/`에는 기능을 모르는 범용 컴포넌트만 둔다. DTO 검증은 AppModule의 전역 `ValidationPipe`가 맡는다.
2. `src` 루트는 `main.ts`·`cli.ts`·`app.module.ts`뿐이다. `main.ts`는 ROLE로 분기한다(api: AppModule HTTP 서버(운영 이벤트 claim·ack와 일일 요약 조회 `/ops/*`는 `OpsModule`), jobs: JobsAppModule 앱 컨텍스트·relay·고아 잡 reconciler·승인 채널 수집 예약 실행기·공개 영상 통계 수집기(`CatalogStatsSchedulerModule`)·검색 색인 대조 실행기(`SearchIndexSchedulerModule`)·일일 요약 준비 알림 실행기(`OpsDailySummarySchedulerModule`, `ops.events` 원장)). AppModule·JobsAppModule은 `app.module.ts`에서 조립만 한다. 전역 기술 계층 폴더, 앱 내부 `index.ts`, `CommonModule`·`SharedModule`을 만들지 않는다.
3. 다른 기능은 `<기능>.module.ts`·`<기능>.service.ts`만 import한다. 유일한 예외로, Controller는 다른 기능의 `guard/*.guard.ts`·`pipe/*.pipe.ts`에서 Guard·Pipe **클래스만** 직접 import해 `@UseGuards()`·`@UsePipes()`(또는 매개변수 Pipe)로 명시한다. 그 파일의 토큰·타입·유틸은 가져오지 않는다. 순환·`forwardRef`를 쓰지 않고 Discovery↔Catalog는 서로 import하지 않는다.
4. Controller는 바인딩과 Service 호출만, Service는 업무 흐름만(HTTP req/res 없음), Repository는 저장소 접근만 맡는다(외부 API 파싱·범용 유틸 없음). 공개 Service 명명은 [구조 정본 §3.1](../../docs/standards/backend-structure.md#31-controller가-호출하는-service-메서드-이름)을 따른다.
5. `dto/*.dto.ts`에는 DTO 클래스와 형태만 둔다. 생성·수정·응답 타입을 섞지 않고 외부 입력에 `any`를 쓰지 않는다.
6. `process.env`는 `src/common/config/`에서만 읽는다. 다른 곳은 `ApiConfigModule.forFeature(…)` 토큰을 `@Inject`로 받는다. YouTube 수집 서비스는 `common/youtube/`의 `YouTubeModule`이 제공하는 `YOUTUBE_CONFIG`와 원본 로그 저장소를 사용한다.
7. DB·Mongo는 부팅 때 연결하지 않는다. 수집은 키 → PG → Mongo → API 순서로 실패를 먼저 확인하고, 원본 저장에 실패하면 가공 데이터를 쓰지 않는다.
8. 오류·로그·응답에 자격 증명·키·원본 예외를 싣지 않는다. 로그는 stdout 한 줄 JSON(pino, 형식은 `common/logging/` 한 곳, 접근 로그는 본문 파서 앞 `app.use`)이다([구조 정본 §6.1](../../docs/standards/backend-structure.md#61-로그)). 업무 트랜잭션은 큐에 직접 넣지 않고 Outbox 행만 쓴다. 큐 발행은 이미 커밋된 Outbox를 처리하는 relay(ROLE=jobs)의 잠금 트랜잭션 안에서만 하고, 발행 성공 뒤에 `relayed_at`을 기록한다. payload에는 식별자만 넣는다. 고아 잡 reconciler·채널 수집 기능(ROLE=jobs)도 큐에 넣지 않고 outbox 행만 쓴다([구조 정본 §7](../../docs/standards/backend-structure.md#7-큐outbox-adr-0004)).
9. 테스트는 `test/{unit,http,db}`에 두고 설명은 한글, 데이터는 합성만 쓴다. 실제 모듈에 `overrideProvider`를 쓰고, `listen(0, '127.0.0.1')`로 띄운다. 한 업무 분기는 가장 낮은 층 한 곳에서만 망라하고, 각 행은 "빼면 놓치는 회귀"가 있어야 하며, 구현 세부(로그 문장·업무 효과 없는 호출 순서)가 아닌 행위를 단정한다. Ticket 번호 `verify:N`·스크립트는 만들지 않는다([구조 정본 §9](../../docs/standards/backend-structure.md#9-테스트) T1~T4).
10. 스키마를 바꾸면 생성된 마이그레이션 SQL을 리뷰해 커밋한다(손으로 더하는 것은 파일 끝 시드 `INSERT … ON CONFLICT DO NOTHING`과 `COMMENT ON TABLE`·`COLUMN`뿐). 바꾸지 않았으면 "No schema changes" 증거를 남긴다. 스택과 의존성 버전은 승인 없이 바꾸지 않는다.
11. 검증은 신뢰가 바뀌는 첫 소비 지점(외부 입력·env·외부 응답)에서 조건당 한 번만 한다. 우리 코드가 만든 값과 앞선 검증·DB 제약이 보장한 값은 다시 검사하지 않고, 영속 불변식은 DB 제약으로 둔다. 실패 처리는 운영에서 생기는 경로가 있을 때만 두고, 주석은 "왜"만 적는다([구조 정본 §3.2](../../docs/standards/backend-structure.md#32-코드-규칙-검증불변식실패-처리주석) G1~G5).
12. 가독성·선언 순서·코드 안 명명은 [`docs/standards/code-style.md`](../../docs/standards/code-style.md)를 따른다(Controller가 호출하는 공개 Service 이름은 §3.1이 우선).

## 명령 (저장소 루트)

```sh
npm run verify          # lint·typecheck·build·api/web 테스트
npm run verify:db       # 격리 Postgres·Mongo로 마이그레이션·DB 테스트(잔여 0 확인)
npm run verify:queue    # 격리 Postgres·Redis로 큐 테스트(test/db/*.queue.test.ts, 잔여 0 확인)
npm run db:generate     # 스키마 → apps/api/drizzle SQL 생성(DB 접속 없음)
npm run -w @aitube/api test -- test/unit/architecture.test.ts   # 구조 규칙만
```

운영 CLI(빌드 후 `node --env-file-if-exists=.env.local apps/api/dist/cli.js <명령>`, 명령 목록은 인자 없이 실행하면 나온다):

```sh
node apps/api/dist/cli.js jobs:failed             # FAILED 잡 목록(jobKey·종류·세대·attempt·kind@단계·실패 시각)
node apps/api/dist/cli.js jobs:retry <jobKey>     # FAILED·CANCELLED 잡을 새 세대·attempt 0으로 다시 대기(outbox → relay 발행)
node apps/api/dist/cli.js jobs:rerun <jobKey>     # 끝난(COMPLETED·FAILED·CANCELLED) 전사 잡을 새 세대로 재전사(이전 리비전 유지, 완료되면 요약도 새 세대)
node apps/api/dist/cli.js search:reindex           # 원천(요약 리비전)이 있는 모든 영상을 강제 재색인(EMBEDDER_URL 필요)
node apps/api/dist/cli.js search:reindex-video <videoId>  # 영상 하나 강제 재색인
node apps/api/dist/cli.js search:backfill-terms   # 저장된 청크 글로 글자 검색 낱말(search.chunk_terms)만 다시 씀(embedder 불필요, 여러 번 실행해도 같음)
```
