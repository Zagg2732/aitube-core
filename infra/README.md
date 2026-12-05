# infra — 로컬 Postgres·Redis

`compose.yaml`은 Compose 프로젝트 `aitube`로 아래 두 서비스를 띄웁니다. 포트는 모두 `127.0.0.1`에만 열립니다.

| 서비스                                    | 이미지                         | 접속                                                     | 볼륨                       |
| ----------------------------------------- | ------------------------------ | -------------------------------------------------------- | -------------------------- |
| Postgres 16 + pgvector                    | `pgvector/pgvector:0.8.7-pg16` | `postgresql://aitube:aitube_local@127.0.0.1:5432/aitube` | `aitube_aitube-pg-data`    |
| Redis 7 (AOF everysec, noeviction, 256mb) | `redis:7.4.12-alpine`          | `redis://127.0.0.1:6379`                                 | `aitube_aitube-redis-data` |

포트와 비밀번호는 환경변수 `AITUBE_PG_PORT`, `AITUBE_REDIS_PORT`, `AITUBE_PG_PASSWORD`로 바꿀 수 있습니다. 기본 비밀번호는 로컬 전용입니다.

> `AITUBE_PG_PASSWORD`는 **새 볼륨을 처음 초기화할 때만** 적용됩니다. 데이터 볼륨이 이미 있으면 환경변수를 바꿔도 기존 `aitube` 역할의 비밀번호는 그대로입니다. 바꾸려면 `ALTER ROLE aitube PASSWORD '…'`를 실행하거나 볼륨을 초기화하세요(`down -v`, 데이터 삭제).

## 명령 (저장소 루트)

```sh
npm run infra:up       # 기동 (healthcheck 통과까지 대기)
npm run infra:down     # 중지 (데이터 볼륨 유지)
npm run verify:compose # 별도 프로젝트(aitube-verify)로 띄워 검사하고 down -v로 정리
npm run verify:db      # 별도 프로젝트로 postgres만 띄워 마이그레이션·DB 테스트 후 down -v로 정리
```

초기화가 필요할 때만 아래 명령을 씁니다.

```sh
docker compose -f infra/compose.yaml down -v
```

> ⚠️ `down -v`는 Postgres·Redis 데이터 볼륨을 **영구 삭제**합니다.

## 확장(vector, pg_trgm)

`postgres/init/001-extensions.sql`이 확장을 만듭니다. 이 스크립트는 **새 볼륨으로 처음 기동할 때만** 실행됩니다. 이미 있는 볼륨에서는 다시 실행되지 않으니, 그 경우에는 `CREATE EXTENSION`을 직접 실행하거나 볼륨을 초기화하세요.

## DB 스키마·마이그레이션 (Drizzle)

api는 `DATABASE_URL`로 접속합니다. 비어 있으면 위 Compose 기본값 `postgres://aitube:aitube_local@127.0.0.1:5432/aitube`을 씁니다. 루트 `.env.local`에 넣으면 `npm run db:migrate`와 api `start`·`start:dev`가 함께 읽습니다. 앱은 부팅할 때 DB에 접속하지 않고, 첫 쿼리 때 연결합니다.

```sh
npm run db:generate    # apps/api/src/modules/*/infra/*.schema.ts → apps/api/drizzle/에 SQL 생성(DB 접속 없음)
npm run db:migrate     # apps/api/drizzle/의 SQL을 DATABASE_URL에 적용(이미 적용된 것은 건너뜀)
```

스키마를 바꿀 때는 **generate → 생성된 SQL 리뷰 → 커밋 → migrate** 순서를 지킵니다. `drizzle-kit push`나 앱 시작 시 자동 마이그레이션은 쓰지 않습니다. `db:migrate`는 런타임 의존성(`drizzle-orm`, `pg`)만 쓰므로 drizzle-kit이 없는 운영 이미지에서도 적용할 수 있습니다.
