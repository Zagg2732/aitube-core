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

빌드 컨텍스트는 저장소 루트이고, 베이스는 `.nvmrc`와 같은 `node:26.14.0-slim`입니다. 세 이미지 모두 `node` 사용자로 돌고, 설정은 컨테이너 환경변수로만 받습니다(`.env*`는 `.dockerignore`로 빌드 컨텍스트에서 뺍니다). 운영 서버(EC2 t4g)는 linux/arm64라 다른 아키텍처에서 빌드할 때는 `--platform linux/arm64`를 붙입니다.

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

EC2 한 대(현재 t4g.small 2GB, 필요하면 t4g.medium 4GB로 상향. 서비스 메모리 한도는 아래 2GB 예산)에서 Compose 프로젝트 `aitube-prod`로 postgres·redis·mongo·migrate·api·jobs·web·admin·caddy를 띄웁니다. 로컬 개발용 `compose.yaml`과는 따로 씁니다. 이미지는 빌드하지 않고 `aitube-api:${AITUBE_IMAGE_TAG}`·`aitube-web:${AITUBE_IMAGE_TAG}`·`aitube-admin:${AITUBE_IMAGE_TAG}`를 씁니다(서버로 옮기는 방식은 아래 「운영 서버 구성」).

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

기동 순서(`depends_on`)는 다음과 같습니다. `migrate`(api 이미지의 `node dist/cli.js db:migrate`)는 Postgres만 쓰므로 postgres가 healthy가 되면 한 번 실행됩니다(Redis·Mongo 장애가 마이그레이션을 막지 않게). api는 migrate 성공(`service_completed_successfully`)과 postgres·mongo healthy를, jobs는 migrate 성공과 postgres·redis·mongo healthy를 기다립니다. web·admin은 api가 healthy가 되면 뜨고, caddy는 web이 healthy가 되면 뜹니다. 마이그레이션이 실패하면 api·jobs는 뜨지 않습니다. 새 이미지를 배포할 때도 `up -d --wait`를 다시 실행하면 migrate가 먼저 돕니다. 이미 적용된 마이그레이션은 건너뜁니다.

> `docker compose … config`는 치환된 비밀번호를 그대로 출력합니다. 문법만 확인할 때는 `config -q`를 씁니다.

### 포트 정책

| 서비스 | 호스트 게시                                  | 용도                                                    |
| ------ | -------------------------------------------- | ------------------------------------------------------- |
| redis  | `${AITUBE_TAILNET_BIND:-127.0.0.1}:6379`     | Mac 워커 BullMQ                                         |
| api    | `${AITUBE_TAILNET_BIND:-127.0.0.1}:3001`     | Mac 워커 `/internal/*`                                  |
| admin  | `127.0.0.1:${AITUBE_ADMIN_PORT:-3100}`(고정) | 관리자 화면. 공개 아님, Tailscale Serve가 프록시할 대상 |
| caddy  | `80`·`443`·`443/udp`(모든 주소, **공개**)    | 공개 HTTPS. web만 프록시(이 파일에서 유일한 공개 게시)  |
| 그 밖  | 없음                                         | 내부 네트워크(`internal`)에서 서비스 이름으로 접속      |

