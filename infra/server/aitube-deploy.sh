#!/usr/bin/env bash
# 서버 배포 스크립트(자동 배포·롤백 워크플로가 부른다). 서버 /usr/local/sbin/aitube-deploy(root 소유 0755)에 설치하고,
# deploy 사용자는 sudoers로 이 스크립트 하나만 root로 실행할 수 있다(infra/server/setup-deploy-user.sh).
#   aitube-deploy deploy <태그>     GHCR에서 이미지 4개(api·web·admin·embedder)와 서버 파일 묶음을 받아 파일 갱신 → 태그 교체 → 기동·확인 → 정리
#   (수집기 alloy는 Docker Hub 고정 이미지이고 배포 성패에 넣지 않는다: 실패해도 경고만)
#   aitube-deploy rollback <태그>   서버에 남은 이미지(없으면 GHCR)로 태그만 되돌린다. 서버 파일은 되돌리지 않는다
# 서버 단계(태그 교체·up -d --wait·caddy reload·healthy 확인·3태그 정리)는 Mac 비상용 infra/deploy.sh와 같다.
# 서버 파일은 호출자가 보내지 않고 같은 커밋으로 CI가 만든 GHCR 묶음 이미지(aitube-deploy-files:<태그>)에서 꺼낸다.
# 그래서 이 스크립트를 부를 수 있는 쪽도 GHCR에 이미 올라간 커밋 중 하나를 고를 수만 있다. 자동 롤백은 하지 않는다.
set -Eeuo pipefail

readonly AITUBE_DIR=/opt/aitube
readonly APPS=(api web admin embedder)

usage() {
  echo "사용법: aitube-deploy deploy|rollback <태그(커밋 해시 12자)>" >&2
  exit 2
}

step() { echo "==> $*"; }

fail() {
  echo "$*" >&2
  exit 1
}

[ $# -eq 2 ] || usage
mode=$1
tag=$2
case "$mode" in deploy | rollback) ;; *) usage ;; esac
# 태그는 sed·docker 인자에 그대로 들어가므로 형식을 먼저 막는다
[[ "$tag" =~ ^[0-9a-f]{12}$ ]] || fail "태그는 커밋 해시 12자(소문자 16진수)입니다: $tag"
[ "$(id -u)" -eq 0 ] || fail "root로 실행해야 합니다(sudo)."

cd "$AITUBE_DIR"
dc() { docker compose -p aitube-prod -f compose.prod.yaml --env-file .env.prod "$@"; }

# .env.prod에서 이 두 줄의 값만 읽는다(파일 내용은 출력하지 않는다)
prev=$(sed -n 's/^AITUBE_IMAGE_TAG=//p' .env.prod)
registry=$(sed -n 's/^AITUBE_IMAGE_REGISTRY=//p' .env.prod)
[ -n "$prev" ] || fail "$AITUBE_DIR/.env.prod에 AITUBE_IMAGE_TAG= 줄(값 포함)이 없습니다."
[[ "$registry" =~ ^ghcr\.io/[a-z0-9][a-z0-9-]*$ ]] ||
  fail "$AITUBE_DIR/.env.prod의 AITUBE_IMAGE_REGISTRY가 ghcr.io/<소문자 owner> 형식이 아닙니다."
echo "현재 $prev → $mode $tag"

# embedder 도입 전 릴리스로 되돌리면 1: 그 릴리스는 embedder를 쓰지 않으므로 띄우지도, 상태 확인에 넣지도 않는다
# (첫 배포 실패 원인이 embedder 자체여도 되돌리기가 같은 곳에서 멈추지 않게)
embedder_off=0

