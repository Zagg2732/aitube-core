# infra — 로컬 Postgres·Redis·MongoDB

`compose.yaml`은 Compose 프로젝트 `aitube`로 아래 세 서비스를 띄웁니다. 포트는 모두 `127.0.0.1`에만 열립니다.

| 서비스                                        | 이미지                         | 접속                                                                    | 볼륨                       |
| --------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------- | -------------------------- |
| Postgres 16 + pgvector                        | `pgvector/pgvector:0.8.7-pg16` | `postgresql://aitube:aitube_local@127.0.0.1:5432/aitube`                | `aitube_aitube-pg-data`    |
| Redis 7 (AOF everysec, noeviction, 256mb)     | `redis:7.4.12-alpine`          | `redis://127.0.0.1:6379`                                                | `aitube_aitube-redis-data` |
| MongoDB 8.0 (WiredTiger 캐시 0.25GB, 인증 켬) | `mongo:8.0.38`                 | `mongodb://aitube:aitube_local@127.0.0.1:27017/aitube?authSource=admin` | `aitube_aitube-mongo-data` |

포트와 비밀번호는 환경변수 `AITUBE_PG_PORT`, `AITUBE_REDIS_PORT`, `AITUBE_MONGO_PORT`, `AITUBE_PG_PASSWORD`, `AITUBE_MONGO_PASSWORD`로 바꿀 수 있습니다. 기본 비밀번호는 로컬 전용입니다.

> `AITUBE_PG_PASSWORD`·`AITUBE_MONGO_PASSWORD`는 **새 볼륨을 처음 초기화할 때만** 적용됩니다. 데이터 볼륨이 이미 있으면 환경변수를 바꿔도 기존 비밀번호는 그대로입니다. 바꾸는 방법은 DB마다 다릅니다.
>
> - **Postgres**: `docker compose -f infra/compose.yaml exec postgres psql -U aitube -d aitube -c "ALTER ROLE aitube PASSWORD '…'"`
> - **MongoDB**: `docker compose -f infra/compose.yaml exec mongo mongosh -u aitube -p --authenticationDatabase admin --eval "db.getSiblingDB('admin').changeUserPassword('aitube', '…')"` (`-p`만 주면 현재 비밀번호를 묻습니다)
> - 공통 대안: 볼륨 초기화(`down -v`, 데이터 삭제)
>
> 바꾼 뒤에는 `AITUBE_*_PASSWORD`(healthcheck가 쓰는 Mongo 값 포함)와 루트 `.env.local`의 `DATABASE_URL`·`MONGODB_URI`도 같은 값으로 맞춥니다.

## 명령 (저장소 루트)

```sh
npm run infra:up       # 기동 (healthcheck 통과까지 대기)
npm run infra:down     # 중지 (데이터 볼륨 유지)
npm run verify:compose # 별도 프로젝트(aitube-verify-*)로 띄워 검사하고 down -v로 정리(정리 실패·잔여 리소스면 exit 1)
npm run verify:db      # 별도 프로젝트로 postgres·mongo만 띄워 마이그레이션·DB 테스트 후 down -v로 정리
```

초기화가 필요할 때만 아래 명령을 씁니다.

```sh
docker compose -f infra/compose.yaml down -v
```

> ⚠️ `down -v`는 Postgres·Redis·MongoDB(YouTube 원본 응답 로그 포함) 데이터 볼륨을 **영구 삭제**합니다.

## 배포 이미지 (api·web·admin)

빌드 컨텍스트는 저장소 루트이고, 베이스는 `.nvmrc`와 같은 `node:26.14.0-slim`입니다. 세 이미지 모두 `node` 사용자로 돌고, 설정은 컨테이너 환경변수로만 받습니다(`.env*`는 `.dockerignore`로 빌드 컨텍스트에서 뺍니다). 운영 서버(EC2 t4g.small)는 linux/arm64라 다른 아키텍처에서 빌드할 때는 `--platform linux/arm64`를 붙입니다.

