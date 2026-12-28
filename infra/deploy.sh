#!/usr/bin/env bash
# 운영 배포(Mac, 저장소 루트). 커밋된 HEAD를 arm64 이미지 4개(api·web·admin·embedder)로 빌드해 서버에 싣고, 서버 파일을 갱신한 뒤
# .env.prod의 AITUBE_IMAGE_TAG 한 줄만 바꿔 up -d --wait 하고 공개 사이트를 확인한다(infra/README.md 「배포·되돌리기」).
#   AITUBE_DEPLOY_HOST=<server> AITUBE_DEPLOY_DOMAIN=<domain> infra/deploy.sh
#   AITUBE_DEPLOY_HOST=<server> AITUBE_DEPLOY_DOMAIN=<domain> infra/deploy.sh rollback <태그>   # 빌드·전송 없이 서버에 남은 태그로
# 자동 롤백은 하지 않는다. migrate가 이미 DB를 바꿨을 수 있어 이전 이미지가 새 스키마와 맞는지 사람이 판단한다.
set -Eeuo pipefail

usage() {
  cat >&2 <<'EOF'
사용법(저장소 루트):
  AITUBE_DEPLOY_HOST=<server> AITUBE_DEPLOY_DOMAIN=<domain> infra/deploy.sh
  AITUBE_DEPLOY_HOST=<server> AITUBE_DEPLOY_DOMAIN=<domain> infra/deploy.sh rollback <태그>
  AITUBE_DEPLOY_HOST: ssh 대상(예: ubuntu@<server>), AITUBE_DEPLOY_DOMAIN: 공개 도메인
EOF
  exit 2
}

host="${AITUBE_DEPLOY_HOST:-}"
domain="${AITUBE_DEPLOY_DOMAIN:-}"
[ -n "$host" ] && [ -n "$domain" ] || usage
case "${1:-}" in
  "") mode=deploy ;;
  rollback) [ $# -eq 2 ] || usage; mode=rollback ;;
  *) usage ;;
esac

step() { echo "==> $*"; }

cd "$(dirname "$0")/.."

if [ "$mode" = deploy ]; then
  # 조회 실패(종료 128 등)는 set -e로 멈추고, 성공한 출력이 비었는지만 따로 본다
  changes=$(git status --porcelain --untracked-files=all)
  if [ -n "$changes" ]; then
    echo "커밋하지 않은 변경(추적·미추적)이 있어 배포하지 않습니다. git status를 확인하세요." >&2
    exit 1
  fi
  tag=$(git rev-parse --short=12 HEAD)
else
  tag="$2"
  # 태그는 서버 명령(sed·docker)에 그대로 들어가므로 형식을 먼저 막는다
  if ! [[ "$tag" =~ ^[0-9a-f]{12}$ ]]; then
    echo "태그는 커밋 해시 12자(소문자 16진수)입니다: $tag" >&2
    exit 2
  fi
fi

step "서버 현재 태그 확인($host)"
# .env.prod에서 이 한 줄의 값만 읽는다(파일 내용은 가져오지 않는다). 줄이 없으면 바꿀 곳이 없으므로 시작 전에 멈춘다
prev=$(ssh "$host" "sudo sed -n 's/^AITUBE_IMAGE_TAG=//p' /opt/aitube/.env.prod")
if [ -z "$prev" ]; then
  echo "서버 /opt/aitube/.env.prod에 AITUBE_IMAGE_TAG= 줄(값 포함)이 없습니다." >&2
  exit 1
fi
echo "현재 $prev → 배포 $tag ($mode)"

switched=0
on_exit() {
  local code=$?
  if [ "$code" -ne 0 ] && [ "$switched" -eq 1 ]; then
    cat >&2 <<EOF

배포 실패(종료 $code). 서버 단계 출력에 "AITUBE_IMAGE_TAG=$tag" 줄이 있으면 태그는 이미 바뀐 상태입니다. 자동 롤백은 하지 않습니다.
- 원인: ssh $host 'sudo docker compose -p aitube-prod -f /opt/aitube/compose.prod.yaml --env-file /opt/aitube/.env.prod ps -a'
        (logs <서비스>로 로그 확인)
- 되돌리기(migrate가 DB를 바꿨으면 이전 이미지가 새 스키마와 맞는지 먼저 확인):
  AITUBE_DEPLOY_HOST=$host AITUBE_DEPLOY_DOMAIN=$domain infra/deploy.sh rollback $prev
  rollback은 이미지 태그만 되돌린다. 서버 파일(compose·Caddyfile·init SQL·alloy 설정)은 되돌리지 않으니, 파일 변경이 원인이면 고친 커밋을 다시 배포한다.
  $prev 가 embedder 도입 전 릴리스면 rollback은 embedder를 끄고(띄우지 않고) 나머지 서비스만 확인한다.
- 같은 배포를 다시 실행해도 된다(파일을 다시 올리고 caddy reload까지 다시 한다).
EOF
  fi
}
trap on_exit EXIT

