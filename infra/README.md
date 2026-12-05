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
```

초기화가 필요할 때만 아래 명령을 씁니다.

```sh
docker compose -f infra/compose.yaml down -v
```

> ⚠️ `down -v`는 Postgres·Redis 데이터 볼륨을 **영구 삭제**합니다.

## 확장(vector, pg_trgm)

`postgres/init/001-extensions.sql`이 확장을 만듭니다. 이 스크립트는 **새 볼륨으로 처음 기동할 때만** 실행됩니다. 이미 있는 볼륨에서는 다시 실행되지 않으니, 그 경우에는 `CREATE EXTENSION`을 직접 실행하거나 볼륨을 초기화하세요.