```sh
docker build -f apps/api/Dockerfile -t aitube-api:local .
docker build -f apps/web/Dockerfile -t aitube-web:local .
docker build -f apps/admin/Dockerfile -t aitube-admin:local .

docker run --rm -e ROLE=api  -e DATABASE_URL=… aitube-api:local                       # HTTP 서버(HOST=0.0.0.0, PORT 기본 3001)
docker run --rm -e ROLE=jobs -e DATABASE_URL=… -e REDIS_URL=redis://… aitube-api:local # relay·예약 실행기(REDIS_URL 필수)
docker run --rm -e DATABASE_URL=… aitube-api:local node dist/cli.js db:migrate         # 마이그레이션(같은 이미지)
# 아래 `api`는 운영 Compose 네트워크의 api 서비스 이름을 전제로 한 값이다(단독 docker run에서는 닿지 않음)
docker run --rm -e API_BASE_URL=http://api:3001 aitube-web:local                       # Next standalone(HOSTNAME=0.0.0.0, PORT=3000)
docker run --rm -e API_BASE_URL=http://api:3001 aitube-admin:local                     # 관리자 Next standalone(HOSTNAME=0.0.0.0, PORT=3000)
```

api 이미지는 `apps/api/dist`와 `apps/api/drizzle`을 형제로 두고 작업 폴더가 `apps/api`입니다. web·admin 이미지는 요청 때 렌더하므로 빌드할 때 API가 없어도 됩니다. 포트 공개·healthcheck·네트워크는 운영 Compose에서 정합니다.

## 운영 Compose (`compose.prod.yaml`)

EC2 t4g.small(2GB) 한 대에서 Compose 프로젝트 `aitube-prod`로 postgres·redis·mongo·migrate·api·jobs·web·admin을 띄웁니다. 로컬 개발용 `compose.yaml`과는 따로 씁니다. 이미지는 빌드하지 않고 `aitube-api:${AITUBE_IMAGE_TAG}`·`aitube-web:${AITUBE_IMAGE_TAG}`·`aitube-admin:${AITUBE_IMAGE_TAG}`를 씁니다(서버로 옮기는 방식은 D5에서 정함).

### 준비

1. 서버에서 `infra/.env.prod.example`을 `infra/.env.prod`로 복사해 값을 채웁니다. `infra/.env.prod`는 저장소에 올리지 않습니다(`.gitignore`의 `.env*`).
2. 비밀번호는 접속 URL에 그대로 들어가므로 URL 예약 문자가 없는 값으로 만듭니다(예: `openssl rand -hex 32`).
   - Postgres·Mongo 비밀번호는 새 볼륨을 처음 초기화할 때만 적용됩니다. 바꿀 때는 앞 절의 `ALTER ROLE`·`changeUserPassword`를 운영 컨테이너에서 실행한 뒤 `.env.prod`를 같은 값으로 고치고 `up -d --wait`로 api·jobs를 다시 띄웁니다.
   - Redis 비밀번호는 기동할 때마다 `--requirepass`로 적용되므로 `.env.prod`를 고치고 `up -d --wait`하면 바뀝니다. 이때 Mac 워커의 `REDIS_URL`도 같은 비밀번호로 바꿔야 합니다.
3. 설정은 `--env-file`로 넘깁니다. Compose가 값을 치환해 서비스마다 실제로 읽는 변수만 넘기므로, 예를 들어 web·admin 컨테이너에는 DB 비밀번호가 들어가지 않습니다. GCP 쿼터 콘솔 링크 값(`AITUBE_GCP_PROJECT_ID`·`AITUBE_GCP_AUTHUSER`)은 관리자 화면이 쓰므로 admin에만 넘깁니다. 서비스의 `env_file:`은 쓰지 않습니다(파일 전체가 모든 컨테이너에 들어감).

### 기동·마이그레이션 (저장소 루트)