- Mac 워커용 두 포트는 기본이 호스트 `127.0.0.1`이고, `AITUBE_TAILNET_BIND`에 서버 tailnet IP를 넣으면 그 주소에 게시합니다.
- admin은 주소를 `127.0.0.1`로 고정합니다(`AITUBE_TAILNET_BIND`를 따르지 않음). 관리자 접근은 D5에서 서버의 `tailscale serve`로 이 루프백을 tailnet HTTPS로 엽니다. web은 호스트에 게시하지 않습니다(공개는 Caddy).
- api 3001을 tailnet에 열면 `/internal/*`뿐 아니라 공개·관리자 경로도 tailnet에서 보입니다. 관리자 경로는 관리자 세션, 워커 경로는 워커 토큰을 api가 직접 검사해서 지킵니다(api는 Caddy를 거치지 않으므로 앞단의 경로 제한이 없음).
- `AITUBE_TAILNET_BIND`에 `0.0.0.0`을 넣으면 안 됩니다. Docker가 게시한 포트는 호스트 방화벽(ufw)을 거치지 않습니다.
- 공개 80·443은 caddy가 열고 web만 내부 네트워크로 프록시합니다(api는 공개·프록시하지 않음). EC2 보안 그룹은 80·443(TCP, 443은 HTTP/3용 UDP 포함)만 공개합니다. 6379·3001과 설정한 관리자 호스트 포트(`AITUBE_ADMIN_PORT`, 기본 3100)는 열지 않습니다.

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
| caddy    | 96m               | Go 런타임 기본값(유휴 실측 약 24MiB의 4배)                         |
| 합계     | 1920m             | 2048MiB 중 약 128MiB만 OS·Docker·tailscaled 몫으로 남음            |

`migrate`(256m, 힙 160)는 api·jobs가 뜨기 전에 끝나므로 합계에 넣지 않습니다. 한도 합계는 최악값이고 유휴 실측(빈 DB, Docker Desktop arm64)은 8개 합 약 410MiB(admin 약 41MiB, caddy 약 24MiB)로 훨씬 작습니다. 그러나 한도를 모두 채우면 OS 몫이 128MiB뿐이라, 동시에 최악값에 가까워지면 메모리가 부족합니다. **인스턴스 상향 기준**: 운영에서 `free -m`의 available이 200MiB 아래로 자주 내려가거나 스왑 사용·OOM kill(`docker inspect`의 `OOMKilled`)이 보이면 한도를 줄이지 말고 t4g.medium(4GB)으로 올립니다. 순간 사용량에 대비해 서버에 스왑(예: 1~2GB 스왑 파일)을 두는 것을 권합니다(D5).

### 공개 HTTPS (Caddy)

