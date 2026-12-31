# infra — 로컬 Postgres·Redis·MongoDB

## 스크립트 목록

저장소의 운영 스크립트 11개입니다(셸 9개, k6 부하 시험 2개). 경로는 저장소 루트 기준이고, 자세한 순서는 「참고」 절에 있습니다. 서버 스크립트는 서버에 설치되는 이름(`/usr/local/sbin/aitube-deploy` 등)이 정해져 있어 이름을 바꾸지 않습니다.

| 스크립트                                         | 하는 일                                                                                      | 언제                                    | 어디서·누가                                    | 실행 예                                                                                       | 참고                          |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------- | --------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------- |
| `infra/server/bootstrap.sh`                      | 서버 1회 준비: Docker·Tailscale·스왑·자동 보안 업데이트·`/opt/aitube`                        | 1회(새 서버). 다시 실행해도 안전        | 서버, 운영자(root)                             | `scp infra/server/bootstrap.sh <server>:` → `ssh <server> 'sudo bash bootstrap.sh'`           | 「2. 서버 준비」              |
| `infra/server/setup-deploy-user.sh`              | 자동 배포용 준비: 서버 배포 스크립트·제한 셸 설치, `deploy` 사용자, sudoers 한 줄            | 1회 + 서버 배포 스크립트를 고칠 때마다  | 서버, 운영자(root)                             | 「자동 배포」 ③의 `ssh <server> 'sudo bash ~/aitube-deploy-setup/setup-deploy-user.sh'`       | 「자동 배포」 ③               |
| `infra/server/aitube-deploy.sh`                  | 서버 배포·롤백: GHCR 이미지·서버 파일 받기 → 태그 교체 → 기동·확인 → 정리                    | 자동(master push 배포·롤백 워크플로)    | 서버 `/usr/local/sbin/aitube-deploy`, 워크플로 | 직접 부르지 않음(워크플로가 `deploy <태그>`·`rollback <태그>`)                                | 「자동 배포」                 |
| `infra/server/aitube-deploy-shell.sh`            | `deploy` 사용자의 로그인 셸: `deploy <태그>`·`rollback <태그>`만 서버 배포 스크립트로 넘김   | 자동(워크플로의 SSH 접속마다)           | 서버 `/usr/local/sbin/aitube-deploy-shell`     | 직접 부르지 않음                                                                              | 「자동 배포」                 |
| `infra/deploy.sh`                                | 비상용 수동 배포·롤백: Mac에서 이미지 빌드·전송 → 서버 파일 갱신 → 태그 교체·기동·확인       | 필요할 때(자동 배포를 못 쓸 때)         | Mac 저장소 루트, 운영자                        | `AITUBE_DEPLOY_HOST=<server> AITUBE_DEPLOY_DOMAIN=<domain> infra/deploy.sh [rollback <태그>]` | 「4. 배포」·「배포·되돌리기」 |
| `infra/server/backup/aitube-pg-backup.sh`        | Postgres `pg_dump` → S3 업로드, 성공하면 백업 heartbeat                                      | 자동(systemd timer 매일). 수동 1회 가능 | 서버, systemd(root)                            | `sudo systemctl start aitube-pg-backup.service`                                               | 「8. Postgres 백업」          |
| `infra/server/backup/aitube-pg-restore-check.sh` | 백업 덤프를 임시 Postgres에 복원해 테이블별 행 수 출력(운영 DB는 건드리지 않음)              | 필요할 때(복원 점검)                    | 서버, 운영자(root)                             | `sudo /opt/aitube/backup/aitube-pg-restore-check.sh`                                          | 「8. Postgres 백업」          |
| `infra/grafana/sync-grafana.sh`                  | Grafana Cloud에 Slack 알림 템플릿·경보 규칙·운영 대시보드 반영(여러 번 실행해도 같은 결과)   | `infra/grafana/` 파일을 고칠 때마다     | Mac 저장소 루트, 운영자(토큰 필요)             | `GRAFANA_URL=https://<stack>.grafana.net infra/grafana/sync-grafana.sh`                       | 8.9                           |
| `infra/n8n/export-n8n-workflows.sh`              | Mac 로컬 n8n 워크플로 내보내기 → `infra/n8n/workflows/`에 정리, 주소·토큰 모양이 있으면 실패 | n8n에서 워크플로를 고친 뒤              | Mac 저장소 루트, 운영자                        | `infra/n8n/export-n8n-workflows.sh`                                                           | `infra/n8n/README.md`         |
| `infra/load/public-feed-load.js`                 | 공개 사이트 부하 시험(k6): 메인 피드 → 분류 탭 → 상세를 단계별 동시 사용자로                 | 필요할 때(트래픽 적은 때)               | Mac 저장소 루트, 운영자(`brew install k6`)     | `k6 run -e BASE_URL=https://<도메인> infra/load/public-feed-load.js`                          | 「부하 시험」                 |
| `infra/load/search-load.js`                      | 공개 검색 api 부하 시험(k6): 서버 내부망에서 api `/search` 직접                              | 필요할 때(트래픽 적은 때)               | 서버, 운영자(`docker run --rm` k6 이미지)      | 「부하 시험」의 `ssh -t <server> 'sudo docker run …'`                                         | 「부하 시험」                 |

## 로컬 Postgres·Redis·MongoDB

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

## 배포 이미지 (api·web·admin·embedder)

빌드 컨텍스트는 저장소 루트이고, 베이스는 `.nvmrc`와 같은 `node:26.14.0-slim`입니다. 네 이미지 모두 `node` 사용자로 돌고, 설정은 컨테이너 환경변수로만 받습니다(`.env*`는 `.dockerignore`로 빌드 컨텍스트에서 뺍니다). 운영 서버(EC2 t4g)는 linux/arm64라 다른 아키텍처에서 빌드할 때는 `--platform linux/arm64`를 붙입니다.

```sh
docker build -f apps/api/Dockerfile -t aitube-api:local .
docker build -f apps/web/Dockerfile -t aitube-web:local .
docker build -f apps/admin/Dockerfile -t aitube-admin:local .
docker build -f apps/embedder/Dockerfile -t aitube-embedder:local .   # 빌드 때 고정 revision 모델(약 135MB)을 Hugging Face에서 받는다

docker run --rm -e ROLE=api  -e DATABASE_URL=… -e EMBEDDER_URL=http://… aitube-api:local # HTTP 서버(HOST=0.0.0.0, PORT 기본 3001, 공개 검색 때문에 EMBEDDER_URL 필수)
docker run --rm -e ROLE=jobs -e DATABASE_URL=… -e REDIS_URL=redis://… -e EMBEDDER_URL=http://… aitube-api:local # relay·예약 실행기·검색 색인(REDIS_URL·EMBEDDER_URL 필수)
docker run --rm -e DATABASE_URL=… aitube-api:local node dist/cli.js db:migrate         # 마이그레이션(같은 이미지)
# 아래 `api`는 운영 Compose 네트워크의 api 서비스 이름을 전제로 한 값이다(단독 docker run에서는 닿지 않음)
docker run --rm -e API_BASE_URL=http://api:3001 aitube-web:local                       # Next standalone(HOSTNAME=0.0.0.0, PORT=3000)
docker run --rm -e API_BASE_URL=http://api:3001 aitube-admin:local                     # 관리자 Next standalone(HOSTNAME=0.0.0.0, PORT=3000)
docker run --rm aitube-embedder:local                                                  # 임베딩 서버(HOST=0.0.0.0, PORT=3300, 모델 /models)
```

api 이미지는 `apps/api/dist`와 `apps/api/drizzle`을 형제로 두고 작업 폴더가 `apps/api`입니다. web·admin 이미지는 요청 때 렌더하므로 빌드할 때 API가 없어도 됩니다. embedder 이미지는 모델을 이미지 안에 담고 실행 중에는 받지 않습니다(`apps/embedder/AGENTS.md`). 포트 공개·healthcheck·네트워크는 운영 Compose에서 정합니다.

## 운영 Compose (`compose.prod.yaml`)

EC2 한 대(현재 t4g.small 2GB, 필요하면 t4g.medium 4GB로 상향. 서비스 메모리 한도는 아래 「메모리 한도」)에서 Compose 프로젝트 `aitube-prod`로 postgres·redis·mongo·migrate·api·jobs·web·admin·embedder·caddy와 수집기 alloy(8.8)를 띄웁니다. 로컬 개발용 `compose.yaml`과는 따로 씁니다. 이미지는 빌드하지 않고 `aitube-api:${AITUBE_IMAGE_TAG}`·`aitube-web:${AITUBE_IMAGE_TAG}`·`aitube-admin:${AITUBE_IMAGE_TAG}`·`aitube-embedder:${AITUBE_IMAGE_TAG}`를 씁니다(서버로 옮기는 방식은 아래 「운영 서버 구성」).

### 준비

1. 서버에서 `infra/.env.prod.example`을 `infra/.env.prod`로 복사해 값을 채웁니다. `infra/.env.prod`는 저장소에 올리지 않습니다(`.gitignore`의 `.env*`).
2. 비밀번호는 접속 URL에 그대로 들어가므로 URL 예약 문자가 없는 값으로 만듭니다(예: `openssl rand -hex 32`).
   - Postgres·Mongo 비밀번호는 새 볼륨을 처음 초기화할 때만 적용됩니다. 바꿀 때는 앞 절의 `ALTER ROLE`·`changeUserPassword`를 운영 컨테이너에서 실행한 뒤 `.env.prod`를 같은 값으로 고치고 `up -d --wait`로 api·jobs를 다시 띄웁니다.
   - Redis 비밀번호는 기동할 때마다 `--requirepass`로 적용되므로 `.env.prod`를 고치고 `up -d --wait`하면 바뀝니다. 이때 Mac 워커의 `REDIS_URL`도 같은 비밀번호로 바꿔야 합니다.
3. 공개 도메인(`AITUBE_DOMAIN`)과 ACME 연락 이메일(`AITUBE_ACME_EMAIL`)을 채웁니다. 아래 「공개 HTTPS (Caddy)」를 먼저 확인합니다.
4. 설정은 `--env-file`로 넘깁니다. Compose가 값을 치환해 서비스마다 실제로 읽는 변수만 넘기므로, 예를 들어 web·admin 컨테이너에는 DB 비밀번호가 들어가지 않습니다. GCP 쿼터 콘솔 링크 값(`AITUBE_GCP_PROJECT_ID`·`AITUBE_GCP_AUTHUSER`)은 관리자 화면이 쓰므로 admin에만 넘깁니다. 서비스의 `env_file:`은 쓰지 않습니다(파일 전체가 모든 컨테이너에 들어감).

### 기동·마이그레이션 (저장소 루트)

```sh
docker compose --env-file infra/.env.prod -f infra/compose.prod.yaml up -d --wait   # 전체 기동(healthy까지 대기)
docker compose --env-file infra/.env.prod -f infra/compose.prod.yaml ps -a
docker compose --env-file infra/.env.prod -f infra/compose.prod.yaml logs migrate    # 마이그레이션 결과
docker compose --env-file infra/.env.prod -f infra/compose.prod.yaml down           # 중지(볼륨 유지)
```

기동 순서(`depends_on`)는 다음과 같습니다. `migrate`(api 이미지의 `node dist/cli.js db:migrate`)는 Postgres만 쓰므로 postgres가 healthy가 되면 한 번 실행됩니다(Redis·Mongo 장애가 마이그레이션을 막지 않게). api는 migrate 성공(`service_completed_successfully`)과 postgres·mongo healthy를, jobs는 migrate 성공과 postgres·redis·mongo healthy를 기다립니다. web·admin은 api가 healthy가 되면 뜨고, caddy는 web이 healthy가 되면 뜹니다. jobs는 embedder를 기다리지 않습니다(검색 색인 주기는 embedder가 없으면 그 주기만 건너뛰고, relay·수집은 embedder와 무관하다). 마이그레이션이 실패하면 api·jobs는 뜨지 않습니다. 새 이미지를 배포할 때도 `up -d --wait`를 다시 실행하면 migrate가 먼저 돕니다. 이미 적용된 마이그레이션은 건너뜁니다.

> `docker compose … config`는 치환된 비밀번호를 그대로 출력합니다. 문법만 확인할 때는 `config -q`를 씁니다.

### 포트 정책