if [ "$mode" = deploy ]; then
  for app in api web admin embedder; do
    step "빌드 aitube-$app:$tag (linux/arm64)"
    docker build --platform linux/arm64 -f "apps/$app/Dockerfile" -t "aitube-$app:$tag" .
  done

  step "이미지 전송(docker save | gzip | ssh docker load)"
  # 원격 쪽 파이프에도 pipefail을 걸어 압축 해제 실패가 ssh 종료 코드로 돌아오게 한다
  docker save "aitube-api:$tag" "aitube-web:$tag" "aitube-admin:$tag" "aitube-embedder:$tag" | gzip |
    ssh "$host" "bash -o pipefail -c 'gunzip | sudo docker load'"

  step "서버 파일 전송(compose·Caddyfile·init SQL·alloy 설정·안내판)"
  # 준비 폴더에 먼저 다 받은 뒤 서버 단계에서 제자리에 쓴다(전송이 끊겨도 쓰던 파일이 반쯤 바뀌지 않게)
  ssh "$host" 'sudo install -d -m 0700 -o root -g root /opt/aitube/.deploy'
  for pair in compose.prod.yaml:infra/compose.prod.yaml Caddyfile:infra/Caddyfile \
    001-extensions.sql:infra/postgres/init/001-extensions.sql config.alloy:infra/alloy/config.alloy \
    README.md:infra/server/README.server.md; do
    ssh "$host" "sudo tee /opt/aitube/.deploy/${pair%%:*} >/dev/null" <"${pair#*:}"
  done
fi

step "서버: 태그 교체 → up -d --wait → caddy reload → 상태 확인"
switched=1
# 서버 셸이 스크립트 전체를 $(cat)으로 먼저 읽는다(bash -s면 안쪽 명령이 stdin을 읽을 때 남은 스크립트를 먹을 수 있다)
ssh "$host" "sudo bash -c \"\$(cat)\" deploy-remote $mode $tag" <<'REMOTE'
set -Eeuo pipefail
mode=$1
tag=$2
cd /opt/aitube
dc() { docker compose -p aitube-prod -f compose.prod.yaml --env-file .env.prod "$@"; }

current=$(sed -n 's/^AITUBE_IMAGE_TAG=//p' .env.prod)
embedder_off=0 # embedder 도입 전 릴리스로 되돌리면 1: 띄우지도, 상태 확인에 넣지도 않는다
for app in api web admin embedder; do
  docker image inspect "aitube-$app:$tag" >/dev/null 2>&1 && continue
  # embedder 도입 전 커밋으로 되돌릴 때: 그 태그에는 embedder 이미지가 없다. 서버 compose는 되돌리지 않아 embedder가
  # 남아 있으므로, 현재 embedder 이미지를 대상 태그 이름으로도 붙이고 embedder는 끈다(서버 배포 스크립트와 같은 규칙)
  if [ "$app" = embedder ] && [ "$mode" = rollback ] &&
    docker image inspect "aitube-embedder:$current" >/dev/null 2>&1; then
    echo "경고: aitube-embedder:$tag 이 없어(embedder 도입 전 릴리스) 현재 aitube-embedder:$current 를 그 태그로도 붙이고, 도입 전 릴리스라 embedder를 끕니다." >&2
    docker tag "aitube-embedder:$current" "aitube-embedder:$tag"
    embedder_off=1
    continue
  fi
  echo "서버에 aitube-$app:$tag 이미지가 없습니다(남은 태그: docker image ls aitube-$app)." >&2
  exit 1
done

if [ "$mode" = deploy ]; then
  # 내용만 덮어써 inode를 유지한다. Caddyfile은 파일 하나를 바인드 마운트하므로 실행 중인 caddy도 새 내용을 본다
  cat .deploy/compose.prod.yaml >compose.prod.yaml
  cat .deploy/Caddyfile >Caddyfile
  cat .deploy/001-extensions.sql >postgres/init/001-extensions.sql
  mkdir -p alloy
  cat .deploy/config.alloy >alloy/config.alloy
  cat .deploy/README.md >README.md
