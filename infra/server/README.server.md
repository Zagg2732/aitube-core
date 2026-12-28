# aitube 운영 서버 안내판

> **이 파일은 배포 때 덮어씁니다. 서버에서 고치지 마세요.** 원본은 저장소 `infra/server/README.server.md`이고, 자동 배포(GitHub Actions) 또는 Mac의 비상용 `infra/deploy.sh`가 `/opt/aitube/README.md`로 올립니다.
> 자세한 절차는 저장소 `infra/README.md`(「운영 서버 구성」·「배포·되돌리기」·「운영 워커 연결」·「DB 직접 접속」)에 있습니다. 여기에는 실제 값을 적지 않습니다. 현재 값은 아래 확인 명령으로 봅니다.

## 무엇이 어디에

| 위치                                                          | 내용                                                                                        |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `/opt/aitube/` (root 전용 0700)                               | 운영 파일 폴더. `ubuntu` 사용자는 `cd`할 수 없으니 `sudo`로 다룹니다                        |
| `/opt/aitube/compose.prod.yaml`                               | 운영 Compose(프로젝트 `aitube-prod`). 배포 때 덮어씀                                        |
| `/opt/aitube/Caddyfile`                                       | 공개 HTTPS(caddy) 설정. 배포 때 덮어씀                                                      |
| `/opt/aitube/postgres/init/001-extensions.sql`                | 새 Postgres 볼륨 최초 기동 때 확장(vector·pg_trgm) 생성. 배포 때 덮어씀                     |
| `/opt/aitube/alloy/config.alloy`                              | 수집기 alloy 설정(로그·지표 → Grafana Cloud). 배포 때 덮어씀                                |
| `/opt/aitube/.env.prod` (600)                                 | **비밀과 설정.** 배포는 `AITUBE_IMAGE_TAG=` 한 줄만 바꿉니다. 내용을 출력·복사하지 않습니다 |
| `/opt/aitube/backup/`                                         | Postgres 백업·복원 점검 스크립트                                                            |
| `/usr/local/sbin/aitube-deploy`·`aitube-deploy-shell`         | 서버 배포 스크립트·`deploy` 사용자 제한 셸(root 소유). 배포가 바꾸지 않음                   |
| `/etc/sudoers.d/aitube-deploy`, 사용자 `deploy`               | 자동 배포 전용. `deploy`는 서버 배포 스크립트 하나만 root로 실행                            |
| `/etc/systemd/system/aitube-pg-backup.{service,timer}`        | 매일 서울 03:30 기준 Postgres → S3 백업                                                     |
| Docker 볼륨 `aitube-prod_pg-data`·`_redis-data`·`_mongo-data` | DB 데이터. **`down -v` 금지**                                                               |
| Docker 볼륨 `aitube-prod_caddy-data`·`_caddy-config`          | 인증서·ACME 계정. 지우면 재발급(발급 한도 위험)                                             |
| Docker 볼륨 `aitube-prod_alloy-data`                          | alloy가 읽은 로그 위치·지표 WAL. 지워도 되지만 그동안의 미전송분은 잃음                     |
| Tailscale Serve `:8443`                                       | 관리자 화면(`127.0.0.1:<AITUBE_ADMIN_PORT>`)을 tailnet HTTPS로. 공개 아님                   |

비밀은 서버 `.env.prod`와 운영자의 비밀번호 관리자에만 있습니다. 이 파일·저장소·셸 기록에 남기지 않습니다.

## 포트

| 포트                                          | 열린 곳                  | 누가                                    |
| --------------------------------------------- | ------------------------ | --------------------------------------- |
| 80·443(TCP)·443(UDP)                          | 공개                     | caddy(공개 사이트, web만)               |
| 3001(api)·6379(Redis)                         | 서버 tailnet 주소        | 워커(Mac·PC). Redis는 비밀번호 필요     |
| 8443                                          | tailnet(Tailscale Serve) | 관리자 화면                             |
| `AITUBE_ADMIN_PORT`(기본 3100)·5432(Postgres) | 서버 루프백(127.0.0.1)   | Serve 대상, DB는 SSH 터널(DataGrip)로만 |