```sh
docker compose --env-file infra/.env.prod -f infra/compose.prod.yaml up -d --wait   # 전체 기동(healthy까지 대기)
docker compose --env-file infra/.env.prod -f infra/compose.prod.yaml ps -a
docker compose --env-file infra/.env.prod -f infra/compose.prod.yaml logs migrate    # 마이그레이션 결과
docker compose --env-file infra/.env.prod -f infra/compose.prod.yaml down           # 중지(볼륨 유지)
```

기동 순서(`depends_on`)는 다음과 같습니다. `migrate`(api 이미지의 `node dist/cli.js db:migrate`)는 Postgres만 쓰므로 postgres가 healthy가 되면 한 번 실행됩니다(Redis·Mongo 장애가 마이그레이션을 막지 않게). api는 migrate 성공(`service_completed_successfully`)과 postgres·mongo healthy를, jobs는 migrate 성공과 postgres·redis·mongo healthy를 기다립니다. web·admin은 api가 healthy가 되면 뜹니다. 마이그레이션이 실패하면 api·jobs는 뜨지 않습니다. 새 이미지를 배포할 때도 `up -d --wait`를 다시 실행하면 migrate가 먼저 돕니다. 이미 적용된 마이그레이션은 건너뜁니다.

> `docker compose … config`는 치환된 비밀번호를 그대로 출력합니다. 문법만 확인할 때는 `config -q`를 씁니다.

### 포트 정책

| 서비스 | 호스트 게시                                  | 용도                                                    |
| ------ | -------------------------------------------- | ------------------------------------------------------- |
| redis  | `${AITUBE_TAILNET_BIND:-127.0.0.1}:6379`     | Mac 워커 BullMQ                                         |
| api    | `${AITUBE_TAILNET_BIND:-127.0.0.1}:3001`     | Mac 워커 `/internal/*`                                  |
| admin  | `127.0.0.1:${AITUBE_ADMIN_PORT:-3100}`(고정) | 관리자 화면. 공개 아님, Tailscale Serve가 프록시할 대상 |
| 그 밖  | 없음                                         | 내부 네트워크(`internal`)에서 서비스 이름으로 접속      |

- Mac 워커용 두 포트는 기본이 호스트 `127.0.0.1`이고, `AITUBE_TAILNET_BIND`에 서버 tailnet IP를 넣으면 그 주소에 게시합니다.
- admin은 주소를 `127.0.0.1`로 고정합니다(`AITUBE_TAILNET_BIND`를 따르지 않음). 관리자 접근은 D5에서 서버의 `tailscale serve`로 이 루프백을 tailnet HTTPS로 엽니다. web은 호스트에 게시하지 않습니다(공개는 Caddy).
- api 3001을 tailnet에 열면 `/internal/*`뿐 아니라 공개·관리자 경로도 tailnet에서 보입니다. 관리자 경로는 관리자 세션, 워커 경로는 워커 토큰을 api가 직접 검사해서 지킵니다(api는 Caddy를 거치지 않으므로 앞단의 경로 제한이 없음).
- `AITUBE_TAILNET_BIND`에 `0.0.0.0`을 넣으면 안 됩니다. Docker가 게시한 포트는 호스트 방화벽(ufw)을 거치지 않습니다.
- 공개 443은 Caddy(D4-3)가 열고 web만 내부 네트워크로 프록시합니다(api는 공개·프록시하지 않음). 보안 그룹에는 6379·3001과 설정한 관리자 호스트 포트(`AITUBE_ADMIN_PORT`, 기본 3100)를 열지 않습니다.

### 메모리 예산 (2GB)

| 서비스   | 한도(`mem_limit`) | 안쪽 설정                                                          |
| -------- | ----------------- | ------------------------------------------------------------------ |
| postgres | 224m              | `shared_buffers=48MB`, `work_mem=4MB`, `max_connections=30`        |
| redis    | 128m              | `maxmemory 64mb`(AOF 재작성 fork 여유로 한도의 절반), noeviction   |
| mongo    | 448m              | `--wiredTigerCacheSizeGB 0.25`(로컬과 같음)                        |
| api      | 288m              | `--max-old-space-size=192`                                         |
| jobs     | 224m              | `--max-old-space-size=144`                                         |
| web      | 256m              | `--max-old-space-size=160`                                         |
| admin    | 256m              | `--max-old-space-size=160`(web과 같은 Next standalone, 사용자 1명) |
| 합계     | 1824m             | 2048MiB 중 약 224MiB만 OS·Docker·Caddy·tailscaled 몫으로 남음      |