fi

sed -i "s/^AITUBE_IMAGE_TAG=.*/AITUBE_IMAGE_TAG=$tag/" .env.prod
echo "AITUBE_IMAGE_TAG=$tag"

services=$(dc config --services)
[ -n "$services" ] || { echo "compose 서비스 목록이 비었습니다(상태를 확인하지 못함)." >&2; exit 1; }
# 수집기(alloy)는 배포 성패에 넣지 않는다. 나머지만 healthy까지 기다리고 alloy는 아래에서 따로 띄운다(서버 배포 스크립트와 같은 규칙)
core=()
for svc in $services; do [ "$svc" = alloy ] || core+=("$svc"); done
up_flags=(-d --wait)
[ "$embedder_off" -eq 0 ] || up_flags+=(--scale embedder=0)
dc up "${up_flags[@]}" "${core[@]}"
# Caddyfile 적용은 비교로 건너뛰지 않고 매번 reload한다(무중단, 실패 뒤 재실행에도 같은 결과, 설정 오류면 비0).
# 사람이 편집기로 파일을 새로 써 inode가 바뀌었으면 컨테이너가 옛 파일을 보므로 그때만 다시 만든다
if ! dc exec -T caddy cat /etc/caddy/Caddyfile | cmp -s - Caddyfile; then
  echo "caddy가 옛 Caddyfile을 보고 있어 재생성"
  dc up -d --wait --no-deps --force-recreate caddy
fi
dc exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
# 설정 파일은 컨테이너가 다시 읽지 않으므로 매번 다시 만든다. 이미지 받기 실패·설정 오류여도 경고만 남긴다(로그·지표 전송만 멈춤)
if ! dc up -d --wait --wait-timeout 90 --no-deps --force-recreate alloy; then
  echo "경고: 수집기 alloy가 healthy가 되지 않았습니다. 배포는 계속합니다(확인: logs alloy)." >&2
fi

dc ps -a --format 'table {{.Service}}\t{{.Image}}\t{{.Status}}'
unhealthy=0
for svc in $services; do
  [ "$svc" = migrate ] && continue
  [ "$svc" = alloy ] && continue
  [ "$svc" = embedder ] && [ "$embedder_off" -eq 1 ] && continue
  id=$(dc ps -q "$svc")
  state=$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id")
  if [ "$state" != "running healthy" ]; then
    echo "비정상: $svc ($state)" >&2
    unhealthy=1
  fi
done
[ "$unhealthy" -eq 0 ]
REMOTE

step "공개 사이트 확인(https://$domain)"
# 연결 실패는 curl이 000을 출력하므로 종료 코드 대신 상태 코드로만 판정한다
root=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://$domain/" || true)
admin=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://$domain/admin" || true)
echo "/ → $root, /admin → $admin"
if [ "$root" != 200 ] || [ "$admin" != 404 ]; then
  echo "공개 확인 실패: / 는 200, /admin 은 404여야 합니다." >&2
  exit 1
fi

step "이미지 정리(저장소별 현재 ${tag}·직전 ${prev} 포함 3개 보존)"
ssh "$host" "sudo bash -c \"\$(cat)\" deploy-prune $tag $prev" <<'REMOTE'
set -Eeuo pipefail
tag=$1
prev=$2
for app in api web admin embedder; do
  keep=" $tag "
  [ "$prev" = "$tag" ] || keep="$keep$prev "
  # 나머지는 최근 생성 순(docker image ls 기본 순서)으로 채운다
  for t in $(docker image ls "aitube-$app" --format '{{.Tag}}'); do
    [ "$(wc -w <<<"$keep")" -ge 3 ] && break
    [[ "$keep" == *" $t "* ]] || keep="$keep$t "
  done
  for t in $(docker image ls "aitube-$app" --format '{{.Tag}}'); do
    [[ "$keep" == *" $t "* ]] && continue
    # 배포는 이미 끝났다. 사람이 그 이미지로 띄운 컨테이너가 있으면 지우지 못하므로 경고만 남긴다
    docker image rm "aitube-$app:$t" >/dev/null || echo "경고: aitube-$app:$t 삭제 실패" >&2
  done
done
REMOTE

step "완료: $tag (이전 $prev, 되돌리기: infra/deploy.sh rollback $prev)"