| 서비스   | 호스트 게시                                  | 용도                                                                          |
| -------- | -------------------------------------------- | ----------------------------------------------------------------------------- |
| redis    | `${AITUBE_TAILNET_BIND:-127.0.0.1}:6379`     | Mac 워커 BullMQ                                                               |
| api      | `${AITUBE_TAILNET_BIND:-127.0.0.1}:3001`     | Mac 워커 `/internal/*`                                                        |
| admin    | `127.0.0.1:${AITUBE_ADMIN_PORT:-3100}`(고정) | 관리자 화면. 공개 아님, Tailscale Serve가 프록시할 대상                       |
| postgres | `127.0.0.1:5432`(고정)                       | 사람의 DB 직접 접속. SSH 터널로만(「[DB 직접 접속](#db-직접-접속-datagrip)」) |
| caddy    | `80`·`443`·`443/udp`(모든 주소, **공개**)    | 공개 HTTPS. web만 프록시(이 파일에서 유일한 공개 게시)                        |
| 그 밖    | 없음                                         | 내부 네트워크(`internal`)에서 서비스 이름으로 접속                            |

- Mac 워커용 두 포트는 기본이 호스트 `127.0.0.1`이고, `AITUBE_TAILNET_BIND`에 서버 tailnet IP를 넣으면 그 주소에 게시합니다.
- postgres 5432는 서버 루프백(`127.0.0.1`)에만 엽니다. 공개 주소·tailnet 주소에는 열지 않고, 사람이 SSH 터널(Tailscale SSH → 서버 `127.0.0.1:5432`)로만 붙습니다. 보안 그룹·tailnet 정책에도 5432를 넣지 않습니다.
- admin은 주소를 `127.0.0.1`로 고정합니다(`AITUBE_TAILNET_BIND`를 따르지 않음). 관리자 접근은 D5에서 서버의 `tailscale serve`로 이 루프백을 tailnet HTTPS로 엽니다. web은 호스트에 게시하지 않습니다(공개는 Caddy).
- api 3001을 tailnet에 열면 `/internal/*`뿐 아니라 공개·관리자 경로도 tailnet에서 보입니다. 관리자 경로는 관리자 세션, 워커 경로는 워커 토큰을 api가 직접 검사해서 지킵니다(api는 Caddy를 거치지 않으므로 앞단의 경로 제한이 없음).
- `AITUBE_TAILNET_BIND`에 `0.0.0.0`을 넣으면 안 됩니다. Docker가 게시한 포트는 호스트 방화벽(ufw)을 거치지 않습니다.
- 공개 80·443은 caddy가 열고 web만 내부 네트워크로 프록시합니다(api는 공개·프록시하지 않음). EC2 보안 그룹은 80·443(TCP, 443은 HTTP/3용 UDP 포함)만 공개합니다. 6379·3001과 설정한 관리자 호스트 포트(`AITUBE_ADMIN_PORT`, 기본 3100)는 열지 않습니다.

### 메모리 한도 (물리 2GB)

| 서비스   | 한도(`mem_limit`) | 안쪽 설정                                                          |
| -------- | ----------------- | ------------------------------------------------------------------ |
| postgres | 224m              | `shared_buffers=48MB`, `work_mem=4MB`, `max_connections=30`        |
| redis    | 128m              | `maxmemory 64mb`(AOF 재작성 fork 여유로 한도의 절반), noeviction   |
| mongo    | 448m              | `--wiredTigerCacheSizeGB 0.25`(로컬과 같음)                        |
| api      | 288m              | `--max-old-space-size=192`                                         |
| jobs     | 224m              | `--max-old-space-size=144`                                         |
| web      | 256m              | `--max-old-space-size=160`                                         |
| admin    | 256m              | `--max-old-space-size=160`(web과 같은 Next standalone, 사용자 1명) |
| caddy    | 96m               | Go 런타임 기본값(유휴 실측 약 24MiB의 4배)                         |
| embedder | 512m              | `--max-old-space-size=192`, 추론은 한 텍스트씩 한 번에 하나        |
| alloy    | 160m              | `GOMEMLIMIT=128MiB`(한도의 80%), 수집기(8.8)                       |
| 합계     | 2592m             | **물리 2048MiB보다 544MiB 크다**(아래 설명)                        |

`migrate`(256m, 힙 160)는 api·jobs가 뜨기 전에 끝나므로 합계에 넣지 않습니다. **이 표는 2GB 안에 나눠 담은 예산이 아닙니다.** 한도는 서비스 하나가 폭주해도 다른 서비스를 밀어내지 않게 하는 상한이고, 합계(2592m)는 물리 메모리(2048MiB)보다 큽니다. 모든 서비스가 동시에 한도까지 쓰는 일은 없다고 보고 실제 사용량으로 여유를 판단합니다. embedder(S-1)를 넣으면서 합계가 물리 메모리를 넘었고, alloy(160m)가 더해졌습니다. embedder는 다른 서비스와 달리 사용량이 한도에 가깝게 고정돼 있습니다. 기동하자마자 토크나이저 약 195MiB와 ONNX 세션 약 145MiB를 잡고, 480토큰 문서를 처리할 때 최고 약 420MiB입니다(실측, `apps/embedder/AGENTS.md`). 그래서 실제 여유는 "기존 8개 실사용 + 약 420MiB"로 봅니다. 운영 실측(available 약 970MiB)에서 이 값을 빼면 약 550MiB가 남습니다. 배포 뒤 `free -m`·`docker stats`로 다시 재고 아래 상향 기준을 그대로 적용합니다. 한도 합계는 최악값이고 유휴 실측(빈 DB, Docker Desktop arm64)은 8개 합 약 410MiB(admin 약 41MiB, caddy 약 24MiB)로 훨씬 작습니다. 그러나 한도를 모두 채우면 OS 몫이 없으므로, 여러 서비스가 동시에 최악값에 가까워지면 메모리가 부족합니다. 서버의 실제 사용량(available·swap·컨테이너별 working set)은 Grafana Cloud(8.8)로 계속 봅니다. **인스턴스 상향 기준**: 운영에서 `free -m`의 available이 200MiB 아래로 자주 내려가거나 스왑 사용·OOM kill(`docker inspect`의 `OOMKilled`)이 보이면 한도를 줄이지 말고 t4g.medium(4GB)으로 올립니다. 순간 사용량에 대비해 서버에 스왑(예: 1~2GB 스왑 파일)을 두는 것을 권합니다(D5).

### 공개 HTTPS (Caddy)

`caddy`(`caddy:2.11.9-alpine`)가 `infra/Caddyfile`(읽기 전용 마운트)로 `AITUBE_DOMAIN`의 HTTPS를 열고 web(`web:3000`)만 프록시합니다. 인증서는 Caddy 자동 HTTPS가 ACME(Let's Encrypt, 실패 시 ZeroSSL)로 발급·갱신하고, 80은 ACME HTTP 검증과 https 리다이렉트에 씁니다.

- **DNS**: 기동 전에 `AITUBE_DOMAIN`의 A 레코드가 서버 공인 IP(탄력적 IP)를 가리켜야 합니다. 가리키지 않으면 발급이 실패하고 재시도가 발급 한도를 소모합니다.
- **보안 그룹**: 80·443(TCP)과 443(UDP)만 공개합니다.
- **`caddy-data` 볼륨을 지우지 않습니다**: 인증서와 ACME 계정이 들어 있습니다. 지우면 재발급하게 되고, 반복하면 Let's Encrypt 발급 한도(같은 도메인 주당 발급 수)에 걸려 HTTPS를 한동안 못 엽니다. 운영 스택에 `down -v`를 쓰지 않는 이유이기도 합니다.
- **공개 접근 규칙(fail-closed)**: GET·HEAD 외 메서드는 경로와 무관하게 `405`입니다. 원본 request-target(`{http.request.orig_uri}`)이 `/`, `/search`(공개 검색, 끝 슬래시 허용), `/videos/<영상 ID 11자>`(끝 슬래시 허용), `/favicon.ico`, 아이콘·로고 파일 4개(`/icon.svg`, `/apple-icon.png`, `/brand/aitube-light.svg`, `/brand/aitube-dark.svg`, 정확한 이름만), `/_next/static/…`이거나 여기에 쿼리만 붙은 경우(쿼리는 없어도 됨)에만 web으로 보내고, 나머지는 `404`입니다. 디코딩·정리 전 문자열을 검사하므로 대소문자·`%` 인코딩·`//`·`\`·`..`로 우회할 수 없습니다. 관리자 화면은 tailnet 전용(별도 admin 컨테이너)이라 공개 사이트에는 관리자 경로가 없습니다. **공개 페이지나 정적 경로(`robots.txt`·`public/` 파일·`next/image`)나 POST를 추가하면 `Caddyfile`의 이 규칙을 함께 고칩니다**(고치지 않으면 새 경로가 404).
- 응답 헤더: HSTS(`max-age=31536000`, preload 없음), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Server`·`X-Powered-By` 제거. CSP는 아직 없습니다.
- **적용 범위**: 위 접근 규칙과 응답 헤더는 `AITUBE_DOMAIN`으로 들어온 HTTPS 요청에만 적용됩니다. 그 밖의 요청은 사이트 블록에 들어오지 않고 web에도 가지 않습니다. 다른 이름의 SNI는 인증서가 없어 TLS 단계에서 거절됩니다. SNI는 맞는데 `Host`가 다른 요청은 전역 `strict_sni_host`가 `421 Misdirected Request`로 거절합니다. 80의 자동 리다이렉트(`308` → `https://…`)와 이 421은 Caddy 서버 수준 응답이라 보안 헤더가 없고 `Server: Caddy`가 붙습니다.
- 접근 로그는 Caddy JSON 형식으로 stdout에 남습니다(`docker compose … logs caddy`, 회전은 다른 서비스와 같은 json-file 10m×3). 검색어는 남기지 않습니다: `format filter`가 `request>uri`의 쿼리 `q`만 지우고(경로·상태와 분류 `c`·커서·시각 `t`는 남음, `%71` 같은 인코딩 키도 지워짐), 검색 결과에서 상세로 갈 때 검색 주소가 실리는 `request>headers>Referer`는 통째로 지웁니다.
- `Caddyfile`을 고친 뒤에는 `docker compose --env-file infra/.env.prod -f infra/compose.prod.yaml up -d --force-recreate caddy`로 컨테이너를 다시 만듭니다(파일 하나를 바인드 마운트하므로 편집기가 파일을 새로 쓰면 실행 중인 컨테이너에는 옛 파일이 보일 수 있음). 인증서는 `caddy-data`에 있어 다시 발급하지 않습니다.

## 운영 서버 구성

운영자가 서버를 처음 만들거나 다시 만들 때 보는 순서입니다. `<…>`는 자리표시이고, 실제 값은 이 저장소에 쓰지 않습니다. `<server>`는 SSH 대상입니다. 처음에는 `ubuntu@<elastic-ip>`이고, Tailscale SSH를 확인한 뒤에는 tailnet 기기 이름입니다.

### 1. AWS

- 리전 서울(`ap-northeast-2`), 인스턴스 `t4g.small`(arm64, 2GB, 메모리가 부족하면 `t4g.medium` 4GB로 상향 — 아래 5단계), AMI Ubuntu Server 24.04 LTS arm64, 루트 디스크 gp3 30GiB(이미지 4개 × 보관 태그 3개, embedder는 태그당 약 0.7GB + DB·Mongo 원본 로그 30일 보관분).
- 보안 그룹 인바운드: 80/TCP·443/TCP·443/UDP는 `0.0.0.0/0`(IPv6를 쓰면 `::/0`도 추가), 22/TCP는 **내 IP만** 엽니다. 22 규칙은 7단계에서 Tailscale SSH를 확인한 뒤에 지웁니다. 5432·6379·3001·3100·8443은 열지 않습니다(5432는 서버 루프백 전용, 나머지는 tailnet으로만 접근). 선택: Tailscale 직접 연결용 UDP 41641을 열면 릴레이(DERP)를 덜 거칩니다.
- 탄력적 IP를 할당해 인스턴스에 연결하고, 도메인의 DNS A 레코드를 이 IP로 둡니다.

### 2. 서버 준비 (`server/bootstrap.sh`)

```sh
scp infra/server/bootstrap.sh <server>:      # Mac, 저장소 루트
ssh <server> 'sudo bash bootstrap.sh'         # 다시 실행해도 안전. 실패하면 어느 단계인지 출력
```

Docker Engine·compose 플러그인(Docker 공식 apt 저장소), Tailscale(공식 apt 저장소), 스왑 파일 2GB, 자동 보안 업데이트(`unattended-upgrades`), `net.ipv4.ip_nonlocal_bind=1`, `/opt/aitube`(root 전용 `0700`)를 준비합니다. 끝나면 사람이 Tailscale에 로그인합니다. 태그를 붙이려면 정책 파일에 아래 7단계 예시의 `tagOwners`를 먼저 등록합니다(`acls`·`ssh`는 7단계에서 적용).

- 자동 업데이트는 Ubuntu 보안 저장소 패키지만 올립니다. Docker·Tailscale 외부 저장소 패키지는 자동 업그레이드 대상이 아닙니다. 자동 재부팅은 하지 않지만, Ubuntu 24.04의 needrestart가 보안 업데이트 뒤 영향받은 서비스(예: 라이브러리를 쓰는 데몬)를 재시작할 수 있습니다.
- 운영 중에 bootstrap을 다시 실행하면 Docker·Tailscale 패키지가 새 버전으로 올라가 컨테이너·tailnet 연결이 재시작될 수 있으니 정비 시간에 실행합니다.

```sh
sudo tailscale up --ssh --advertise-tags=tag:aitube-server   # 브라우저 인증. 태그 기기는 키 만료가 꺼진다
tailscale ip -4                                              # .env.prod의 AITUBE_TAILNET_BIND 값
```

> **재부팅 순서**: redis 6379·api 3001은 tailnet IP에 게시하는데, 부팅 때 Docker가 `tailscale0`에 주소가 붙기 전에 컨테이너를 띄우면 bind가 실패해 그 컨테이너가 뜨지 않습니다. bootstrap이 `ip_nonlocal_bind=1`을 켜서 아직 없는 주소에도 bind되게 하고, 주소가 붙으면 그때부터 받습니다. 대신 `AITUBE_TAILNET_BIND`에 잘못된 IP를 넣어도 오류가 나지 않으므로, 기동 뒤 `sudo ss -ltn | grep -E ':(6379|3001) '`의 주소가 `tailscale ip -4`와 같은지 확인합니다.

### 3. 서버에 둘 파일

`/opt/aitube`에 `compose.prod.yaml`·`Caddyfile`·`.env.prod`(chmod 600)를 두고, Compose가 마운트하는 `postgres/init/001-extensions.sql`(새 볼륨 최초 기동 때 확장 생성)과 `alloy/config.alloy`(수집기 설정, 8.8)도 함께 둡니다. 서버에는 소스를 두지 않습니다. `.env.prod`를 뺀 파일들과 서버 안내판(`/opt/aitube/README.md`)은 배포 때마다 `infra/deploy.sh`가 다시 올립니다. 아래 명령은 첫 배포 전(새 서버 복원 8.6에서 postgres만 먼저 띄울 때)과 비상용입니다.

```sh
# Mac, 저장소 루트
ssh <server> 'sudo tee /opt/aitube/compose.prod.yaml >/dev/null' < infra/compose.prod.yaml
ssh <server> 'sudo tee /opt/aitube/Caddyfile >/dev/null' < infra/Caddyfile
ssh <server> 'sudo tee /opt/aitube/postgres/init/001-extensions.sql >/dev/null' < infra/postgres/init/001-extensions.sql
ssh <server> 'sudo install -d /opt/aitube/alloy && sudo tee /opt/aitube/alloy/config.alloy >/dev/null' < infra/alloy/config.alloy
# .env.prod는 서버에서 직접 만든다(infra/.env.prod.example 참고). 비밀값을 Mac 파일로 두지 않는다
# 배포 스크립트는 AITUBE_IMAGE_TAG= 줄만 바꾸므로 첫 배포 전에도 이 줄에 값(예: 아직 없는 태그 000000000000)을 넣어 둔다
ssh -t <server> 'sudo touch /opt/aitube/.env.prod && sudo chmod 600 /opt/aitube/.env.prod && sudo nano /opt/aitube/.env.prod'
```

### 4. 배포 (`infra/deploy.sh`)

이미지는 서버에서 빌드하지 않습니다. Mac 저장소 루트에서 `infra/deploy.sh`가 커밋된 HEAD를 빌드·전송하고 기동·확인까지 합니다(아래 「[배포·되돌리기](#배포되돌리기)」).

```sh
AITUBE_DEPLOY_HOST=<server> AITUBE_DEPLOY_DOMAIN=<domain> infra/deploy.sh
```

비상용 수동 전송(스크립트를 쓸 수 없을 때만). 끝나면 서버 `.env.prod`의 `AITUBE_IMAGE_TAG`를 `$TAG`로 바꾸고 5의 수동 기동을 합니다.

```sh
TAG=$(git rev-parse --short=12 HEAD)
for app in api web admin embedder; do docker build --platform linux/arm64 -f apps/$app/Dockerfile -t aitube-$app:$TAG .; done
docker save aitube-api:$TAG aitube-web:$TAG aitube-admin:$TAG aitube-embedder:$TAG | gzip | ssh <server> 'gunzip | sudo docker load'
```

### 5. 기동·확인

`infra/deploy.sh`가 `up -d --wait`, 상시 서비스 healthy 확인, 공개 사이트 `/` 200·`/admin` 404 확인까지 합니다. 아래 수동 기동은 비상용이고, 그 밖의 확인(인증서·메모리·재부팅)은 사람이 가끔 봅니다. 서버에서 자주 쓰는 명령은 서버의 `/opt/aitube/README.md`(안내판)에도 있습니다.

```sh
ssh <server>
sudo -i                 # /opt/aitube는 root 전용
cd /opt/aitube
docker compose --env-file .env.prod -f compose.prod.yaml up -d --wait
docker compose --env-file .env.prod -f compose.prod.yaml ps -a
```

- 공개 사이트(Mac): `curl -sI https://<domain>/`가 200, `curl -s -o /dev/null -w '%{http_code}\n' https://<domain>/admin`이 404, `curl -vsI https://<domain>/ 2>&1 | grep -iE 'issuer|expire'`로 Let's Encrypt(또는 ZeroSSL) 인증서 확인.
- 메모리(서버): `free -m`, `docker stats --no-stream`. 서버는 2GB(t4g.small)이고 컨테이너 한도 합계는 「[메모리 한도](#메모리-한도-물리-2gb)」의 2592m입니다(물리 메모리보다 큼, 그 절 설명). 부족은 두 가지로 나눠 봅니다.
  - **컨테이너 한도 부족**: `docker inspect -f '{{.State.OOMKilled}}' <컨테이너>`가 `true`이거나 `docker stats`에서 한 서비스가 늘 한도 가까이면, `free -m`의 available에 여유가 있는 동안만 그 서비스의 `mem_limit`(과 Node 힙)을 조금 올립니다.
  - **호스트 메모리 부족**: `free -m`의 available이 200MiB 아래로 자주 내려가거나 스왑 사용이 계속 늘면 한도를 더 올리지 말고 인스턴스를 `t4g.medium`(4GB)으로 상향합니다.
- 재부팅 확인: `sudo reboot` 뒤 `ps -a`에서 상시 10개(postgres·redis·mongo·api·jobs·web·admin·embedder·caddy·alloy)가 `healthy`이고 `migrate`는 `Exited (0)`이면 정상입니다(1회 실행 뒤 끝나는 서비스). 6379·3001이 tailnet IP에 열렸는지 위 `ss` 명령으로 보고, 실제 연결은 승인된 tailnet 기기(워커)에서 확인합니다(「[운영 워커 연결](#운영-워커-연결)」).

### 6. 관리자 접속 (Tailscale Serve)

```sh
sudo tailscale serve --bg --https=8443 http://127.0.0.1:3100   # AITUBE_ADMIN_PORT를 바꿨으면 그 값. --bg는 재부팅 뒤에도 유지
tailscale serve status
```

접속 주소는 `https://<server>.<tailnet>.ts.net:8443`입니다. tailnet 관리 콘솔에서 MagicDNS와 HTTPS 인증서를 켜 둬야 합니다. Funnel(인터넷 공개)은 쓰지 않습니다. **443 대신 8443을 쓰는 이유**: caddy가 `0.0.0.0:443`에 게시하므로 서버의 tailnet IP 443도 caddy 몫입니다. Serve 기본값(443)을 쓰면 같은 tailnet IP:443을 tailscaled와 caddy가 함께 주장해, 어느 쪽이 받는지가 tailscaled 내부 동작에 달립니다. 다른 포트를 쓰면 겹칠 일이 없습니다.

### 7. tailnet 접근 정책 (예시)

관리자 기기만 22(Tailscale SSH)·8443(관리자 화면), Mac 워커만 6379·3001에 닿게 합니다. 정책 파일에 `acls`를 쓰면 기본 전체 허용이 사라지므로, 다른 기기에 필요한 규칙도 함께 적습니다. 워커가 관리자 개인 Mac이라 태그를 붙이지 않는다면 그룹 규칙의 `dst`에 `6379,3001`을 더합니다.

```json
{
  "groups": { "group:aitube-admins": ["<admin-login>"] },
  "tagOwners": {
    "tag:aitube-server": ["group:aitube-admins"],
    "tag:aitube-worker": ["group:aitube-admins"]
  },
  "acls": [
    { "action": "accept", "src": ["group:aitube-admins"], "dst": ["tag:aitube-server:22,8443"] },
    { "action": "accept", "src": ["tag:aitube-worker"], "dst": ["tag:aitube-server:6379,3001"] }
  ],
  "ssh": [
    {
      "action": "accept",
      "src": ["group:aitube-admins"],
      "dst": ["tag:aitube-server"],
      "users": ["ubuntu", "root"]
    }
  ]
}
```

적용 순서는 이렇게 지킵니다. 순서를 바꾸면 SSH가 잠길 수 있습니다.

1. 위 정책을 tailnet 관리 콘솔에 저장합니다.
2. 기존 SSH 세션은 닫지 않은 채, 관리자 기기에서 **새** Tailscale SSH 세션(`ssh ubuntu@<server>`, tailnet 이름)으로 접속되는지 확인합니다.
3. 접속되면 그 뒤에 보안 그룹의 22 규칙을 지웁니다.

### 8. Postgres 백업 (S3)

Postgres만 매일 S3에 올립니다. Mongo(YouTube 원본 응답 로그, 30일 TTL)와 Redis(큐, outbox에서 다시 발행)는 백업하지 않습니다. 상시 컨테이너를 늘리지 않고 서버의 systemd timer가 매일 서울 03:30을 기준으로 `aitube-pg-backup.sh`를 한 번 실행합니다. 실제 시작은 무작위 지연(`RandomizedDelaySec=10m`)만큼 늦어집니다. 서버가 꺼져 있거나 timer가 꺼져 있어 놓친 실행은 다시 켜진 뒤 한 번만 따라잡고(`Persistent=true`), 이때도 무작위 지연이 붙습니다. 실패·누락은 외부 감시 heartbeat(8.7)가 알립니다. 설정 전이거나 직접 볼 때는 아래 「최근 백업 확인」으로 봅니다.

- 백업: `pg_dump -Fc`(운영 postgres 컨테이너 안) → 임시 파일 → `s3://<backup-bucket>/<prefix>/YYYY/MM/aitube-<UTC 시각>.dump` → 임시 파일 삭제. 업로드가 실패하면 서비스가 `failed`로 끝납니다.
- AWS CLI는 서버에 설치하지 않고 고정 버전 `amazon/aws-cli` 컨테이너를 `--network host`로 실행합니다(IMDSv2 홉 제한 기본값 1에서도 역할 자격 증명을 받음). 버전을 올릴 때는 두 스크립트의 `aws_image`를 함께 바꿉니다.
- 업로드까지 성공하면 `AITUBE_BACKUP_HEARTBEAT_URL`(선택)로 heartbeat를 한 번 부릅니다(8.7). 실패해도 백업 결과는 바뀌지 않습니다.
- 인증은 EC2 인스턴스 프로파일(IAM 역할)입니다. 액세스 키를 만들지 않습니다. 서버 권한에는 삭제가 없어 서버가 털려도 기존 백업을 지울 수 없고, 같은 키로 덮어써도 버전 관리가 이전 버전을 남깁니다.

#### 8.1 버킷 (AWS 콘솔, 1회)

S3 → 버킷 만들기:

- 리전 서울(`ap-northeast-2`), 이름 `<backup-bucket>`, 객체 소유권 "ACL 비활성화"(기본값).
- **퍼블릭 액세스 차단 4개 모두 켬**, **버킷 버전 관리 활성화**, 기본 암호화 **SSE-S3**(기본값).
- 만든 뒤 관리 → 수명 주기 규칙을 **2개** 만듭니다(둘 다 범위 접두사 `<prefix>/`). S3는 한 규칙에 현재 버전 만료와 만료된 삭제 마커 삭제를 함께 넣지 못하게 합니다.
  - 규칙 1: "객체의 현재 버전 만료" 30일 + "객체의 이전 버전 영구 삭제" 이전 버전이 된 뒤 30일.
  - 규칙 2: "만료된 객체 삭제 마커 삭제".
- 그래서 한 백업은 통상 약 60일(현재 30일 + 이전 버전 30일) 뒤에 지워집니다. 실제 삭제는 S3가 비동기로 하므로 이 날짜는 보장된 상한이 아닙니다.

#### 8.2 IAM 역할과 인스턴스 프로파일 (AWS 콘솔, 1회)

1. IAM → 정책 생성(JSON). 이름 예: `<backup-policy>`. `<prefix>`는 위 수명 주기 접두사와 같습니다.

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Sid": "ListBackupPrefix",
         "Effect": "Allow",
         "Action": "s3:ListBucket",
         "Resource": "arn:aws:s3:::<backup-bucket>",
         "Condition": { "StringLike": { "s3:prefix": ["<prefix>/*"] } }
       },
       {
         "Sid": "PutGetBackupObjects",
         "Effect": "Allow",
         "Action": ["s3:PutObject", "s3:GetObject"],
         "Resource": "arn:aws:s3:::<backup-bucket>/<prefix>/*"
       }
     ]
   }
   ```

2. IAM → 역할 생성: 신뢰할 엔터티 "AWS 서비스" → 사용 사례 **EC2**, 위 정책만 연결. 이름 예: `<backup-role>`. 콘솔에서 EC2 역할을 만들면 같은 이름의 인스턴스 프로파일이 함께 생깁니다.
3. EC2 → 인스턴스 선택 → 작업 → 보안 → **IAM 역할 수정** → `<backup-role>`. 재시작은 필요 없습니다.

#### 8.3 서버에 설치 (멱등, 파일을 고쳐 다시 보낼 때도 같은 명령)

순서: ① 폴더·파일·유닛 배치 → ② `.env.prod`에 `AITUBE_BACKUP_S3_URI` → ③ 수동 백업 1회 성공 확인 → ④ timer 켜기. timer를 먼저 켜면 설정이 없는 채로 예약 실행이 실패하거나, 새 서버에서는 복원 전의 빈 DB가 백업으로 올라갈 수 있습니다.

```sh
# ① Mac, 저장소 루트. 폴더는 bootstrap 이전에 만든 서버에는 없으므로 먼저 만든다(이미 있으면 그대로)
ssh <server> 'sudo install -d -m 0700 -o root -g root /opt/aitube/backup'
for f in aitube-pg-backup.sh aitube-pg-restore-check.sh; do
  ssh <server> "sudo tee /opt/aitube/backup/$f >/dev/null && sudo chmod 700 /opt/aitube/backup/$f" < infra/server/backup/$f
done
for f in aitube-pg-backup.service aitube-pg-backup.timer; do
  ssh <server> "sudo tee /etc/systemd/system/$f >/dev/null" < infra/server/backup/$f
done
ssh <server> 'sudo systemctl daemon-reload'
```

② 서버 `/opt/aitube/.env.prod`에 `AITUBE_BACKUP_S3_URI=s3://<backup-bucket>/<prefix>`를 넣습니다(끝 슬래시 없음). 선택으로 `AITUBE_BACKUP_HEARTBEAT_URL=<백업 heartbeat 주소>`(8.7)도 같은 파일에 넣습니다. 서비스가 이 파일을 systemd `EnvironmentFile`로 읽으므로 값에 따옴표·공백을 넣지 않습니다.

```sh
# ③ 서버. 실패하면 0이 아닌 종료와 함께 멈추니, journal로 원인을 고친 뒤 다시 한다(8.4)
sudo systemctl start aitube-pg-backup.service && sudo systemctl enable --now aitube-pg-backup.timer   # ④는 ③이 성공할 때만
```

새 서버 복구 때는 ①·②만 먼저 하고, ③·④는 8.6의 복원과 전체 기동이 끝난 뒤에 합니다.

백업 스크립트·유닛은 **자동 배포가 바꾸지 않습니다**(배포는 compose·Caddyfile·이미지만 다룹니다). 저장소에서 `infra/server/backup/`을 고쳤으면 위 ①을 다시 실행해야 서버에 반영됩니다.

#### 8.4 수동 실행·최근 백업 확인

```sh
sudo systemctl start aitube-pg-backup.service          # 지금 1회(끝날 때까지 기다림, 실패하면 0이 아닌 종료)
systemctl list-timers aitube-pg-backup.timer           # 다음·마지막 실행 시각
systemctl status aitube-pg-backup.service              # 마지막 결과(failed면 실패)
journalctl -u aitube-pg-backup.service -n 30 --no-pager
sudo docker run --rm --network host amazon/aws-cli:2.44.6 s3 ls --recursive s3://<backup-bucket>/<prefix>/ | tail -n 3
```

#### 8.5 복원 점검

```sh
sudo /opt/aitube/backup/aitube-pg-restore-check.sh                 # S3 최신 백업
sudo /opt/aitube/backup/aitube-pg-restore-check.sh s3://<backup-bucket>/<prefix>/YYYY/MM/aitube-….dump
sudo /opt/aitube/backup/aitube-pg-restore-check.sh /path/to/aitube-….dump
```

덤프를 운영과 같은 pgvector 이미지의 **임시 컨테이너**(호스트 포트·네트워크 없음, 메모리 256m)에 `pg_restore --exit-on-error --single-transaction`으로 복원하고 테이블별 행 수를 출력한 뒤 컨테이너와 그 볼륨, 내려받은 파일을 지웁니다. 운영 컨테이너·볼륨은 건드리지 않습니다. 행 수는 운영의 현재 값과 비교합니다(백업 뒤에 늘어난 만큼 운영이 더 많을 수 있음).

#### 8.6 새 서버에 복원

전제: 1~3단계(새 서버에는 8.2의 IAM 역할도 붙임)와 8.3의 ①·②. **4단계 배포(`infra/deploy.sh`) 전에** postgres만 띄워 복원하고 행 수를 확인합니다. 배포가 먼저 돌면 migrate가 빈 DB에 스키마를 만들어 복원이 충돌하고, 복원이 실패한 채 전체를 띄우면 앱은 정상처럼 뜨지만 데이터는 없는 상태가 됩니다. 그래서 아래 명령은 `&&`로 이어 한 단계라도 실패하면 거기서 멈춥니다.

```sh
sudo -i
cd /opt/aitube
dc() { docker compose -p aitube-prod --env-file .env.prod -f compose.prod.yaml "$@"; }
dc up -d --wait postgres &&                                                       # 새 볼륨: init SQL이 확장만 만든다
docker run --rm --network host -v /opt/aitube/backup:/restore amazon/aws-cli:2.44.6 \
  s3 cp s3://<backup-bucket>/<prefix>/YYYY/MM/aitube-….dump /restore/restore.dump &&   # 최신 키는 8.4의 ls로 찾는다
dc exec -T postgres psql -X -v ON_ERROR_STOP=1 -U aitube -d aitube \
  -c 'DO $$ BEGIN CREATE ROLE aitube_admin NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$' &&   # 덤프의 GRANT 대상. 이미 있으면 통과
dc exec -T postgres pg_restore -U aitube -d aitube --exit-on-error --single-transaction < /opt/aitube/backup/restore.dump &&
dc exec -T postgres psql -X -U aitube -d aitube -c "
  SELECT (SELECT count(*) FROM drizzle.__drizzle_migrations) AS migrations,
         (SELECT count(*) FROM discovery.channel_candidates) AS channels,
         (SELECT count(*) FROM pipeline.jobs) AS jobs,
         (SELECT count(*) FROM catalog.featured_videos) AS featured" &&
echo '복원 성공: 위 행 수를 확인한 뒤에만 4단계 배포'
```

위 명령이 끝까지 성공하고 행 수가 백업 시점 운영 값(또는 8.5 복원 점검 출력)과 맞을 때만 다음으로 갑니다. 실패했으면 배포하지 않습니다. 역할 준비는 이미 있으면 통과하고 `pg_restore`는 한 트랜잭션이라 실패하면 DB가 복원 전(빈) 상태로 돌아가므로, 원인을 고친 뒤 같은 명령을 다시 실행합니다.

복원에 성공했으면:

1. 「[DB 직접 접속](#db-직접-접속-datagrip)」의 **② 권한 블록**을 같은 psql로 한 번 실행합니다(`dc exec postgres psql -U aitube -d aitube`). 계정을 만들기 전의 덤프에는 `aitube_admin` 권한이 없고, 이미 있으면 그대로입니다(다시 실행해도 안전).
2. DB 직접 접속이 필요하면 ①의 `ALTER ROLE aitube_admin LOGIN;`과 `\password aitube_admin`을 실행합니다.
3. `rm /opt/aitube/backup/restore.dump` 뒤 서버 셸을 나와, Mac에서 4단계 `infra/deploy.sh`로 전체를 한 번 띄웁니다(migrate는 복원된 이력을 보고 이미 적용된 마이그레이션을 건너뜀).
4. 그다음 8.3의 ③(수동 백업 1회)·④(timer 켜기)를 합니다.

#### 8.7 외부 감시 heartbeat (Better Stack)

서버 밖에서 "정해진 시간 안에 신호가 왔는가"를 봅니다. 신호가 끊기면 Better Stack이 경보를 보냅니다(Slack 연동). heartbeat 주소는 **비밀**입니다. 아는 사람이 정상 신호를 위조할 수 있으니 저장소·채팅·문서에 실제 값을 남기지 않고 아래 위치에만 직접 넣습니다.

| heartbeat | Better Stack 설정(예) | 보내는 곳                                                                                      | 주소를 두는 곳                                                                      |
| --------- | --------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 백업      | 주기 1일, 유예 2시간  | `aitube-pg-backup.sh`: S3 업로드 성공 뒤 1회(curl, 시간 상한 10초·재시도 2회, 최종 2xx만 성공) | 서버 `/opt/aitube/.env.prod`의 `AITUBE_BACKUP_HEARTBEAT_URL`                        |
| Mac 워커  | 주기 5분, 유예 5분    | 워커 프로세스: 기동 직후, 그 뒤 60초마다                                                       | Mac 워커 env 파일의 `WORKER_HEARTBEAT_URL`(「[운영 워커 연결](#운영-워커-연결)」 2) |

- 백업: 값이 없으면 `heartbeat: … 건너뜀` 한 줄만 남깁니다. 최종 HTTP 코드가 2xx일 때만 `heartbeat: 전송`이고, 3xx(리다이렉트를 따라가지 않음)·4xx·5xx·연결 실패는 경고 한 줄(HTTP 코드 또는 curl 종료 코드)만 남기며 서비스는 성공으로 끝납니다. 주소는 명령행 인자·로그에 남기지 않습니다(curl에 설정 입력으로 넘김). 서비스 환경에는 `.env.prod`의 다른 운영 비밀과 함께 있습니다(root만 읽음).
- 백업 경보 시점: 다음 예정 신호(1일 주기)가 유예 2시간 안에 오지 않으면 경보가 납니다. 그래서 마지막 성공 직후 서버가 꺼지거나 백업이 실패하기 시작하면 경보까지 최대 약 26시간(주기 1일 + 유예 2시간) 걸립니다. timer의 무작위 지연(최대 10분)과 따라잡기 실행은 유예 안에 들어갑니다.
- 워커: 신호는 **"워커 프로세스가 살아 있다"만** 뜻합니다. api·Redis에 닿지 못해도 프로세스가 살아 있으면 신호는 계속 갑니다(그 상태는 워커 로그와 api 잡 기록으로 봅니다). Mac이 잠들거나 꺼지거나 launchd가 워커를 멈추면 끊깁니다. 60초 간격이라 Better Stack 한 주기(5분)에 약 5번 보내 한두 번 실패해도 경보가 나지 않습니다.
- 확인: 주소를 넣은 뒤 백업은 8.4의 수동 실행 1회, 워커는 launchd 재시작 뒤 Better Stack에서 heartbeat가 "Up"이 됐는지 봅니다.

#### 8.8 로그·지표 수집 (Grafana Cloud, alloy)

수집기 `alloy`(`grafana/alloy`, 태그와 digest 고정)가 서버 컨테이너 로그를 Grafana Cloud Loki로, 호스트·컨테이너 지표를 Grafana Cloud Prometheus로 보냅니다. 설정은 `infra/alloy/config.alloy`이고 배포가 서버 `/opt/aitube/alloy/`로 옮깁니다. 목표(SLO)와 경보 기준은 [`slo.md`](slo.md), 경보 규칙·대시보드는 8.9입니다.

- **docker.sock 없음**: 소켓은 root와 같은 권한이라 마운트하지 않습니다. alloy는 비root(이미지의 `alloy` 사용자 473, root 그룹)로 돌고 권한을 모두 버립니다(`cap_drop: ALL`). 컨테이너는 서비스마다 둔 `cgroup_parent: aitube-<서비스>.slice` 아래 cgroup 경로(호스트 cgroup, `cgroup: host`, 읽기)에서 찾고, 그 경로의 컨테이너 ID로 json-file 로그 경로(`/var/lib/docker/containers/<id>/<id>-json.log`, 읽기 전용 마운트)를 직접 만들어 엽니다. Docker 권한 모드상 이 계정은 로그 파일(0640 root:root)만 그룹 권한으로 읽고, 폴더 목록(0710)과 같은 폴더의 `config.v2.json`·`hostconfig.json`(0600, 서비스 환경 변수의 비밀 포함)은 읽지 못합니다. 호스트 지표는 컨테이너 자신의 `/proc`(호스트 메모리·CPU·load가 그대로 보임), 컨테이너 지표는 같은 cgroup 경로에서 읽습니다. 루트 파일시스템은 읽기 전용, 호스트 포트는 없습니다. 내부 네트워크(`internal`)에도 붙지 않습니다.
- **로그**: 라벨은 `service` 하나입니다. compose 밖 컨테이너(백업의 임시 aws-cli 등)는 aitube slice가 없어 대상이 아닙니다. 처음 보는 파일은 끝부터 읽습니다(그 뒤 읽은 위치는 `alloy-data` 볼륨). 그래서 새 컨테이너 기동 직후 로그와 몇 초 만에 끝나는 `migrate` 로그는 Loki에 없을 수 있습니다(컨테이너 발견은 약 10초 주기). 그때는 서버에서 `dc logs <서비스>`로 봅니다. 반복 소음은 보내기 전에 지웁니다: Mongo 연결·인증 성공 정보 줄(헬스체크 10초마다와 앱 접속. 경고·오류·인증 실패는 남김), Caddy 헬스체크(관리 API `GET /config/`), api·embedder `/health` 접근 로그.
- **개인정보·비밀**: 앱 로그는 원래 쿼리·헤더·본문을 싣지 않습니다. Caddy 접근 로그는 서버에서는 `q`만 지우지만, 밖으로 보낼 때는 `uri`의 쿼리 전체를 뗍니다. Caddy 줄의 요청 헤더(`request.headers`)는 통째로 비워 보냅니다. 오류 로그(`http.log.error`)에는 검색 주소가 실린 Referer와 User-Agent가 남기 때문입니다(서버 로컬 Caddy 오류 로그의 Referer는 그대로 남음). `Cookie`·`Authorization`은 원래도 Caddy가 가립니다(`REDACTED`).
- **지표(60초 간격)**: 호스트는 메모리 available·전체·swap, CPU, load(1·5·15분), 루트 디스크(남은 용량·크기), OOM kill 누계(`node_vmstat_oom_kill`, 서버 전체)만, 컨테이너는 서비스별 working set·rss·swap·한도, CPU, OOM 횟수, 시작 시각(바뀌면 재시작)만 보냅니다. 예상 활성 시리즈는 약 100개(호스트 약 26: 2 vCPU×8 모드 CPU 16, 메모리 4, load 3, 디스크 2, OOM 1 / 컨테이너 상시 10개×7)로 무료 한도(10k)보다 훨씬 작습니다(배포로 컨테이너가 바뀌면 그 컨테이너 시리즈가 새로 생기고 옛 것은 끊김).
- **배포와의 관계**: 배포는 alloy를 뺀 서비스만 healthy까지 기다리고, alloy는 그 뒤 매번 다시 만듭니다(설정 반영). alloy가 뜨지 않아도 경고 한 줄만 남고 배포는 성공합니다. `GRAFANA_CLOUD_*` 다섯 값 중 하나라도 비면 alloy는 수집기를 띄우지 않고 대기만 합니다(healthy, 전송 없음).
- **첫 배포**: `cgroup_parent`가 모든 서비스에 새로 붙어 postgres·redis·mongo·caddy를 포함한 전 서비스가 한 번 다시 만들어집니다(짧은 중단, 데이터는 볼륨에 그대로).

**Grafana Cloud 연결(운영자, 한 번)**

1. Grafana Cloud(Free)에 가입하고 스택을 만듭니다(지역은 서버와 가까운 곳).
2. 스택의 Loki·Prometheus 「Details」에서 push 주소와 사용자 ID(숫자)를 확인합니다. Loki 주소는 `https://<loki-host>/loki/api/v1/push`, Prometheus 주소는 `https://<prometheus-host>/api/prom/push` 형식입니다.
3. Access Policy를 범위 `logs:write`·`metrics:write`만으로 만들고 그 토큰을 발급합니다. 읽기·관리 범위는 넣지 않습니다.
4. 서버 `/opt/aitube/.env.prod`에 `GRAFANA_CLOUD_LOKI_URL`·`GRAFANA_CLOUD_LOKI_USER`·`GRAFANA_CLOUD_PROM_URL`·`GRAFANA_CLOUD_PROM_USER`·`GRAFANA_CLOUD_TOKEN`을 넣습니다(따옴표 없이). 토큰은 비밀이라 저장소·채팅에 남기지 않습니다.
5. 다음 배포를 기다리거나 서버에서 `dc up -d --wait --no-deps --force-recreate alloy`로 바로 반영합니다.
6. 확인: `dc logs --tail 30 alloy`에 전송 오류(401·403·404)가 없고, Grafana Explore에서 Loki `{service="api"}`, Prometheus `node_memory_MemAvailable_bytes`와 `container_memory_working_set_bytes`(라벨 `service`)가 보이면 정상입니다.

#### 8.9 경보·대시보드 (Grafana Cloud, 코드로 관리)

경보 규칙과 운영 대시보드는 `infra/grafana/` 파일이 원본입니다. Mac에서 `infra/grafana/sync-grafana.sh`가 Grafana HTTP API로 올립니다. 여러 번 실행해도 결과가 같습니다(uid·이름 고정, 덮어쓰기). 기준은 [`slo.md`](slo.md)의 「경보」입니다.

| 파일                  | 내용                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| `alert-rules.json`    | 규칙 그룹 `aitube-slo`(폴더 `aitube`, 60초마다 평가). 규칙마다 contact point `aitube-slack`을 직접 지정 |
| `dashboard.json`      | 대시보드 「aitube 운영」(uid `aitube-ops`, 폴더 `aitube`): 호스트·컨테이너(`service`)·api 접근 로그     |
| `slack-template.tmpl` | Slack 알림 서식(템플릿 그룹 `aitube-slack`): 제목 `aitube.slack.title`, 본문 `aitube.slack.text`        |
| `sync-grafana.sh`     | contact point 확인 → 알림 템플릿 → 데이터 소스 uid 조회 → 폴더(없으면 생성) → 규칙 → 대시보드           |

**경보 (Slack `#aitube-alerts`)**

| 규칙 uid                   | Slack 제목                              | 조건                                                                                                        | 지속 | SLO·근거                             |
| -------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------ |
| `aitube-api-5xx`           | 공개 api 오류 증가                      | 공개 api(`/public/videos`, `/public/videos/<id>`, `/search`) 5분: 5xx / 요청(429 제외) > 5%, 요청 20건 이상 | 1분  | SLO 2 공개 api 오류율(즉시 경보 5%)  |
| `aitube-host-memory`       | 서버 메모리 부족                        | `min(node_memory_MemAvailable_bytes)` < 200MiB                                                              | 10분 | 즉시 경보, 「메모리 한도」 상향 기준 |
| `aitube-host-swap`         | 서버 swap 과다                          | swap 사용(`SwapTotal - SwapFree`) > 1GiB                                                                    | 5분  | 즉시 경보, 「메모리 한도」 상향 기준 |
| `aitube-host-disk`         | 서버 디스크 부족                        | 루트 디스크 사용률 ≥ 85%                                                                                    | 10분 | 즉시 경보                            |
| `aitube-host-oom`          | 메모리 부족으로 프로세스 강제 종료(OOM) | `increase(node_vmstat_oom_kill[10m])` > 0(서버 전체 OOM kill)                                               | 즉시 | 「메모리 한도」 상향 기준(OOM kill)  |
| `aitube-container-restart` | 컨테이너 재시작                         | 서비스별 `changes(container_start_time_seconds[10m])` > 0                                                   | 즉시 | 보조: 어느 서비스가 다시 시작했는지  |
| `aitube-alloy-down`        | 서버 지표 수집 끊김                     | 서버 지표 시리즈 수(`count(node_memory_MemAvailable_bytes) or vector(0)`) < 1                               | 10분 | 지표 경보의 전제(수집 끊김)          |
| `aitube-logs-down`         | 서버 로그 수집 끊김                     | 10분 동안 Loki 새 로그 0줄(모든 서비스)                                                                     | 5분  | 5xx 경보의 전제(로그 전송만 끊김)    |

"즉시"는 지표가 조건을 넘은 첫 평가(60초 주기, 지표도 60초 간격)에서 울린다는 뜻입니다. 지속 시간이 있는 규칙은 그 시간만큼 조건이 이어져야 울립니다.

- **5xx**: SLO 2는 공개 사이트가 부르는 api만 봅니다. 그래서 분자·분모 모두 공개 경로만 셉니다. 관리자(`/admin/…`)·워커(`/internal/…`)·`/health`·없는 경로(404 스캔)는 넣지 않습니다. 공개 경로는 api의 공개 컨트롤러(`public/videos`, `search`)입니다. 공개 api를 새로 만들면 `alert-rules.json`과 대시보드의 `url_path` 정규식에 더합니다. 5분 공개 요청 20건 미만이면 1~2건으로 비율이 튀지 않게 판정하지 않습니다. 429(검색 IP 제한)는 분모에서 뺍니다. 5xx가 0건이면 질의 결과가 없어 정상으로 봅니다.
- **OOM**: 커널의 OOM kill 누계(`/proc/vmstat`의 `oom_kill`, 서버 전체)가 늘면 경보합니다. 컨테이너가 살아 있는 채 자식 프로세스만 죽는 경우(예: postgres 백엔드)도 잡지만, 어느 컨테이너인지는 알려 주지 않습니다. 함께 온 재시작 경보, 대시보드의 컨테이너 메모리, 서버 `dmesg`와 `docker events`의 `oom`·`die` 이벤트(재시작 경보 명령, 맨 아래 `die` 바로 앞 같은 시각의 `oom`이 이번 종료의 OOM)로 찾습니다. cAdvisor의 `container_oom_events_total`은 커널 로그(`/dev/kmsg`)를 읽어 세는데 alloy는 그 권한이 없어 늘 0입니다(실측). 그래서 쓰지 않습니다.
- **재시작**: 같은 컨테이너의 시작 시각이 바뀌면 경보합니다. 주 프로세스가 OOM kill되거나 비정상 종료돼 `restart: unless-stopped`로 다시 시작된 경우이고, 운영자의 `dc restart`와 서버 재부팅 때도 서비스마다 납니다. 배포는 새 컨테이너(새 시계열)라 세지 않습니다. 재시작이 표본 간격(60초)보다 짧게 두 번 이어지면 한 번으로 보입니다.
- **데이터 없음(no data)**: 수집이 끊기면 모든 지표·로그 경보가 동시에 "데이터 없음"이 됩니다. 그래서 개별 규칙은 데이터 없음을 정상으로 두고, 끊김은 지표용 `aitube-alloy-down`과 로그용 `aitube-logs-down`으로만 알립니다(이 둘은 데이터 없음도 경보). alloy가 통째로 멈추면 둘 다 옵니다. 로그 끊김의 근거: mongo는 1분마다 체크포인트 로그(`WTCHKPT`, 소음 필터에서 남김)를 내므로 트래픽이 없는 밤에도 10분 0줄은 정상이 아닙니다(실측 60초 간격). 질의 자체가 실패하면(Grafana Cloud 쪽 오류) 기본 동작대로 `DatasourceError` 경보가 갑니다(규칙의 contact point로).
- **알림**: 규칙마다 contact point `aitube-slack`을 직접 지정합니다(Grafana의 규칙별 contact point 선택, 알림 정책 트리를 쓰지 않음). 그래서 이 스택의 알림 정책 트리와 다른 규칙의 경로는 건드리지 않습니다. 같은 경보는 `alertname`으로 묶고, 첫 알림까지 30초, 묶음 갱신 5분, 계속 울리는 중이면 4시간마다 다시 보냅니다. 복구되면 복구(Resolved) 알림을 보냅니다(contact point의 「Disable resolved message」를 끈 채로 둡니다).
- **대시보드만**: p95 지연(검색 `/search`, 피드·상세 `/public/videos`), 요청 수, 컨테이너 메모리(한도 대비)·시작 시각은 경보 없이 봅니다(`slo.md`). 처리 신선도는 DB 값이라 관리자 상태 페이지(MON-4)에서 봅니다.
- **Slack 서식**: Grafana 기본 서식(`[FIRING:1] …`, `Value: A=1, C=1`, 라벨 목록)은 제목·요약이 반복되고 값이 묻혀서 `slack-template.tmpl`로 바꿉니다. 내용은 규칙의 annotations가 줍니다: `summary`(값 줄), `panel`(패널 제목, `__dashboardUid__`·`__panelId__`로 Grafana가 건마다 그래프 링크 `PanelURL`을 채움), `check`(무엇을 보는지), `command`(서버에 그대로 붙여 넣는 전체 명령), `hint`(결과 해석, 있는 규칙만), `target`(평가 오류 때 대상 이름).
  - 경보 1건: 제목 `🔴 <Slack 제목>[ · <service>]`, 본문은 값 줄 → `📊 그래프 열기 → 「패널 제목」`(링크) → `🖥 <무엇을 보는지>:` + 코드 블록 명령 → 해석 한 줄. 그래프가 없는 규칙(수집 끊김)은 링크 줄이 없습니다.
  - 울리는 건이 2건 이상: 제목 `🔴 <Slack 제목> · N건`, 본문 `• <service>: <값 줄>` 목록, 그래프·명령은 첫 건 기준으로 한 번, 서비스가 있으면 「명령은 <service> 기준입니다」 한 줄.
  - 울리는 1건 + 복구가 섞임: 공통 라벨에 service가 없어 제목은 `🔴 <Slack 제목>`(건수·서비스 없음)이고, 어느 서비스인지 남기려고 본문은 `• <service>: <값 줄>` 목록 형식 + 그래프·명령, 끝에 `✅ 복구 · <service>`입니다.
  - 복구만: 제목 `✅ 복구 · <Slack 제목>[ · <service>][ · N건]`(1건이면 본문 없음, 여러 건이면 `• <service>` 목록).
  - 평가 오류(`DatasourceError`)·데이터 없음(`DatasourceNoData`): Grafana가 원래 규칙의 annotations를 그대로 실어 보내 임계 위반처럼 읽히므로 값 줄 대신 제목 `⚠️ 감시 확인 불가 · <규칙 제목>[ · <service>]`, 본문 `Grafana가 데이터를 조회하지 못해 판정을 못 하고 있습니다(<대상> 상태는 지금 알 수 없습니다)`와 `🔗 규칙 열기`(건의 `GeneratorURL`)를 보냅니다. 여러 규칙이 함께 실패하거나 복구와 섞여 제목에 규칙 이름이 없으면 본문에 실패 건마다 `• <규칙 제목> 규칙 열기`(링크가 비어도 이름은 남김)를 적습니다. 오류 원문은 싣지 않습니다. 복구는 `✅ 감시 정상화 · <규칙 제목>`(섞인 알림에서도 같은 줄).
  - 요약이 없는 알림(contact point 「Test」 등)은 alertname 한 줄입니다.
  - 명령은 비밀을 출력하지 않는 것만 씁니다: `docker events`는 `--format`으로 시각·이벤트·종료 코드만 정하고(라벨·환경 미출력), `compose config`·`env`·`.env.prod` 읽기는 넣지 않습니다. annotation은 Grafana가 템플릿으로 해석하므로 docker `--format`의 `{{.Name}}`은 ``{{`{{.Name}}`}}``처럼 감싸 글자 그대로 나가게 합니다.
  - 예(admin 재시작): 제목 `🔴 컨테이너 재시작 · admin`, 본문 `재시작: 1회 (최근 10분, 배포 제외)` / `📊 그래프 열기 → 「재시작 (1시간, 배포 제외)」` / `🖥 직전 종료 원인(최근 1시간 종료·OOM 이벤트)과 마지막 로그:` + `sudo docker events --since 1h --until 0s --filter container=aitube-prod-admin-1 --filter event=die --filter event=oom --format '{{.Time}} {{.Action}} exitCode={{index .Actor.Attributes "exitCode"}}'`·`… logs --tail 50 admin` / 해석 두 줄. 해석: 맨 아래 `die` 줄이 이번 종료이고 그 위는 앞선 종료 기록입니다. 그 바로 앞(같은 시각)에 `oom` 줄이 있으면 메모리 부족(OOM kill)입니다. `die exitCode=137`만 있으면 강제 종료(kill), 0·143은 정상 종료 신호(운영자 재시작·서버 재부팅 등, 코드로는 둘을 구분할 수 없음), 그 밖의 코드는 앱 오류입니다. 출력이 비면 원인을 알 수 없으므로 마지막 로그로 판단합니다. `docker inspect`의 `State.OOMKilled`·`ExitCode`는 자동 재시작 뒤 지금 상태(false·0)로 바뀌어 직전 종료 원인을 보여 주지 않으므로 이벤트 기록을 씁니다(`--until`이 없으면 명령이 끝나지 않고 계속 기다립니다). 복구는 `✅ 복구 · 컨테이너 재시작 · admin`.
- **UI 편집**: API로 올린 규칙과 알림 템플릿은 Grafana UI에서 "Provisioned"로 잠깁니다. 저장소와 어긋나지 않게 하려는 것이라, 바꿀 때는 파일을 고치고 다시 실행합니다. 대시보드는 UI에서 고칠 수 있지만 다음 실행 때 파일 내용으로 덮어씁니다. 경보를 잠시 끄려면 UI의 Silence를 씁니다(잠기지 않음).
- **감시 공백**: 컨테이너 지표가 아예 비면(운영 cgroup 경로가 예상과 다를 때) 재시작 경보는 조용하고, 지표 끊김 경보는 호스트 지표 기준이라 울리지 않습니다. 첫 반영 뒤 대시보드 컨테이너 패널에 서비스 10개가 보이는지 확인합니다. OOM 경보는 서버 단위라 컨테이너를 가리키지 않습니다.

**반영 (운영자, 파일을 고칠 때마다)**

1. Slack contact point(한 번): Slack 앱의 Incoming Webhook을 `#aitube-alerts`에 만들고, Grafana 「Alerting → Contact points → Add contact point」에서 이름 `aitube-slack`, Integration Slack, Webhook URL에 그 주소를 넣습니다. 웹훅 주소는 비밀이라 저장소·채팅에 남기지 않습니다. 3을 한 번 실행해 템플릿이 올라간 뒤 이 contact point를 다시 열어(「Edit」) 「Optional Slack settings」의 「Title」에 `{{ template "aitube.slack.title" . }}`, 「Text body」에 `{{ template "aitube.slack.text" . }}`를 넣고 저장합니다(한 번만, 템플릿 내용을 고칠 때는 3만 다시 실행). 스크립트는 contact point를 바꾸지 않습니다. 「Test」는 contact point(웹훅)만 시험합니다. 규칙에서 Slack까지 전체 경로는 4의 재시작 시험으로 확인합니다.
2. 토큰: 「Administration → Users and access → Service accounts」에서 service account를 만들고 토큰을 발급합니다(만료를 짧게, 예: 1일). 역할은 basic role `None`에 아래 fixed role 3개만 줍니다. 역할 선택 화면은 묶음 이름과 표시 이름으로 보여 줍니다.

   | 화면 표시 (묶음: 이름)                   | 역할 id                              | 쓰는 단계                                  |
   | ---------------------------------------- | ------------------------------------ | ------------------------------------------ |
   | 「Alerting: Write via Provisioning API」 | `fixed:alerting.provisioning:writer` | contact point 확인, 알림 템플릿, 경보 규칙 |
   | 「Folders: Writer」                      | `fixed:folders:writer`               | 폴더, 그 안 대시보드(대시보드 쓰기 포함)   |
   | 「Data sources: Reader」                 | `fixed:datasources:reader`           | 데이터 소스 uid 조회                       |

   스택에서 fixed role을 고를 수 없으면 basic role `Admin`으로 짧은 만료 토큰을 만들고 실행 직후 지웁니다(조직 전체 권한이라 최소 권한이 아님). 수집용 Access Policy 토큰(8.8)과는 다른 토큰입니다.
3. 실행(Mac, 저장소 루트, `curl`·`jq` 필요). 주소는 `https://`만 받습니다. 토큰은 셸 환경 변수로 넘기고, 스크립트는 curl 명령행 인자가 아니라 설정 입력으로 넘깁니다(환경 변수는 같은 사용자의 자식 프로세스 환경에는 보입니다). 명령 기록에 남지 않게 `read -s`로 넣습니다.

   ```bash
   read -rs GRAFANA_TOKEN && export GRAFANA_TOKEN
   GRAFANA_URL=https://<stack>.grafana.net infra/grafana/sync-grafana.sh
   unset GRAFANA_TOKEN
   ```

   성공하면 `알림 템플릿: 반영 (aitube-slack)`·`폴더`·`경보 규칙: 반영 (aitube-slo, 8개 → aitube-slack)`·`대시보드: 반영`이 나옵니다. 실패하면 단계 이름과 실패 종류(HTTP 코드로 거절됨, 또는 응답 없음으로 결과 미확인), 거절이면 Grafana 응답 앞부분(토큰 없음)을 출력하고 멈춥니다. 경보 규칙 상태도 함께 나옵니다: 「이번 실행으로 반영 안 됨」·「거절됨」·「결과 미확인」(Grafana 「Alert rules」에서 확인) 또는 「API가 받아들임」. 받아들임은 Grafana가 규칙을 저장했다는 뜻이고 Slack 전달은 4로 확인합니다. 규칙과 Slack 경로는 한 요청이라 함께 반영되거나 함께 실패합니다. 고친 뒤 다시 실행하면 됩니다.
4. 경보 시험: 서버에서 `dc restart admin`(관리자 앱만 1~2초 중단)을 실행합니다. 평가 주기·표본 간격·첫 알림 대기에 따라 대략 2~3분 안에 `aitube-container-restart` 경보가 Slack에 오고, 10분 창이 지나면 복구 알림이 옵니다. 메시지가 「Slack 서식」의 예처럼 `🔴 컨테이너 재시작 · admin`과 값 줄·그래프 링크·명령으로 오고(링크를 눌러 패널이 열리는지, 명령을 서버에 붙여 넣어 실행되는지도 봅니다), 복구는 `✅ 복구 · 컨테이너 재시작 · admin`인지 봅니다. `[FIRING:1]`과 `Value:`·라벨 목록이 보이면 1의 Title·Text body 설정이 빠진 것입니다. 다른 경보는 「Alerting → Alert rules」에서 규칙의 현재 값과 상태(Normal·Pending·Firing)로 확인합니다.
5. 첫 반영 확인: Explore(Prometheus)에서 `node_vmstat_oom_kill` 표본이 있는지(OOM 경보의 전제, alloy가 이 지표를 보내는 배포 뒤), 대시보드 컨테이너 패널에 서비스 10개가 보이는지 봅니다.

### 부하 시험 (k6)

small(2GB) 서버가 동시 사용자 몇 명까지 SLO([`slo.md`](slo.md): 피드·상세 p95 0.5초, 검색 p95 1.5초, 5xx 1% 미만)를 지키는지, 먼저 한계에 닿는 곳(web·api·embedder·postgres·메모리)이 어디인지 잽니다. 스크립트는 `infra/load/`(`load-common.js`는 두 스크립트가 함께 쓰는 단계·요약 모듈)이고 결과 수치는 저장소에 넣지 않습니다.

| 스크립트              | 어디서 → 어디로                                        | 한 사용자의 흐름                                                                        |
| --------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `public-feed-load.js` | Mac → 공개 주소(Caddy → web → api)                     | 메인 피드 → 2~6초 → 분류 탭 하나 → 2~6초 → 두 화면에 있던 영상 하나의 상세 → 5~15초     |
| `search-load.js`      | 서버의 k6 컨테이너 → 내부 네트워크의 `api:3001/search` | 검색 → 결과 읽기 4~10초 → 다음 검색(질문형 검색어 31개를 사용자마다 다른 자리부터 돌림) |

- **단계**: 동시 사용자 5 → 10 → 20 → 40, 단계마다 5분(앞 15초는 사용자 수를 늘리는 시간). 전체 약 20분에 끝납니다. 5분인 이유: Grafana 공개 api 패널이 직전 5분 창이라 단계가 끝나는 시각의 값이 그 단계만 담습니다.
- **실행 변수**(`-e 이름=값`):

  | 변수                   | 기본값       | 뜻                                                                                                                                                             |
  | ---------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `BASE_URL` / `API_URL` | 없음(필수)   | 피드 시험의 공개 주소 / 검색 시험의 api 주소                                                                                                                   |
  | `STAGE_VUS`            | `5,10,20,40` | 단계별 동시 사용자 수(쉼표, 같은 값을 두 번 쓰면 시작 전에 멈춤)                                                                                               |
  | `STAGE_SECONDS`        | `300`        | 단계 하나의 길이(초, 15보다 커야 함). 300 미만이면 Grafana 패널 값에 앞 단계가 섞임                                                                            |
  | `THINK_SCALE`          | `1`          | 읽는 시간 배율(0.5면 절반)                                                                                                                                     |
  | `SIMULATE_CLIENTS`     | 끔           | `1`이면 검색 시험이 사용자마다 다른 시험용 IP를 `x-aitube-client-ip`로 보냄(시험 전용, 내부 api 주소 `http://api:3001`에만 사용, 아래 「검색 시험과 IP 제한」) |
  | `INCLUDE_STATIC`       | 끔           | `1`이면 피드 시험이 페이지의 `/_next/static` JS·CSS도 사용자마다 한 번씩 받음                                                                                  |
  | `SUMMARY_JSON`         | 없음         | k6 원본 요약을 저장할 파일 경로(저장소 밖, 폴더는 미리 만듦)                                                                                                   |

- **판정**(k6 `thresholds`): 엔드포인트(`feed`·`category`·`detail`·`search`)별·단계별 **성공 응답의** p95가 SLO 값 미만, 5xx 비율 1% 미만(분모에서 429와 응답 없음을 빼는 SLO 2 정의대로, 정적 자원은 넣지 않음). 하나라도 넘으면 끝난 뒤 종료 코드 99입니다. 필수 경로(피드는 `feed`·`category`·`detail`, 검색은 `search`) 중 성공 표본이 0건인 것이 있으면 통과로 내지 않고 「판정 불가」와 종료 코드 99입니다.
- **자동 중단(단계별)**: 단계마다 그 단계의 오류율(연결 실패·10초 시간 초과·4xx·5xx·web 실패 화면)이 5%를 넘으면 즉시 멈춥니다. 판정은 그 단계가 시작되고 30초(단계 길이의 절반을 넘지 않음) 뒤부터라 첫 몇 건으로 멈추지 않고, 앞 단계의 정상 표본에 뒤 단계 오류가 묻히지 않습니다. 자동 중단이 보는 것은 k6가 받은 응답뿐입니다. 서버 메모리·swap은 보지 않으므로 아래 「수동 중단」은 운영자가 대시보드로 판단합니다.
- **결과**: 끝나면 단계별 표(단계 · 엔드포인트 · 성공 표본 · p95 · 기준 · 판정, 단계 · 오류율 · 5xx 비율)와 판정 줄이 나옵니다. 성공 표본이 0건인 칸은 p95·판정이 `—`(미측정)입니다. 검색은 `search_keyword_mode`(embedder가 1.5초 안에 답하지 못해 글자 검색만 한 비율)와 `search_rate_limited`(429 비율)도 보입니다. 중단으로 닿지 못한 단계와 분모가 0인 비율은 `—`입니다. **이 표는 k6가 밖에서 본 사용자 체감(외부 측정)이고 SLO 판정이 아닙니다.** SLO 2·4(공개 api 5xx·p95)는 같은 시간대의 Grafana 공개 api 패널(「공개 api 5xx 비율 (5분, 429 제외)」·「피드·상세 p95 (/public/videos)」·「검색 p95 (/search)」)로 판정합니다.
- **피드 시험이 재는 것**: 측정값은 Mac에서 본 페이지 응답 시간이라 집 인터넷 왕복 시간이 들어갑니다. web은 api 목록·상세 응답을 60초 캐시하므로 이 시험의 부하는 주로 web 화면 렌더링(SSR)에 걸리고 api는 거의 부르지 않습니다. 정적 자원은 브라우저가 처음 한 번 받고 캐시하며 SLO 대상이 아니라 기본으로 뺐습니다. web은 api 조회가 실패해도 HTTP 200으로 실패 안내를 그리므로, 본문에 그 제목(「API에 연결할 수 없습니다」·「API가 오류 상태를 반환했습니다」)이 있으면 실패(`page_failures`, 오류율에도 듦)로 셉니다. 상세 404도 오류로 셉니다(id는 방금 받은 공개 피드에서 고르므로 정상이면 거의 0건이고, 생기면 링크 추출·캐시 불일치 신호).
- **검색 시험과 IP 제한**: api는 검색을 클라이언트 IP당 분당 30회로 제한하고, `x-aitube-client-ip` 헤더(web이 방문자 IP로 넣음)가 없으면 소켓 IP로 셉니다. 그래서 k6 컨테이너 IP 하나로는 사용자 수와 관계없이 분당 30회만 통과해 측정할 수 없으므로, 시험 전용 변수 `SIMULATE_CLIENTS=1`을 켜면 사용자마다 RFC 2544 시험용 대역(`198.18.0.0/15`)의 다른 IP를 이 헤더로 보냅니다(사람 속도로 사용자당 분당 약 9회라 한도 밑). 이 변수를 끄면(기본) 첫 단계에서 429(`search_rate_limited`)가 오류율에 들어 1분 안에 자동 중단됩니다.

**언제·준비**

- 트래픽이 적은 때(대시보드 「요청 수 (api 전체, 1분, 상태 코드별)」가 낮을 때)에 합니다. 배포 중, 백업(매일 03:30), 검색 색인 백필이 도는 중에는 하지 않습니다(색인이 embedder를 함께 써서 검색 지연이 섞임).
- 시험 중 Slack 경보가 울릴 수 있습니다: 5xx 비율, 사용 가능 메모리 200MiB 미만, swap 1GiB 초과, OOM kill, 컨테이너 재시작. 시험 때문인지 시각으로 구분할 수 있게 시작·끝 시각을 적어 둡니다. 경보를 끄지는 않습니다(한계 신호를 그대로 봅니다).
- Grafana 「aitube 운영」 대시보드를 시험 시간대로 열어 둡니다(지표는 60초 간격이라 단계마다 2~3개 점): 「사용 가능 메모리」, 「swap 사용」, 「CPU 사용률」, 「load」, 「메모리 working set」, 「메모리 한도 대비」, 「재시작 (1시간, 배포 제외)」, 「OOM kill (서버 전체, 10분)」, 「요청 수 (api 전체, 1분, 상태 코드별)」, 「공개 api 5xx 비율 (5분, 429 제외)」, 「피드·상세 p95 (/public/videos)」, 「검색 p95 (/search)」.
- **수동 중단**: 「사용 가능 메모리」가 150MiB 아래로 내려가거나 「swap 사용」이 급히 늘면 바로 `Ctrl+C`로 멈춥니다(k6가 진행 중인 요청을 마치고 그때까지의 표를 출력). 서버 시험이 응답하지 않으면 다른 창에서 `ssh <server> 'sudo docker stop aitube-load-search'`.

**실행**(저장소 루트, `<도메인>`·`<server>`는 실제 값으로)

```bash
# 1) 공개 사이트(Mac). 결과 파일을 남기려면 SUMMARY_JSON 줄을 함께
mkdir -p ~/aitube-load-results
k6 run -e BASE_URL=https://<도메인> \
  -e SUMMARY_JSON="$HOME/aitube-load-results/feed-$(date +%Y%m%d-%H%M).json" \
  infra/load/public-feed-load.js

# 2) 검색 api(서버 내부망). 스크립트 세 개를 서버 ~/aitube-load에 바로 덮어쓰고(다시 실행해도 같은 경로) k6 컨테이너로 실행(첫 실행 때 이미지를 받음)
ssh <server> 'mkdir -p aitube-load' && scp infra/load/*.js <server>:aitube-load/ && \
ssh -t <server> 'sudo docker run --rm -it --name aitube-load-search --memory 192m \
  --network aitube-prod_internal -v "$HOME/aitube-load:/load:ro" -e API_URL=http://api:3001 -e SIMULATE_CLIENTS=1 \
  grafana/k6:2.4.0@sha256:d41bb79cd8de5a7ad619b53570e3712633e8bff0937010a5c6c57a4747e7a276 run /load/search-load.js'
```

- 네트워크 `aitube-prod_internal`은 compose 프로젝트 `aitube-prod`의 `internal` 네트워크이고 api는 그 안에서 `api:3001`입니다. k6 컨테이너는 `--memory 192m`으로 묶었습니다(로컬 실측: 40명에서 약 60MiB). 이 메모리도 서버 2GB에서 나가므로 결과를 읽을 때 감안합니다.
- 두 시험을 동시에 돌리지 않습니다(한계 원인을 가르기 어려움). 단계를 줄여 보려면 `-e STAGE_VUS=5,10 -e STAGE_SECONDS=60`처럼 줍니다.

**결과 기록 양식**(시험마다 한 벌, 저장소 밖에 보관)

| 시험 | 단계(동시 사용자) | 엔드포인트 | k6 성공 표본 | k6 p95(ms, 체감) | k6 오류율 | k6 5xx 비율 | keyword 비율(검색) | Grafana api p95(SLO 3·4) | Grafana 5xx 비율(SLO 2) | SLO 판정 | 사용 가능 메모리 최저 | swap 최대 | CPU 최대 | 한도에 가장 가까운 컨테이너(working set / 한도) | 메모 |
| ---- | ----------------- | ---------- | ------------ | ---------------- | --------- | ----------- | ------------------ | ------------------------ | ----------------------- | -------- | --------------------- | --------- | -------- | ----------------------------------------------- | ---- |
| 피드 | 5                 | feed       |              |                  |           |             | —                  |                          |                         |          |                       |           |          |                                                 |      |

k6 칸은 끝난 뒤 표에서, Grafana 칸은 **각 단계가 끝나는 시각**(시작 + 5분 × 단계 번호)의 「피드·상세 p95 (/public/videos)」 또는 「검색 p95 (/search)」와 「공개 api 5xx 비율 (5분, 429 제외)」 값(직전 5분 = 그 단계)을 옮기고(`STAGE_SECONDS`를 300 미만으로 줄이면 이 5분 창에 앞 단계 표본이 섞여 단계별 판정이 흐려지므로, 그때 Grafana 칸은 참고값으로만 적습니다), SLO 판정은 Grafana 칸으로 합니다. 시작·끝 시각, 커밋, 서버 종류(t4g.small)를 표 위에 적고, 처음 SLO를 넘은 단계와 그때 가장 먼저 한계에 닿은 지표(위 패널 이름)를 결론으로 한 줄 남깁니다.

### 배포·되돌리기

평소 배포는 아래 「[자동 배포 (GitHub Actions)](#자동-배포-github-actions)」입니다. 이 스크립트는 비상용(자동 배포를 쓸 수 없을 때)이고 서버 단계는 같습니다(차이는 그 절). Mac, 저장소 루트에서 실행합니다. 서버 주소와 도메인은 환경 변수로 넘깁니다(저장소에 쓰지 않음).

```sh
AITUBE_DEPLOY_HOST=<server> AITUBE_DEPLOY_DOMAIN=<domain> infra/deploy.sh                  # 커밋된 HEAD 배포
AITUBE_DEPLOY_HOST=<server> AITUBE_DEPLOY_DOMAIN=<domain> infra/deploy.sh rollback <태그>   # 서버에 남은 태그로 되돌리기
```

`<server>`는 ssh 대상(예: `ubuntu@<server>`, Tailscale SSH)입니다. 준비: Mac에서 `ssh <server>`가 되고, Docker가 linux/arm64 이미지를 빌드할 수 있고(Apple Silicon은 기본), 서버 `.env.prod`에 `AITUBE_IMAGE_TAG=` 줄이 있어야 합니다.

**배포 순서**(단계마다 `==>` 한 줄을 출력):

1. 작업 트리에 커밋하지 않은 변경(추적·미추적)이 있으면 거부합니다. 태그는 `git rev-parse --short=12 HEAD`입니다.
2. 서버 `.env.prod`에서 `AITUBE_IMAGE_TAG` 값만 읽어 현재 태그를 확인합니다(되돌리기 안내용). 줄이 없으면 시작하지 않습니다. 파일의 다른 내용은 읽거나 Mac으로 가져오지 않습니다.
3. api·web·admin·embedder를 `--platform linux/arm64`로 빌드하고 `docker save | gzip | ssh … docker load`로 싣습니다.
4. `compose.prod.yaml`·`Caddyfile`·`postgres/init/001-extensions.sql`·`alloy/config.alloy`·안내판(`infra/server/README.server.md` → `/opt/aitube/README.md`)을 서버 준비 폴더(`/opt/aitube/.deploy`)에 받습니다.
5. 서버에서 한 번에: 네 이미지가 있는지 확인 → 준비 폴더의 파일 내용을 제자리 파일에 덮어씀(inode 유지) → `.env.prod`의 `AITUBE_IMAGE_TAG=` 한 줄만 새 태그로 바꿈 → alloy를 뺀 서비스만 `up -d --wait`(migrate가 먼저 돎) → `caddy reload`(매번. Caddyfile은 파일 하나를 바인드 마운트하므로 내용만 덮어쓰면 실행 중인 caddy도 새 내용을 보고, reload는 무중단이며 설정 오류면 실패) → alloy를 다시 만들어 healthy까지 최대 90초 기다림(**실패해도 경고 한 줄만, 배포는 계속**: 수집기 이미지 받기 실패·설정 오류가 서비스 배포를 막지 않게) → `ps -a` 출력과 상시 서비스(migrate·alloy 제외 전부) `running healthy` 확인. 사람이 편집기로 Caddyfile을 새로 써서 caddy가 옛 파일을 보고 있으면 그때만 caddy를 다시 만듭니다.
6. Mac에서 `https://<domain>/`가 200, `/admin`이 404인지 확인합니다. 둘 중 하나라도 다르면(연결 실패 포함) 실패입니다.
7. 확인이 성공한 뒤에만 이미지를 정리합니다. 저장소별로 현재 태그와 직전 태그(되돌리기 대상)를 항상 남기고, 나머지는 최근 것으로 채워 3개만 둡니다.

**실패하면** 0이 아닌 코드로 끝나고 이미지는 정리하지 않습니다. 태그를 바꾼 뒤의 실패에는 원인 확인 명령과 `rollback <이전 태그>` 명령을 출력합니다. 같은 배포를 다시 실행해도 됩니다(파일을 다시 올리고 reload까지 다시 함). **자동 롤백은 하지 않습니다.** migrate가 이미 DB를 바꿨을 수 있어, 이전 이미지가 새 스키마에서 도는지 사람이 판단해야 합니다(새 스키마와 옛 코드가 함께 도는 규칙은 D7-3). 맞지 않으면 되돌리기 대신 고친 커밋을 다시 배포하거나, 마지막 수단으로 백업에서 복원합니다(8.6과 같은 순서).

**되돌리기**(`rollback <태그>`)는 빌드·전송·파일 갱신 없이 5~7만 합니다. **이미지 태그만 되돌리고 서버 파일(compose·Caddyfile·init SQL·alloy 설정)은 되돌리지 않습니다.** 파일 변경이 원인이면 고친 커밋을 다시 배포합니다. 서버에 그 태그 이미지 4개가 모두 있어야 하고(`sudo docker image ls 'aitube-*'`), 없으면 아무것도 바꾸지 않고 실패합니다. 저장소별로 3개(현재·직전·그 밖의 최근 것)만 남으므로 그 밖의 태그로는 되돌릴 수 없습니다(그때는 그 커밋을 체크아웃해 배포). **embedder를 넣기 전 커밋의 태그로 되돌릴 때**: 그 태그에는 `aitube-embedder` 이미지가 없습니다. 그래서 되돌리기(이 스크립트와 자동 배포 Rollback 모두)는 현재 태그의 embedder 이미지를 대상 태그 이름으로도 붙여(서버 compose에는 embedder가 남아 있어 이미지 이름이 필요) **embedder를 끄고**(`up -d --wait --scale embedder=0`) 상태 확인에서도 뺀 뒤 진행하고, 경고 한 줄을 냅니다. 옛 코드는 embedder를 부르지 않으므로, 첫 배포 실패 원인이 embedder 자체여도 되돌리기는 나머지 서비스(상시 8개)의 healthy만 보고 끝납니다. 다음 배포(새 커밋)는 평소대로 embedder를 띄웁니다. 현재 태그에도 embedder 이미지가 없으면 그대로 실패합니다. api·web·admin이 없으면 지금처럼 실패합니다.

- `.env.prod`의 다른 값(비밀번호·도메인 등)은 배포가 바꾸지 않습니다. 서버에서 직접 고친 뒤 `docker compose … up -d --wait`를 합니다(5의 수동 기동).
- 백업 스크립트·systemd 유닛(8절)은 배포에 넣지 않았습니다. 설치 순서(수동 백업 성공 뒤 timer, 새 서버는 복원 뒤)가 배포와 다르고 거의 바뀌지 않으므로, 고쳤을 때만 8.3의 ①을 다시 실행합니다.

### 자동 배포 (GitHub Actions)

평소 배포는 이 경로입니다. `master`에 push하면 CI를 통과한 커밋만 서버에 배포합니다. 위 `infra/deploy.sh`는 비상용(자동 배포를 쓸 수 없을 때)으로 남겨 두고 동작은 바꾸지 않았습니다. 저장소에는 실제 서버 주소·도메인·tailnet 이름을 쓰지 않고, GitHub 저장소 Secrets/Variables에 둡니다.

**워크플로** (`.github/workflows/`)

| 파일                | 트리거                                 | 하는 일                                                                                                                                                                                        |
| ------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploy.yml`        | `push` `master`                        | ① `ci.yml`(verify·verify:db)을 게이트로 부름 → ② arm64 러너에서 api·web·admin·embedder 이미지와 서버 파일 묶음을 빌드해 GHCR에 push(태그 = 커밋 해시 12자) → ③ `server-deploy.yml`로 서버 배포 |
| `rollback.yml`      | 수동(`workflow_dispatch`, 입력 태그)   | 빌드 없이 `server-deploy.yml`로 `rollback <태그>`                                                                                                                                              |
| `server-deploy.yml` | `workflow_call`(위 둘만 부름)          | Tailscale(OAuth, `tag:ci`, 임시 노드) → `ssh deploy@<서버>`로 `<모드> <태그>` 한 줄 → 러너에서 `https://<domain>/` 200·`/admin` 404 확인                                                       |
| `ci.yml`            | `push`(master 제외)·PR·`workflow_call` | 기존 CI. master push에서는 `deploy.yml`이 불러 한 번만 돈다                                                                                                                                    |

- 배포·롤백은 같은 동시성 그룹(`production-deploy`)이라 한 번에 하나만 돌고, 진행 중인 것은 취소하지 않습니다(다음 실행이 기다림, 기다리는 실행이 여럿이면 마지막 것만 남음).
- 권한: 워크플로 기본 `permissions: {}`. `packages: write`는 이미지를 올리는 `build` 잡에만, `contents: read`는 CI와 checkout에만 줍니다. 포크 PR에서는 배포가 돌지 않습니다(`push`·`workflow_dispatch`만).
- 자동 롤백은 없습니다. 실패하면 잡이 실패하고 GitHub가 알립니다.
- 자동 배포(Deploy·Rollback)가 진행 중일 때 Mac 비상 배포(`infra/deploy.sh`)를 함께 돌리지 않습니다. GitHub 동시성 그룹은 Mac 실행을 막지 못합니다. 준비 폴더는 서로 다르지만(자동은 실행마다 새 폴더) 둘 다 같은 서버 파일·태그 줄을 바꿉니다.

**서버 쪽 권한 경계**

- `deploy` 사용자의 로그인 셸은 제한 셸 `/usr/local/sbin/aitube-deploy-shell`입니다. 원격 명령이 정확히 `deploy <태그>`·`rollback <태그>`일 때만 `sudo -n /usr/local/sbin/aitube-deploy <모드> <태그>`를 실행하고, 대화형 로그인과 그 밖의 명령은 거절합니다.
- sudoers(`/etc/sudoers.d/aitube-deploy`)는 `deploy ALL=(root) NOPASSWD: /usr/local/sbin/aitube-deploy` 한 줄입니다. 스크립트 둘 다 root 소유 0755이고, 서버 배포 스크립트가 모드와 태그(`^[0-9a-f]{12}$`)를 다시 검증합니다.
- **서버 파일은 호출자가 보내지 않습니다.** CI가 같은 커밋으로 만든 파일 묶음 이미지(`aitube-deploy-files:<태그>`, `server/deploy-files.Dockerfile`: compose·Caddyfile·init SQL·alloy 설정·안내판만)를 서버 스크립트가 GHCR에서 받아 꺼냅니다. 그래서 `deploy`로 들어온 쪽은 GHCR에 이미 올라간 커밋 중 하나를 고를 수만 있고, `/opt/aitube`에 임의 내용을 쓸 수 없습니다.
- 서버 배포 스크립트(`server/aitube-deploy.sh`)의 서버 단계는 `infra/deploy.sh`와 같습니다: 이미지 확인(없으면 GHCR 공개 이미지를 받아 `aitube-<app>:<태그>` 이름만 남김) → (deploy만) 파일 묶음을 root 전용 준비 폴더에 꺼내 내용 덮어쓰기 → `AITUBE_IMAGE_TAG=` 한 줄 교체 → `up -d --wait` → `caddy reload` → 상시 서비스 healthy 확인 → 저장소별 3태그 정리(현재·직전 보존). 차이는 정리 시점 하나입니다. 공개 확인은 러너가 하므로, 정리가 공개 확인 전에 일어납니다(직전 태그는 항상 남아 되돌리기에는 지장이 없음).
- 서버 배포 스크립트와 제한 셸은 배포가 바꾸지 않습니다. 고쳤으면 아래 ③을 다시 실행해 설치합니다.
- **embedder 추가(S-1)로 서버 배포 스크립트의 이미지 목록이 바뀌었습니다.** 이 커밋을 처음 자동 배포하기 전에 ③(서버 준비)을 한 번 다시 실행하고, ⑤처럼 새 패키지 `aitube-embedder`를 공개로 바꿉니다. ③을 다시 하지 않으면 서버의 옛 스크립트가 embedder 이미지를 받지 않아, compose가 `aitube-embedder:<태그>`를 찾지 못하고 기동 단계에서 실패합니다.

**사용자 1회 설정**

① **tailnet 정책**(먼저 저장): 7절 정책에 `tag:ci`를 더합니다. 아래는 바뀌는 키만 보인 예시이고, 기존 `groups`를 비롯한 나머지 키와 관리자·워커 규칙은 그대로 둡니다. `ssh` 규칙의 action은 `accept`여야 합니다(`check`는 사람 재인증이 필요해 러너가 멈춤).

```json
{
  "tagOwners": {
    "tag:aitube-server": ["group:aitube-admins"],
    "tag:aitube-worker": ["group:aitube-admins"],
    "tag:ci": ["group:aitube-admins"]
  },
  "acls": [
    { "action": "accept", "src": ["group:aitube-admins"], "dst": ["tag:aitube-server:22,8443"] },
    { "action": "accept", "src": ["tag:aitube-worker"], "dst": ["tag:aitube-server:6379,3001"] },
    { "action": "accept", "src": ["tag:ci"], "dst": ["tag:aitube-server:22"] }
  ],
  "ssh": [
    {
      "action": "accept",
      "src": ["group:aitube-admins"],
      "dst": ["tag:aitube-server"],
      "users": ["ubuntu", "root"]
    },
    { "action": "accept", "src": ["tag:ci"], "dst": ["tag:aitube-server"], "users": ["deploy"] }
  ]
}
```

② **Tailscale OAuth 클라이언트**(①을 저장한 뒤: `tag:ci`가 `tagOwners`에 있어야 클라이언트에 그 태그를 고를 수 있음): tailnet 관리 콘솔 → Settings → OAuth clients에서 `auth_keys`(쓰기) scope와 태그 `tag:ci`로 만듭니다(워크플로의 `tailscale/github-action` v4.4.0 기준). 값은 ④의 Secrets에만 넣습니다.

③ **서버 준비**(멱등, 스크립트를 고쳤을 때도 같은 명령): Mac 저장소 루트에서 세 파일을 서버 운영자 홈의 새 0700 폴더로 보내 root로 실행합니다(공유 `/tmp`의 고정 경로는 다른 사용자가 미리 만들어 둘 수 있어 쓰지 않음). 그다음 서버 `.env.prod`에 `AITUBE_IMAGE_REGISTRY=ghcr.io/<owner 소문자>` 줄을 넣습니다(`infra/.env.prod.example`).

```sh
ssh <server> 'rm -rf ~/aitube-deploy-setup && install -d -m 700 ~/aitube-deploy-setup'
for f in aitube-deploy.sh aitube-deploy-shell.sh setup-deploy-user.sh; do
  ssh <server> "cat > ~/aitube-deploy-setup/$f" < infra/server/$f
done
ssh <server> 'sudo bash ~/aitube-deploy-setup/setup-deploy-user.sh && rm -rf ~/aitube-deploy-setup'
```

④ **GitHub 저장소 설정**(Settings → Secrets and variables → Actions):

| 종류     | 이름                   | 값의 출처                                                                    |
| -------- | ---------------------- | ---------------------------------------------------------------------------- |
| Secret   | `TS_OAUTH_CLIENT_ID`   | ②의 OAuth 클라이언트 ID                                                      |
| Secret   | `TS_OAUTH_SECRET`      | ②의 OAuth 클라이언트 비밀                                                    |
| Secret   | `AITUBE_DEPLOY_HOST`   | 서버의 tailnet 이름(MagicDNS). Secret이라 공개 저장소의 실행 로그에서 가려짐 |
| Variable | `AITUBE_PUBLIC_DOMAIN` | 공개 도메인(caddy `AITUBE_DOMAIN`과 같은 값)                                 |

⑤ **GHCR 패키지 공개**: 첫 push로 생기는 패키지 5개(`aitube-api`·`aitube-web`·`aitube-admin`·`aitube-embedder`·`aitube-deploy-files`)는 기본이 비공개라, 첫 배포는 서버가 이미지를 받지 못해 서버 단계에서 실패합니다. 이때 서버는 아무것도 바꾸지 않습니다(이미지를 확인한 뒤에 태그를 바꿈). GitHub → 프로필(또는 조직) → Packages → 각 패키지 → Package settings → Change visibility → Public으로 바꾼 뒤 실패한 실행에서 「Re-run failed jobs」를 누릅니다. 한 번 공개하면 이후 태그도 공개입니다.

⑥ **롤백**: Actions → 「Rollback」 → Run workflow → 태그(커밋 해시 12자) 입력. 되돌릴 태그는 **첫 실패** 로그의 서버 단계 출력에 나온 이전 태그를 씁니다(같은 태그로 다시 실행한 로그에는 이전 태그가 이미 실패한 태그로 찍힘). 서버에 그 태그가 없으면 GHCR에서 받고, 거기에도 없으면 아무것도 바꾸지 않고 실패합니다. 이미지 태그만 되돌리고 서버 파일은 되돌리지 않습니다. migrate가 DB를 바꿨으면 이전 이미지가 새 스키마와 맞는지 먼저 판단합니다(위 「배포·되돌리기」와 같은 주의).

⑦ **실패 때 볼 곳**: Actions 실행 화면에서 실패한 단계를 봅니다.

- `ci` 실패: 코드 문제이고 배포하지 않습니다.
- `build` 실패: 이미지 빌드·push 문제이고 서버는 그대로입니다.
- 「서버 배포 스크립트 실행」 실패: 출력의 `==>` 단계, `비정상: <서비스>`, 실패 안내(서버 파일·태그가 바뀌었는지와 되돌릴 태그)를 봅니다. 서버에서 확인합니다: `sudo docker compose -p aitube-prod -f /opt/aitube/compose.prod.yaml --env-file /opt/aitube/.env.prod ps -a`, `logs <서비스>`.
- 「공개 사이트 확인」 실패: caddy·DNS·인증서를 봅니다(5절).
- Tailscale 단계 실패: OAuth 클라이언트·태그·정책(①②)을 봅니다.

⑧ **액션 버전 올리기**: 워크플로의 `uses:`는 커밋 SHA와 버전 주석(`# vX.Y.Z`)으로 고정돼 있습니다. 올릴 때는 `git ls-remote https://github.com/<액션> refs/tags/<버전>`의 SHA로 바꾸고 주석도 고칩니다(Tailscale 액션의 `version` 입력은 설치할 Tailscale 버전).

### 운영 워커 연결

워커(Mac launchd 상시, Windows PC는 원할 때 수동)는 운영 서버의 tailnet 주소 3001(api)·6379(Redis)로 붙습니다. tailnet 정책(7절)에서 그 기기가 `tag:aitube-server:6379,3001`에 닿아야 합니다.

1. **등록(서버)**: 기기마다 다른 워커 ID로 등록합니다. 토큰은 한 번만 출력되고 DB에는 SHA-256 해시만 남습니다. 토큰은 바로 그 기기의 env 파일에만 옮기고 채팅·문서·셸 기록에 남기지 않습니다.

   ```sh
   ssh -t <server> 'sudo docker compose -p aitube-prod -f /opt/aitube/compose.prod.yaml --env-file /opt/aitube/.env.prod exec api node dist/cli.js worker:register <워커ID>'   # 예: mac-prod, pc-win
   ```

2. **Mac env 분리**: 기본 env 파일 `~/.config/aitube-worker/env`는 **운영**, 로컬 개발 스택용은 `~/.config/aitube-worker/env.dev`로 둡니다(둘 다 `chmod 600`). launchd는 기본 파일(운영)을 읽습니다. 운영 env 예:

   ```text
   AITUBE_API_URL=http://<server-tailnet-ip>:3001/
   REDIS_URL=redis://:<redis-password>@<server-tailnet-ip>:6379
   WORKER_TOKEN=<1에서 받은 토큰>
   WORKER_SCRATCH_ROOT=<절대 경로>
   WORKER_WHISPER_MODELS_DIR=<ggml-large-v3.bin이 있는 절대 경로>
   WORKER_SUMMARY_CONTEXT_LENGTH=98304
   WORKER_HEARTBEAT_URL=<Mac 워커 heartbeat 주소>
   ```

   `WORKER_HEARTBEAT_URL`은 선택입니다(8.7, 없으면 끔). `<server-tailnet-ip>`는 서버의 `tailscale ip -4`(또는 MagicDNS 이름), `<redis-password>`는 서버 `.env.prod`의 `AITUBE_REDIS_PASSWORD`입니다. 개발 env는 같은 키에 로컬 값(`http://127.0.0.1:3001/`, `redis://127.0.0.1:6379`, 로컬 DB에서 등록한 토큰)을 둡니다.
3. **Mac 상시 실행(운영)**: launchd 설치·재시작·로그는 [`apps/worker/AGENTS.md`](../apps/worker/AGENTS.md) 「launchd 상시 실행」. env를 바꾸면 launchd 재시작을 합니다.
4. **Mac 개발 실행**: 로컬 스택을 띄운 뒤 `WORKER_ENV_FILE="$HOME/.config/aitube-worker/env.dev" node apps/worker/dist/main.js`(저장소 루트, 수동). 운영 워커(launchd)와 동시에 돌면 같은 Mac의 CPU·GPU를 나눠 씁니다.
5. **Windows PC(수동)**: [`apps/worker/AGENTS.md`](../apps/worker/AGENTS.md) 「Windows PC 수동 실행」의 1·2·5·6·7단계를 따르되, 등록은 위 1(서버)에서 PC용 ID로 하고 env의 주소는 Mac과 같은 **서버** tailnet 주소를 씁니다(그 문서 4단계의 Mac `tailscale serve --tcp` 전달은 로컬 개발 스택용).
6. **Redis 비밀번호의 특수문자**: `REDIS_URL`의 비밀번호에 URL 예약 문자(`@ : / ? # %` 등)가 있으면 퍼센트 인코딩해야 합니다. 권장값(`openssl rand -hex 32`)은 인코딩이 필요 없습니다. 필요하면 셸 기록에 남지 않게 `read -rs p; node -e 'console.log(encodeURIComponent(process.argv[1]))' "$p"; unset p`로 바꿉니다.
7. **확인**: 워커 기기에서 `curl -s -o /dev/null -w '%{http_code}\n' http://<server-tailnet-ip>:3001/health`가 200, 워커 로그에 기동·큐 연결 오류가 없는지 봅니다.
8. **폐기**: 서버에서 `… exec api node dist/cli.js worker:revoke <워커ID>`(이후 그 토큰의 내부 API 요청은 401). launchd 워커는 `KeepAlive`라 401로 끝나도 다시 뜨므로 그 기기에서 launchd 제거(`apps/worker/AGENTS.md` 6단계)도 합니다. 토큰을 바꿀 때는 폐기 뒤 새 ID로 등록합니다.

### DB 직접 접속 (DataGrip)

운영 Postgres는 서버 루프백 `127.0.0.1:5432`에만 열려 있습니다(공개·tailnet 주소에 없음). 사람은 SSH 터널로만 붙고, 사람용 계정은 `aitube_admin` 하나입니다. 이 계정은 앱 스키마의 데이터 읽기·쓰기(DML)만 하고, 앱 스키마의 영구 객체 DDL(테이블·스키마 생성·변경·삭제)과 소유권은 없습니다. 구조는 마이그레이션으로만 바꿉니다. 읽기 전용 계정은 두지 않습니다.

**계정 만들기(서버)**: 아래 ①·②는 모두 다시 실행해도 안전합니다. 비밀번호는 psql의 `\password`로 입력해 셸 기록·문서·psql 기록에 평문이 남지 않게 하고, 비밀번호 관리자에 저장합니다.

```sh
ssh -t <server> 'sudo docker compose -p aitube-prod -f /opt/aitube/compose.prod.yaml --env-file /opt/aitube/.env.prod exec postgres psql -U aitube -d aitube'
```

① 역할(이미 있으면 통과)과 로그인:

```sql
DO $$ BEGIN CREATE ROLE aitube_admin NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER ROLE aitube_admin LOGIN;
\password aitube_admin
```

② 권한 블록(새 서버에서 이전 덤프를 복원한 뒤에도 이 블록을 다시 실행해 권한을 맞춥니다, 8.6):

```sql
GRANT CONNECT ON DATABASE aitube TO aitube_admin;
-- 앱 스키마(마이그레이션이 만드는 catalog·discovery·pipeline. public에는 확장만 있고, drizzle 이력은 주지 않는다)
GRANT USAGE ON SCHEMA catalog, discovery, pipeline TO aitube_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA catalog, discovery, pipeline TO aitube_admin;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA catalog, discovery, pipeline TO aitube_admin;
-- 이후 마이그레이션(aitube가 만드는 스키마·테이블·시퀀스)에도 자동으로 같은 권한
ALTER DEFAULT PRIVILEGES FOR ROLE aitube GRANT USAGE ON SCHEMAS TO aitube_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE aitube GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aitube_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE aitube GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO aitube_admin;
```

앱 스키마의 테이블·스키마 생성, `ALTER`·`DROP`·`TRUNCATE`, `drizzle` 이력 접근은 거부됩니다. `CREATE TEMP TABLE`(세션이 끝나면 사라지는 임시 테이블)은 PostgreSQL 기본 권한(PUBLIC의 TEMP)으로 허용되며 앱 스키마에는 영향이 없습니다.

이 계정의 권한은 백업 덤프에 들어가지만 역할 자체는 들어가지 않습니다. 그래서 복원 점검 스크립트(8.5)와 새 서버 복원(8.6)은 `pg_restore` 전에 `aitube_admin`을 `NOLOGIN`으로 먼저 만들고, 8.6은 복원 뒤 ②를 다시 실행합니다(계정 도입 전 덤프에는 권한이 없음).

**DataGrip 연결**: Data Source → PostgreSQL.

- General: Host `127.0.0.1`, Port `5432`, Database `aitube`, User `aitube_admin`, 비밀번호는 위에서 정한 값.
- SSH/SSL → Use SSH tunnel: Host `<server>`(tailnet 이름), Port 22, User `ubuntu`. Tailscale SSH는 tailnet 정책(7절)으로 인증하므로 서버에 등록할 키가 없습니다. Auth type은 `OpenSSH config and authentication agent`를 고르고, 먼저 터미널에서 `ssh ubuntu@<server>`가 되는지 확인합니다(정책이 재확인 `check`면 브라우저 인증 뒤 다시 연결).
- 운영 연결 권장: 이름·색을 `PROD`·빨강으로, 트랜잭션 모드 **Manual**(직접 commit). 관리자 화면이나 CLI에 있는 기능(분류 이력 수정, `jobs:retry` 등)은 그쪽을 먼저 씁니다. 큰 수정 전에는 서버에서 `sudo systemctl start aitube-pg-backup.service`로 백업을 한 번 돌립니다.

**폐기**: 로그인만 막으려면 `ALTER ROLE aitube_admin NOLOGIN;`. 계정을 지우려면 권한부터 회수합니다.

```sql
REASSIGN OWNED BY aitube_admin TO aitube;
DROP OWNED BY aitube_admin;   -- 이 DB의 권한·기본 권한 회수
DROP ROLE aitube_admin;
```

### 복구 순서

새 서버: 1(AWS, 탄력적 IP를 옮겨 붙임) → 2(bootstrap·`tailscale up`) → 3(파일 3개와 init SQL·alloy 설정) → 8(IAM 역할, 8.3 ①·②, 8.6: postgres만 기동·복원·행 수 확인·② 권한 블록) → 4(`infra/deploy.sh`: 이미지·파일·전체 기동 1회·확인. 자동 배포를 쓰면 대신 「자동 배포」 ③(서버 준비) 뒤 Actions에서 마지막 Deploy 실행을 다시 돌림) → 8.3 ③·④(수동 백업 확인 뒤 timer) → 6(`tailscale serve`) → 7(정책 확인, 보안 그룹 22 삭제) → 「운영 워커 연결」·「DB 직접 접속」(복원했으면 `aitube_admin` 역할·권한은 8.6에서 준비됐으니 `LOGIN`·비밀번호만 정함).

## 확장(vector, pg_trgm)

`postgres/init/001-extensions.sql`이 확장을 만듭니다. 이 스크립트는 **새 볼륨으로 처음 기동할 때만** 실행됩니다. 이미 있는 볼륨에서는 다시 실행되지 않으니, 그 경우에는 `CREATE EXTENSION`을 직접 실행하거나 볼륨을 초기화하세요.

마이그레이션 0022(`search` 스키마)는 `vector(384)` 열과 `gin_trgm_ops` 인덱스를 만들므로 두 확장이 먼저 있어야 합니다. 운영 DB에서 배포 전에 `SELECT extname FROM pg_extension WHERE extname IN ('vector', 'pg_trgm');`이 두 줄인지 확인합니다(없으면 migrate가 실패하고 api·jobs가 뜨지 않습니다).

## 검색 색인 (Postgres `search` 스키마)

공개 검색(S-3)이 읽는 색인입니다. ROLE=jobs의 검색 색인 실행기가 1분마다 "원천(대표 요약 잡의 최신 세대 요약 리비전, 대표 전사 잡의 반복이 아닌 최신 세대 전사 리비전)이나 임베딩 모델이 `search.video_index`와 다른 영상"을 최대 5편 골라 다시 색인합니다. 지난 주기에 고른 영상 뒤에서 이어 고르고 끝에 닿으면 처음부터 돌므로, 계속 실패하는 영상이 있어도 나머지 영상은 진행합니다(실패는 jobs 로그 `검색 색인 실패(<videoId>): …`). 처음 배포하면 같은 경로로 기존 영상을 채웁니다(백필, 영상당 수 초). 요약이 없는 영상은 공개되지 않으므로 색인하지 않고, 공개 범위(승인 채널) 필터는 검색 조회 때 겁니다.

- 청크: 전사 세그먼트를 passage 토큰 320 안에서 최대로 묶고 인접 청크와 1세그먼트 겹칩니다(상한 480, 넘는 세그먼트는 문자 기준으로 나눔, 원본 시각 보존). 영상 제목·요약은 `meta` 청크(시각 없음)입니다. 규칙은 `apps/api/src/modules/search/domain/search-chunk.ts`.
- 교체: 영상의 임베딩을 전부 받은 뒤 한 트랜잭션에서 그 영상 청크와 글자 검색 낱말(`search.chunk_terms`)을 지우고 다시 넣습니다. embedder 장애·응답 오류면 아무것도 쓰지 않고 다음 주기에 다시 고릅니다(jobs 로그 `검색 색인 주기 실패: …`).
- 설정: api(공개 검색)·jobs·검색 CLI(`search:backfill-terms`는 예외, embedder를 부르지 않음)는 `EMBEDDER_URL`이 필수입니다(없으면 기동 실패. 운영 compose는 `http://embedder:3300` 고정, 비밀 아님). 실행 중 embedder 장애는 api가 글자 검색만으로 답하고(응답 `mode: "keyword"`, api 로그 `검색 질의 임베딩 실패, 글자 검색만 사용: …`) jobs는 그 주기를 건너뜁니다.
- 강제 재색인(모델 교체 확인·문제 영상 재처리): 서버에서 `sudo docker compose -p aitube-prod -f /opt/aitube/compose.prod.yaml --env-file /opt/aitube/.env.prod exec jobs node dist/cli.js search:reindex`(전체) 또는 `… search:reindex-video <videoId>`. 모델을 바꾸면 응답 `model`이 달라져 대조 주기가 자동으로 모두 다시 색인하므로 보통은 필요 없습니다.
- 글자 검색 낱말 백필(마이그레이션 0023을 처음 배포한 직후 한 번): `… exec jobs node dist/cli.js search:backfill-terms`. 저장된 청크 글로 `search.chunk_terms`만 다시 쓰고 embedder를 부르지 않습니다(수천 청크에 수 초, 여러 번 실행해도 결과가 같음). 실행 전에는 기존 청크의 글자 후보가 없어 검색이 벡터 후보로만 나옵니다. 확인: `SELECT (SELECT count(*) FROM search.chunks) AS chunks, (SELECT count(*) FROM search.chunk_terms) AS terms;`가 같은 수.
- 확인 SQL: `SELECT count(*), max(indexed_at) FROM search.video_index;`, `SELECT kind, count(*), avg(token_count) FROM search.chunks GROUP BY kind;`
- 조회(`GET /search?q=`, api 내부 전용. 브라우저는 web의 `/search?q=` 화면으로 검색하고 web 서버가 api를 부른다): 공개 피드에 보이는 영상만, 결과 최대 20편·영상당 구간 2개. 요청 속도 제한은 클라이언트 IP(web이 Caddy가 설정한 `X-Forwarded-For`의 첫 값을 `x-aitube-client-ip`로 넣음. Caddy는 외부에서 온 `X-Forwarded-For`를 믿지 않고 접속 주소로 덮는다(`trusted_proxies` 미설정). 없으면 소켓 IP)당 분당 30회(넘으면 429 + `Retry-After`)이고 api 프로세스 메모리에만 있어 재시작하면 비워집니다. 규칙은 `docs/standards/backend-structure.md` §7.3.
- 동시 실행 한도: api는 검색을 한 번에 `QUERY_MAX_CONCURRENCY`(기본 4)개만 돌리고, 넘친 요청은 대기열 `QUERY_QUEUE_LIMIT`(기본 10)에서 `QUERY_QUEUE_TIMEOUT_MS`(기본 1000ms)까지 기다립니다. 대기열이 찼거나 대기 시간을 넘기면 503 + `Retry-After`(대기 상한 `QUERY_QUEUE_TIMEOUT_MS`를 초로 올림, 기본 1)이고, web은 「검색 요청이 몰리고 있습니다. 잠시 후 다시 검색하세요.」 안내를 보입니다. 503은 api 접근 로그에 `GET /search 503`(error)으로 남고 5xx 비율에도 들어가므로, 계속 보이면 서버 용량이 모자란다는 신호입니다. 값은 `.env.prod`에서 바꾸고(비우면 기본값, 범위는 `docs/standards/backend-structure.md` §5 설정 표) api를 다시 만들면 적용됩니다.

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