`caddy`(`caddy:2.11.9-alpine`)가 `infra/Caddyfile`(읽기 전용 마운트)로 `AITUBE_DOMAIN`의 HTTPS를 열고 web(`web:3000`)만 프록시합니다. 인증서는 Caddy 자동 HTTPS가 ACME(Let's Encrypt, 실패 시 ZeroSSL)로 발급·갱신하고, 80은 ACME HTTP 검증과 https 리다이렉트에 씁니다.

- **DNS**: 기동 전에 `AITUBE_DOMAIN`의 A 레코드가 서버 공인 IP(탄력적 IP)를 가리켜야 합니다. 가리키지 않으면 발급이 실패하고 재시도가 발급 한도를 소모합니다.
- **보안 그룹**: 80·443(TCP)과 443(UDP)만 공개합니다.
- **`caddy-data` 볼륨을 지우지 않습니다**: 인증서와 ACME 계정이 들어 있습니다. 지우면 재발급하게 되고, 반복하면 Let's Encrypt 발급 한도(같은 도메인 주당 발급 수)에 걸려 HTTPS를 한동안 못 엽니다. 운영 스택에 `down -v`를 쓰지 않는 이유이기도 합니다.
- **공개 접근 규칙(fail-closed)**: GET·HEAD 외 메서드는 경로와 무관하게 `405`입니다. 원본 request-target(`{http.request.orig_uri}`)이 `/`, `/videos/<영상 ID 11자>`(끝 슬래시 허용), `/favicon.ico`, `/_next/static/…`이거나 여기에 쿼리만 붙은 경우(쿼리는 없어도 됨)에만 web으로 보내고, 나머지는 `404`입니다. 디코딩·정리 전 문자열을 검사하므로 대소문자·`%` 인코딩·`//`·`\`·`..`로 우회할 수 없습니다. 관리자 화면은 tailnet 전용(별도 admin 컨테이너)이라 공개 사이트에는 관리자 경로가 없습니다. **공개 페이지나 정적 경로(`robots.txt`·`public/` 파일·`next/image`)나 POST를 추가하면 `Caddyfile`의 이 규칙을 함께 고칩니다**(고치지 않으면 새 경로가 404).
- 응답 헤더: HSTS(`max-age=31536000`, preload 없음), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Server`·`X-Powered-By` 제거. CSP는 아직 없습니다.
- **적용 범위**: 위 접근 규칙과 응답 헤더는 `AITUBE_DOMAIN`으로 들어온 HTTPS 요청에만 적용됩니다. 그 밖의 요청은 사이트 블록에 들어오지 않고 web에도 가지 않습니다. 다른 이름의 SNI는 인증서가 없어 TLS 단계에서 거절됩니다. SNI는 맞는데 `Host`가 다른 요청은 전역 `strict_sni_host`가 `421 Misdirected Request`로 거절합니다. 80의 자동 리다이렉트(`308` → `https://…`)와 이 421은 Caddy 서버 수준 응답이라 보안 헤더가 없고 `Server: Caddy`가 붙습니다.
- 접근 로그는 Caddy 기본 JSON 형식으로 stdout에 남습니다(`docker compose … logs caddy`, 회전은 다른 서비스와 같은 json-file 10m×3).
- `Caddyfile`을 고친 뒤에는 `docker compose --env-file infra/.env.prod -f infra/compose.prod.yaml up -d --force-recreate caddy`로 컨테이너를 다시 만듭니다(파일 하나를 바인드 마운트하므로 편집기가 파일을 새로 쓰면 실행 중인 컨테이너에는 옛 파일이 보일 수 있음). 인증서는 `caddy-data`에 있어 다시 발급하지 않습니다.

## 운영 서버 구성

운영자가 서버를 처음 만들거나 다시 만들 때 보는 순서입니다. `<…>`는 자리표시이고, 실제 값은 이 저장소에 쓰지 않습니다. `<server>`는 SSH 대상입니다. 처음에는 `ubuntu@<elastic-ip>`이고, Tailscale SSH를 확인한 뒤에는 tailnet 기기 이름입니다.

### 1. AWS

- 리전 서울(`ap-northeast-2`), 인스턴스 `t4g.small`(arm64, 2GB, 메모리가 부족하면 `t4g.medium` 4GB로 상향 — 아래 5단계), AMI Ubuntu Server 24.04 LTS arm64, 루트 디스크 gp3 30GiB(이미지 3개 × 보관 태그 몇 개 + DB·Mongo 원본 로그 30일 보관분).
- 보안 그룹 인바운드: 80/TCP·443/TCP·443/UDP는 `0.0.0.0/0`(IPv6를 쓰면 `::/0`도 추가), 22/TCP는 **내 IP만** 엽니다. 22 규칙은 7단계에서 Tailscale SSH를 확인한 뒤에 지웁니다. 6379·3001·3100·8443은 열지 않습니다(tailnet으로만 접근). 선택: Tailscale 직접 연결용 UDP 41641을 열면 릴레이(DERP)를 덜 거칩니다.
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

`/opt/aitube`에 `compose.prod.yaml`·`Caddyfile`·`.env.prod`(chmod 600)를 두고, Compose가 마운트하는 `postgres/init/001-extensions.sql`(새 볼륨 최초 기동 때 확장 생성)도 함께 둡니다. 서버에는 소스를 두지 않습니다.

```sh
# Mac, 저장소 루트. 파일을 고쳐 다시 보낼 때도 같은 명령
ssh <server> 'sudo tee /opt/aitube/compose.prod.yaml >/dev/null' < infra/compose.prod.yaml
ssh <server> 'sudo tee /opt/aitube/Caddyfile >/dev/null' < infra/Caddyfile
ssh <server> 'sudo tee /opt/aitube/postgres/init/001-extensions.sql >/dev/null' < infra/postgres/init/001-extensions.sql
# .env.prod는 서버에서 직접 만든다(infra/.env.prod.example 참고). 비밀값을 Mac 파일로 두지 않는다
ssh -t <server> 'sudo touch /opt/aitube/.env.prod && sudo chmod 600 /opt/aitube/.env.prod && sudo nano /opt/aitube/.env.prod'
```

### 4. 이미지 전송

서버에서 빌드하지 않습니다. Mac에서 커밋된 상태(`git status`가 깨끗)로 빌드하고 태그는 커밋 해시를 씁니다. 1명령 배포 스크립트는 D7에서 만듭니다.

```sh
TAG=$(git rev-parse --short=12 HEAD)
for app in api web admin; do docker build --platform linux/arm64 -f apps/$app/Dockerfile -t aitube-$app:$TAG .; done
docker save aitube-api:$TAG aitube-web:$TAG aitube-admin:$TAG | gzip | ssh <server> 'gunzip | sudo docker load'
```

그다음 서버 `.env.prod`의 `AITUBE_IMAGE_TAG`를 그 `$TAG`로 바꿉니다.

### 5. 기동·확인

```sh
ssh <server>
sudo -i                 # /opt/aitube는 root 전용
cd /opt/aitube
docker compose --env-file .env.prod -f compose.prod.yaml up -d --wait
docker compose --env-file .env.prod -f compose.prod.yaml ps -a
```

- 공개 사이트(Mac): `curl -sI https://<domain>/`가 200, `curl -s -o /dev/null -w '%{http_code}\n' https://<domain>/admin`이 404, `curl -vsI https://<domain>/ 2>&1 | grep -iE 'issuer|expire'`로 Let's Encrypt(또는 ZeroSSL) 인증서 확인.
- 메모리(서버): `free -m`, `docker stats --no-stream`. 서버는 2GB(t4g.small)이고 컨테이너 한도 합계는 「[메모리 예산](#메모리-예산-2gb)」의 1920m입니다. 부족은 두 가지로 나눠 봅니다.
  - **컨테이너 한도 부족**: `docker inspect -f '{{.State.OOMKilled}}' <컨테이너>`가 `true`이거나 `docker stats`에서 한 서비스가 늘 한도 가까이면, `free -m`의 available에 여유가 있는 동안만 그 서비스의 `mem_limit`(과 Node 힙)을 조금 올립니다.
  - **호스트 메모리 부족**: `free -m`의 available이 200MiB 아래로 자주 내려가거나 스왑 사용이 계속 늘면 한도를 더 올리지 말고 인스턴스를 `t4g.medium`(4GB)으로 상향합니다.
- 재부팅 확인: `sudo reboot` 뒤 `ps -a`에서 상시 8개(postgres·redis·mongo·api·jobs·web·admin·caddy)가 `healthy`이고 `migrate`는 `Exited (0)`이면 정상입니다(1회 실행 뒤 끝나는 서비스). 6379·3001이 tailnet IP에 열렸는지 위 `ss` 명령으로 보고, 실제 연결은 승인된 tailnet 기기(Mac 워커)에서 확인합니다(워커 연결은 D7).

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

Postgres만 매일 S3에 올립니다. Mongo(YouTube 원본 응답 로그, 30일 TTL)와 Redis(큐, outbox에서 다시 발행)는 백업하지 않습니다. 상시 컨테이너를 늘리지 않고 서버의 systemd timer가 매일 서울 03:30을 기준으로 `aitube-pg-backup.sh`를 한 번 실행합니다. 실제 시작은 무작위 지연(`RandomizedDelaySec=10m`)만큼 늦어집니다. 서버가 꺼져 있거나 timer가 꺼져 있어 놓친 실행은 다시 켜진 뒤 한 번만 따라잡고(`Persistent=true`), 이때도 무작위 지연이 붙습니다. 실패 알림은 아직 없으니 아래 「최근 백업 확인」으로 봅니다.

- 백업: `pg_dump -Fc`(운영 postgres 컨테이너 안) → 임시 파일 → `s3://<backup-bucket>/<prefix>/YYYY/MM/aitube-<UTC 시각>.dump` → 임시 파일 삭제. 업로드가 실패하면 서비스가 `failed`로 끝납니다.
- AWS CLI는 서버에 설치하지 않고 고정 버전 `amazon/aws-cli` 컨테이너를 `--network host`로 실행합니다(IMDSv2 홉 제한 기본값 1에서도 역할 자격 증명을 받음). 버전을 올릴 때는 두 스크립트의 `aws_image`를 함께 바꿉니다.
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

② 서버 `/opt/aitube/.env.prod`에 `AITUBE_BACKUP_S3_URI=s3://<backup-bucket>/<prefix>`를 넣습니다(끝 슬래시 없음). 서비스가 이 파일을 systemd `EnvironmentFile`로 읽으므로 값에 따옴표·공백을 넣지 않습니다.

```sh
# ③ 서버. 실패하면 0이 아닌 종료와 함께 멈추니, journal로 원인을 고친 뒤 다시 한다(8.4)
sudo systemctl start aitube-pg-backup.service && sudo systemctl enable --now aitube-pg-backup.timer   # ④는 ③이 성공할 때만
```

새 서버 복구 때는 ①·②만 먼저 하고, ③·④는 8.6의 복원과 전체 기동이 끝난 뒤에 합니다.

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

1~4단계(새 서버에는 8.2의 IAM 역할도 붙이고 8.3의 ①·②까지) 뒤, 5단계 전체 기동 **전에** postgres만 띄워 복원합니다. 복원이 실패한 채 전체를 띄우면 migrate가 빈 DB에 스키마를 새로 만들어, 앱은 정상처럼 뜨지만 데이터는 없는 상태가 됩니다. 그래서 아래 명령은 `&&`로 이어 한 단계라도 실패하면 거기서 멈춥니다.

```sh
sudo -i
cd /opt/aitube
dc() { docker compose --env-file .env.prod -f compose.prod.yaml "$@"; }
dc up -d --wait postgres &&                                                       # 새 볼륨: init SQL이 확장만 만든다
docker run --rm --network host -v /opt/aitube/backup:/restore amazon/aws-cli:2.44.6 \
  s3 cp s3://<backup-bucket>/<prefix>/YYYY/MM/aitube-….dump /restore/restore.dump &&   # 최신 키는 8.4의 ls로 찾는다
dc exec -T postgres pg_restore -U aitube -d aitube --exit-on-error --single-transaction < /opt/aitube/backup/restore.dump &&
dc exec -T postgres psql -X -U aitube -d aitube -c "
  SELECT (SELECT count(*) FROM drizzle.__drizzle_migrations) AS migrations,
         (SELECT count(*) FROM discovery.channel_candidates) AS channels,
         (SELECT count(*) FROM pipeline.jobs) AS jobs,
         (SELECT count(*) FROM catalog.featured_videos) AS featured" &&
echo '복원 성공: 위 행 수를 확인한 뒤에만 전체 기동'
```

위 명령이 끝까지 성공하고 행 수가 백업 시점 운영 값(또는 8.5 복원 점검 출력)과 맞을 때만 전체를 띄웁니다. 실패했으면 전체 `up`을 하지 않습니다. `pg_restore`는 한 트랜잭션이라 실패하면 DB가 복원 전(빈) 상태로 돌아가므로, 원인을 고친 뒤 같은 명령을 다시 실행합니다.

```sh
dc up -d --wait                 # migrate는 이미 적용된 마이그레이션을 건너뛴다
rm /opt/aitube/backup/restore.dump
```

그다음 8.3의 ③(수동 백업 1회)·④(timer 켜기)를 합니다.

### 복구 순서

새 서버: 1(AWS, 탄력적 IP를 옮겨 붙임) → 2(bootstrap·`tailscale up`) → 3(파일 3개와 init SQL) → 4(이미지) → 8(IAM 역할, 8.3 ①·②, 8.6 Postgres 복원) → 5(기동) → 8.3 ③·④(수동 백업 확인 뒤 timer) → 6(`tailscale serve`) → 7(정책 확인, 보안 그룹 22 삭제).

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