# 서버 로컬 이름(aitube-<app>:<태그>, compose가 쓰는 이름)이 없으면 GHCR 공개 이미지를 받아 그 이름을 붙인다.
# GHCR 이름은 바로 떼어 로컬 이름 하나만 남긴다(정리 단계가 로컬 이름만 보고 지워도 이미지가 남지 않게)
ensure_image() {
  local app=$1
  docker image inspect "aitube-$app:$tag" >/dev/null 2>&1 && return 0
  local remote="$registry/aitube-$app:$tag"
  if docker pull -q "$remote" >/dev/null; then
    docker tag "$remote" "aitube-$app:$tag"
    docker image rm "$remote" >/dev/null
    return 0
  fi
  # embedder 도입 전 커밋으로 되돌릴 때: 그 태그에는 embedder 이미지가 없다. 서버 compose는 되돌리지 않아 embedder가
  # 남아 있으므로, 현재 embedder 이미지를 대상 태그 이름으로도 붙여 compose가 이미지를 찾게 하고 embedder는 끈다
  if [ "$app" = embedder ] && [ "$mode" = rollback ] &&
    docker image inspect "aitube-embedder:$prev" >/dev/null 2>&1; then
    echo "경고: aitube-embedder:$tag 이 없어(embedder 도입 전 릴리스) 현재 aitube-embedder:$prev 를 그 태그로도 붙이고, 도입 전 릴리스라 embedder를 끕니다." >&2
    docker tag "aitube-embedder:$prev" "aitube-embedder:$tag"
    embedder_off=1
    return 0
  fi
  fail "aitube-$app:$tag 이미지가 서버에도 GHCR($remote)에도 없습니다(GHCR 패키지가 공개인지 확인)."
}

# 실패 안내는 실제로 바뀐 것만 알린다. 임시 컨테이너·준비 폴더는 성공·실패 모두 지운다
cid=""
staging=""
files_written=0 # 덮어쓰기를 마친 서버 파일 수(0~5)
writing=""      # 덮어쓰는 중인 파일(실패하면 일부만 바뀌었을 수 있음)
switched=0      # 태그 줄 교체가 성공했는지
on_exit() {
  local code=$?
  # 정리 실패는 경고만 남기고, 원래 종료 코드와 실패 안내를 유지한다
  set +e
  if [ -n "$cid" ]; then docker rm "$cid" >/dev/null 2>&1 || echo "경고: 임시 컨테이너 $cid 삭제 실패" >&2; fi
  if [ -n "$staging" ]; then rm -rf "$staging" || echo "경고: 준비 폴더 $staging 삭제 실패" >&2; fi
  [ "$code" -ne 0 ] || exit 0
  if [ "$files_written" -eq 0 ] && [ -z "$writing" ] && [ "$switched" -eq 0 ]; then
    echo "배포 실패(종료 $code). 서버 파일과 태그는 바뀌지 않았습니다(현재 $prev)." >&2
    exit "$code"
  fi
  local files_state="바뀌지 않음" tag_state="바뀌지 않음(현재 $prev)"
  local revert="- 태그는 그대로라 Rollback할 것이 없다. 서버 파일만 바뀌었으니(위 상태 참고) 같은 배포를 다시 실행하거나 고친 커밋을 배포한다."
  if [ "$files_written" -gt 0 ] || [ -n "$writing" ]; then
    files_state="완료 $files_written/5($tag 커밋 것)"
    [ -z "$writing" ] || files_state="$files_state, 쓰는 중 실패: $writing(일부 변경됐을 수 있음)"
  fi
  if [ "$switched" -eq 1 ] && [ "$prev" = "$tag" ]; then
    # 같은 태그 재실행: 이 실행의 이전 태그는 되돌릴 대상이 아니다
    tag_state="$tag 그대로(같은 태그 재실행)"
    revert="- 되돌리기: 첫 실패 로그에 나온 이전 태그로 GitHub Actions 「Rollback」을 실행한다."
  elif [ "$switched" -eq 1 ]; then
    tag_state="$tag 로 바뀜(이전 $prev)"
    revert="- 되돌리기(migrate가 DB를 바꿨으면 이전 이미지가 새 스키마와 맞는지 먼저 확인): GitHub Actions 「Rollback」 워크플로에 태그 $prev
  rollback은 이미지 태그만 되돌린다. 서버 파일은 되돌리지 않으니, 파일 변경이 원인이면 고친 커밋을 다시 배포한다.
  $prev 가 embedder 도입 전 릴리스면 rollback은 embedder를 끄고(띄우지 않고) 나머지 서비스만 확인한다."
  fi
  cat >&2 <<EOF

배포 실패(종료 $code). 자동 롤백은 하지 않습니다.
- 서버 파일: $files_state
- 이미지 태그: $tag_state
- 원인(서버): sudo docker compose -p aitube-prod -f $AITUBE_DIR/compose.prod.yaml --env-file $AITUBE_DIR/.env.prod ps -a
             (logs <서비스>로 로그 확인)
$revert
- 같은 배포를 다시 실행해도 된다(파일을 다시 덮어쓰고 caddy reload까지 다시 한다).
EOF
  exit "$code"
}
trap on_exit EXIT