## 자주 쓰는 명령 (서버)

```sh
dc() { sudo docker compose -p aitube-prod -f /opt/aitube/compose.prod.yaml --env-file /opt/aitube/.env.prod "$@"; }

dc ps -a                                   # 상태(상시 10개 healthy, migrate는 Exited (0). embedder 도입 전 릴리스로 되돌린 동안은 embedder 없이 9개)
dc logs --tail 100 -f api                  # 로그(api·jobs·web·admin·embedder·caddy·postgres·redis·mongo·migrate·alloy)
dc logs --tail 30 alloy                    # 수집기 전송 오류(401·403 등). 배포는 alloy 실패를 경고만 하고 넘어간다
dc up -d --wait --no-deps --force-recreate alloy   # .env.prod의 GRAFANA_CLOUD_* 를 고친 뒤 수집기만 반영
dc restart api                             # 한 서비스 재시작(설정 변경 반영은 restart가 아니라 dc up -d --wait)
dc up -d --wait                            # 전체 기동(healthy까지 대기)
sudo sed -n 's/^AITUBE_IMAGE_TAG=//p' /opt/aitube/.env.prod   # 현재 이미지 태그(이 줄만 본다)
sudo docker image ls 'aitube-*'            # 서버에 남은 태그(저장소별 현재·직전 포함 3개)
free -m; sudo docker stats --no-stream     # 메모리
tailscale ip -4; tailscale serve status    # tailnet 주소·관리자 Serve
sudo ss -ltn | grep -E ':(6379|3001|5432) ' # 워커 포트가 tailnet 주소, 5432가 127.0.0.1인지
```

## 백업

```sh
systemctl list-timers aitube-pg-backup.timer            # 다음·마지막 실행
systemctl status aitube-pg-backup.service               # 마지막 결과(failed면 실패. 누락·실패 경보는 외부 heartbeat, infra/README.md 8.7)
journalctl -u aitube-pg-backup.service -n 30 --no-pager
sudo systemctl start aitube-pg-backup.service           # 지금 1회(큰 DB 수정 전에도)
sudo /opt/aitube/backup/aitube-pg-restore-check.sh      # S3 최신 백업을 임시 컨테이너에 복원해 행 수 확인
```

## 배포·되돌리기

서버에서 빌드하거나 태그를 손으로 바꾸지 않습니다. 평소에는 `master` push가 GitHub Actions 「Deploy」로 자동 배포하고, 되돌리기는 Actions 「Rollback」(입력: 태그)입니다. 실행 기록과 실패 원인은 Actions 화면에 있습니다. 아래 Mac 명령은 비상용입니다(저장소 루트).

```sh
AITUBE_DEPLOY_HOST=<server> AITUBE_DEPLOY_DOMAIN=<domain> infra/deploy.sh                    # 커밋된 HEAD 배포
AITUBE_DEPLOY_HOST=<server> AITUBE_DEPLOY_DOMAIN=<domain> infra/deploy.sh rollback <태그>     # 서버에 남은 태그로
```

## 워커

워커는 이 서버의 tailnet 주소 3001·6379로 붙습니다. 등록·폐기(토큰은 등록 때 한 번만 출력, DB에는 해시만):

```sh
dc exec api node dist/cli.js worker:register <워커ID>
dc exec api node dist/cli.js worker:revoke <워커ID>
```

## DB 직접 접속

사람용 계정 `aitube_admin`(앱 스키마 DML만. 영구 객체 DDL 없음, 세션 임시 테이블은 가능)으로 DataGrip SSH 터널(`ubuntu@<server>` → `127.0.0.1:5432`)을 씁니다. 관리자 화면·CLI(`jobs:retry` 등)에 있는 기능은 그쪽을 먼저 쓰고, 큰 수정 전에는 위 수동 백업을 한 번 돌립니다. 계정 만들기·폐기는 저장소 `infra/README.md` 「DB 직접 접속」.