`migrate`(256m, 힙 160)는 api·jobs가 뜨기 전에 끝나므로 합계에 넣지 않습니다. 한도 합계는 최악값이고 유휴 실측(빈 DB, Docker Desktop arm64)은 7개 합 약 380MiB(admin 약 49MiB)로 훨씬 작지만, admin을 더하면 OS 몫이 224MiB로 빠듯합니다. **인스턴스 상향 기준**: 운영에서 `free -m`의 available이 200MiB 아래로 자주 내려가거나 스왑 사용·OOM kill(`docker inspect`의 `OOMKilled`)이 보이면 한도를 줄이지 말고 t4g.medium(4GB)으로 올립니다. 순간 사용량에 대비해 서버에 스왑(예: 1~2GB 스왑 파일)을 두는 것을 권합니다(D5).

## 확장(vector, pg_trgm)

`postgres/init/001-extensions.sql`이 확장을 만듭니다. 이 스크립트는 **새 볼륨으로 처음 기동할 때만** 실행됩니다. 이미 있는 볼륨에서는 다시 실행되지 않으니, 그 경우에는 `CREATE EXTENSION`을 직접 실행하거나 볼륨을 초기화하세요.

## DB 스키마·마이그레이션 (Drizzle)

api는 `DATABASE_URL`로 접속합니다. 비어 있으면 위 Compose 기본값 `postgres://aitube:aitube_local@127.0.0.1:5432/aitube`을 씁니다. 루트 `.env.local`에 넣으면 `npm run db:migrate`와 api `start`·`start:dev`가 함께 읽습니다. 앱은 부팅할 때 DB에 접속하지 않고, 첫 쿼리 때 연결합니다.

```sh
npm run db:generate    # apps/api/src/modules/*/schema/*.schema.ts → apps/api/drizzle/에 SQL 생성(DB 접속 없음)
npm run db:migrate     # api 빌드 후 dist CLI로 apps/api/drizzle/의 SQL을 DATABASE_URL에 적용(이미 적용된 것은 건너뜀)
```

스키마를 바꿀 때는 **generate → 생성된 SQL 리뷰 → 커밋 → migrate** 순서를 지킵니다. `drizzle-kit push`나 앱 시작 시 자동 마이그레이션은 쓰지 않습니다. `db:migrate`는 런타임 의존성(`drizzle-orm`, `pg`)만 쓰므로 drizzle-kit이 없는 운영 이미지에서도 `node dist/cli.js db:migrate`로 적용할 수 있습니다. 마이그레이션 폴더는 빌드된 파일 기준 상대 경로(`apps/api/dist/` 옆의 `apps/api/drizzle/`)로 찾으므로, 운영 이미지에도 `dist/`와 `drizzle/`을 같은 부모 폴더 아래 형제로 복사해야 합니다.

## YouTube API 원본 로그 (MongoDB)

수집 명령(`discovery:fetch`, `discovery:uploads`)은 YouTube에서 받은 모든 응답(성공·실패)을 가공 전에 `aitube.youtube_api_raw` 컬렉션에 저장합니다. 접속 정보는 `MONGODB_URI`이고, 비어 있으면 위 Compose 기본값을 씁니다. 루트 `.env.local`에 넣으면 수집 명령이 읽습니다. api HTTP 서버는 부팅할 때 Mongo에 연결하지 않습니다. 단, 둘을 구분하세요: **Mongo 서버가 없거나 닿지 않는 것**은 부팅·`discovery:reevaluate`·`db:migrate`와 무관하고 수집 명령만 API 호출 전에 실패합니다. 반면 **`MONGODB_URI` 형식 자체가 잘못된 것**(스킴 오류 등)은 드라이버가 클라이언트를 만들 때 바로 파싱하므로, HTTP 서버 부팅과 MongoModule을 쓰는 CLI 명령(`discovery:*`)의 컨텍스트 생성이 실패합니다. 원본 저장에 실패하면 그 응답의 가공 데이터는 Postgres에 쓰지 않고 명령이 exit 1로 끝납니다(`discovery:uploads`에서 그 전에 저장을 마친 채널은 유지). 그래서 수집 전에 `npm run infra:up`으로 mongo를 띄워 두어야 합니다.