# 같은 커밋의 서버 파일 묶음을 받아 실행마다 새로 만든 root 전용 준비 폴더에 꺼낸다(Mac 비상 배포의 .deploy와 겹치지 않음).
# 준비가 다 된 뒤에만 제자리 파일을 덮어쓴다
stage_files() {
  local remote="$registry/aitube-deploy-files:$tag"
  docker pull -q "$remote" >/dev/null || fail "서버 파일 묶음 $remote 이 GHCR에 없습니다."
  staging=$(mktemp -d "$AITUBE_DIR/.deploy-auto.XXXXXX") # root 소유 0700
  # 묶음 이미지는 파일만 있는 scratch 이미지라 실행하지 않고 만들기만 한다(명령 인자는 자리 채움)
  cid=$(docker create "$remote" none)
  docker cp "$cid:/files/." "$staging/"
  docker rm "$cid" >/dev/null
  cid=""
  docker image rm "$remote" >/dev/null
  for file in compose.prod.yaml Caddyfile 001-extensions.sql config.alloy README.md; do
    [ -f "$staging/$file" ] || fail "서버 파일 묶음에 $file 이 없습니다."
  done
}

step "이미지 확인(없으면 GHCR에서 받기)"
for app in "${APPS[@]}"; do ensure_image "$app"; done

if [ "$mode" = deploy ]; then
  step "서버 파일 묶음 받기(compose·Caddyfile·init SQL·alloy 설정·안내판)"
  stage_files
fi

step "태그 교체 → up -d --wait → caddy reload → 상태 확인"
if [ "$mode" = deploy ]; then
  # 내용만 덮어써 inode를 유지한다. Caddyfile은 파일 하나를 바인드 마운트하므로 실행 중인 caddy도 새 내용을 본다
  mkdir -p alloy
  for pair in compose.prod.yaml:compose.prod.yaml Caddyfile:Caddyfile \
    001-extensions.sql:postgres/init/001-extensions.sql config.alloy:alloy/config.alloy README.md:README.md; do
    writing=${pair#*:}
    cat "$staging/${pair%%:*}" >"$writing"
    files_written=$((files_written + 1))
    writing=""
  done
fi

sed -i "s/^AITUBE_IMAGE_TAG=.*/AITUBE_IMAGE_TAG=$tag/" .env.prod
switched=1
echo "AITUBE_IMAGE_TAG=$tag"

# 목록을 따로 받아 조회 실패·빈 목록을 실패로 잡는다(반복문 안에 두면 실패가 묻혀 확인 없이 통과한다)
services=$(dc config --services)
[ -n "$services" ] || fail "compose 서비스 목록이 비었습니다(상태를 확인하지 못함)."
# 수집기(alloy)는 배포 성패에 넣지 않는다. 나머지만 healthy까지 기다리고 alloy는 아래에서 따로 띄운다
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
files_written=0
switched=0

step "이미지 정리(저장소별 현재 ${tag}·직전 ${prev} 포함 3개 보존)"
for app in "${APPS[@]}"; do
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

step "서버 단계 완료: $tag (이전 $prev). 공개 사이트 확인은 워크플로가 한다"