- 문서 필드: `resource`, `params`(요청 쿼리), `status`, `ok`, `body`(응답 원본), `entityIds`(채널·영상 ID), `fetchedAt`, `durationMs`. API 키와 요청·응답 헤더는 저장하지 않고, 본문에 섞인 키 문자열은 `[REDACTED]`로 바꿉니다.
- **보관 30일**: `fetchedAt`에 TTL 인덱스(`expireAfterSeconds: 2592000`)를 둡니다. 근거는 YouTube API Services Developer Policies §III.E.4.d입니다. MongoDB TTL 삭제는 약 60초 주기의 백그라운드 작업이라 만료 직후 바로 지워지지 않을 수 있습니다.
- 수집 명령이 YouTube API를 호출하기 전에 연결하고 인덱스를 멱등 생성·검증합니다. 기존 TTL 인덱스 값이 다르면 API를 호출하지 않고 오류로 중단합니다.

## 발굴 데이터 (Postgres `discovery` 스키마)

수집 결과는 파일이 아니라 Postgres에 저장하고, `/admin/discovery`는 Postgres만 읽습니다. 수집 전에 `npm run db:migrate`로 스키마를 적용해 둡니다.

```sh
npm run discovery:fetch       # search → channels(원본은 Mongo) → 1차 필터 → channel_candidates upsert
npm run discovery:uploads     # REJECT가 아니고 업로드 재생목록이 있는 채널의 최근 10편 → channel_videos upsert
npm run discovery:reevaluate  # 저장된 입력값으로 1차 필터만 다시 돌려 판정 갱신(API 호출 없음)
```

- `channel_candidates.last_fetched_at`은 channels.list를, `channel_videos.last_fetched_at`은 playlistItems를 받을 때만 바뀝니다. 값은 그 응답의 Mongo 원본 문서 `fetchedAt`(요청 시작 시각)과 같습니다. 더 최근 응답으로 이미 저장된 행은 늦게 도착한 과거 응답이 덮지 않습니다.
- 재평가는 판정(`decision`·`reasons`·`signals`·`rule_version`·`evaluated_at`)만 바꿉니다. 읽은 뒤 다시 수집된 채널은 건너뛰고 그 수를 출력합니다.
- `discovery:uploads`는 채널마다 따로 커밋합니다. 원본 저장 실패나 Postgres 저장 실패로 도중에 멈추면 그 채널부터 쓰지 않고, 그 전에 저장한 채널은 그대로 남습니다. Postgres 쓰기 오류는 `Postgres {테이블} {작업} 실패(코드 {코드})` 형식으로 테이블·작업·오류 코드만 출력합니다(SQL·저장 값은 출력하지 않음).
- 최근 10편에서 밀려난 영상 행은 지우지 않습니다. 화면에는 채널별 게시일 최신 10편만 나옵니다.
- 명령은 api를 빌드한 뒤 `node --env-file-if-exists=.env.local apps/api/dist/cli.js <명령>`으로 실행합니다(Nest 애플리케이션 컨텍스트에서 필요한 모듈만 띄움). 수집 명령은 `YOUTUBE_API_KEY` 확인 → Postgres 사전 점검(접속·마이그레이션 적용) → Mongo 인덱스 확인을 모두 통과한 뒤에만 API를 호출합니다. 실패하면 정제된 메시지 한 줄(SQL·접속 비밀번호·키 미포함)을 출력하고 exit 1로 끝납니다.
