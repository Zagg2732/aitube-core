#!/usr/bin/env bash
# aitube Slack 알림 템플릿·경보 규칙·운영 대시보드를 Grafana Cloud 스택에 올린다(Mac에서 실행, 여러 번 실행해도 같은 결과).
# 저장소 파일이 원본이다: 템플릿 그룹·규칙 그룹·대시보드를 uid·이름 고정으로 통째로 덮어쓴다(infra/README.md 8.9).
# 알림 정책 트리는 건드리지 않는다. 규칙마다 notification_settings.receiver로 contact point에 바로 보낸다.
#
# 필요: curl, jq. 환경 변수
#   GRAFANA_URL    스택 주소(https://<stack>.grafana.net). https만 받는다
#   GRAFANA_TOKEN  service account 토큰(비밀). 명령행 인자로 넘기지 않고 curl에 설정 입력(--config -)으로 넘긴다.
#                  출력에는 싣지 않는다(실패 때는 단계·HTTP 코드와 Grafana 응답 앞부분만)
#   GRAFANA_SYNC_TEST_LOOPBACK=1  시험 전용: http://127.0.0.1:<포트> 가짜 API를 허용한다(사용자 정보·다른 호스트는 거부)
# Slack contact point(웹훅 주소 = 비밀)는 UI에서 alert-rules.json의 receiver 이름(aitube-slack)으로 먼저 만들고,
# Title·Text body에 이 스크립트가 올리는 템플릿을 한 번 지정한다. 스크립트는 contact point를 바꾸지 않는다.
set -euo pipefail

: "${GRAFANA_URL:?GRAFANA_URL(스택 주소)이 필요합니다}"
: "${GRAFANA_TOKEN:?GRAFANA_TOKEN(service account 토큰)이 필요합니다}"
GRAFANA_URL=${GRAFANA_URL%/}
TEST_LOOPBACK_URL='^http://127\.0\.0\.1:[0-9]+(/.*)?$'
if [[ $GRAFANA_URL != https://* && ! (${GRAFANA_SYNC_TEST_LOOPBACK:-} == 1 && $GRAFANA_URL =~ $TEST_LOOPBACK_URL) ]]; then
  echo "실패: GRAFANA_URL은 https:// 주소여야 합니다" >&2
  exit 1
fi

DIR=$(cd "$(dirname "$0")" && pwd)
FOLDER_UID=aitube
FOLDER_TITLE=aitube
RULE_GROUP=aitube-slo
TEMPLATE_GROUP=aitube-slack
RULES_STEP="경보 규칙 반영"
# 모든 규칙이 같은 contact point를 가리킨다(규칙 파일이 원본)
CONTACT_POINT=$(jq -r '[.rules[].notification_settings.receiver] | unique | if length == 1 then .[0] else error("규칙마다 receiver가 다릅니다") end' \
  "$DIR/alert-rules.json")
# Grafana Cloud 스택 기본 데이터 소스 이름(grafanacloud-<stack>-prom·-logs). 대시보드 변수도 같은 규칙으로 고른다
PROM_NAME_PATTERN='^grafanacloud-.+-prom$'
LOKI_NAME_PATTERN='^grafanacloud-.+-logs$'

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# grafana METHOD PATH [본문 파일]: 응답 본문을 $work/response에 두고 HTTP 코드를 출력한다.
# 응답이 없으면(연결 실패·끊김·시간 초과) curl이 000을 출력하고, 여기서 멈추지 않고 expect_ok가 판정한다
grafana() {
  local method=$1 path=$2 body=${3:-}
  local args=(--silent --show-error --max-time 30 --output "$work/response" --write-out '%{http_code}'
    --request "$method" --header 'Content-Type: application/json' --config -)
  if [[ -n $body ]]; then
    args+=(--data-binary "@$body")
  fi
  : >"$work/response"
  printf 'header = "Authorization: Bearer %s"\n' "$GRAFANA_TOKEN" | curl "${args[@]}" "$GRAFANA_URL$path" || true
}

# 실패 때 함께 알릴 경보 규칙 상태: 반영 전 → API가 받아들임. 규칙 단계 실패는 거절·결과 미확인으로 나눈다
alert_state="경보 규칙: 이번 실행으로 반영 안 됨(Grafana에는 이전 상태 그대로)"

# expect_ok 단계 HTTP코드: 2xx가 아니면 실패 종류(거절·결과 미확인), 응답 앞부분(토큰 없음), 규칙 상태를 알리고 멈춘다
expect_ok() {
  local step=$1 code=$2
  if [[ $code == 2?? ]]; then
    return
  fi
  if [[ $code == 000 ]]; then
    echo "실패: $step (응답 없음: 연결 실패·끊김·시간 초과, 결과 미확인)" >&2
    if [[ $step == "$RULES_STEP" ]]; then
      alert_state="경보 규칙: 결과 미확인(요청이 반영됐는지 모름. Grafana 「Alert rules」에서 보거나 다시 실행)"
    fi
  else
    echo "실패: $step (HTTP $code, 거절됨)" >&2
    head -c 500 "$work/response" >&2
    echo >&2
    if [[ $step == "$RULES_STEP" ]]; then
      alert_state="경보 규칙: 거절됨(이번 실행으로 반영 안 됨, Grafana에는 이전 상태 그대로)"
    fi
  fi
  echo "$alert_state" >&2
  exit 1
}

# datasource_uid 종류 이름패턴: 그 종류에서 이름이 패턴에 맞는 데이터 소스가 정확히 하나일 때 uid
datasource_uid() {
  local type=$1 pattern=$2 matches
  matches=$(jq -c --arg type "$type" --arg pattern "$pattern" \
    'map(select(.type == $type and (.name | test($pattern))) | .uid)' "$work/datasources.json")
  if [[ $(jq 'length' <<<"$matches") -ne 1 ]]; then
    echo "실패: $type 데이터 소스 중 이름이 $pattern 에 맞는 것이 하나가 아닙니다. 있는 이름:" >&2
    jq -r --arg type "$type" '.[] | select(.type == $type) | "  " + .name' "$work/datasources.json" >&2
    exit 1
  fi
  jq -r '.[0]' <<<"$matches"
}

# 1. 규칙이 가리킬 contact point가 있어야 한다
code=$(grafana GET "/api/v1/provisioning/contact-points?name=$CONTACT_POINT")
expect_ok "contact point 조회" "$code"
if [[ $(jq 'length' "$work/response") -eq 0 ]]; then
  echo "실패: contact point '$CONTACT_POINT'이 없습니다. Grafana UI에서 Slack contact point를 이 이름으로 먼저 만듭니다(infra/README.md 8.9)" >&2
  exit 1
fi

# 2. Slack 알림 템플릿 그룹(이름 고정, 통째로 덮어쓰기). version이 어긋나면 409(충돌)라 현재 version을 읽어 함께 보낸다
code=$(grafana GET "/api/v1/provisioning/templates/$TEMPLATE_GROUP")
if [[ $code == 404 ]]; then
  template_version=""
else
  expect_ok "알림 템플릿 조회" "$code"
  template_version=$(jq -r '.version // ""' "$work/response")
fi
jq -n --rawfile template "$DIR/slack-template.tmpl" --arg version "$template_version" \
  '{template: $template, version: $version}' >"$work/template.json"
code=$(grafana PUT "/api/v1/provisioning/templates/$TEMPLATE_GROUP" "$work/template.json")
expect_ok "알림 템플릿 반영" "$code"
echo "알림 템플릿: 반영 ($TEMPLATE_GROUP)"

# 3. 데이터 소스 uid는 스택마다 다르므로 이름 규칙으로 찾는다
code=$(grafana GET /api/datasources)
expect_ok "데이터 소스 조회" "$code"
mv "$work/response" "$work/datasources.json"
prom_uid=$(datasource_uid prometheus "$PROM_NAME_PATTERN")
loki_uid=$(datasource_uid loki "$LOKI_NAME_PATTERN")

# 4. 폴더(uid 고정): 없을 때만 만든다
code=$(grafana GET "/api/folders/$FOLDER_UID")
if [[ $code == 404 ]]; then
  jq -n --arg uid "$FOLDER_UID" --arg title "$FOLDER_TITLE" '{uid: $uid, title: $title}' >"$work/folder.json"
  code=$(grafana POST /api/folders "$work/folder.json")
  expect_ok "폴더 생성" "$code"
  echo "폴더: 생성 ($FOLDER_UID)"
else
  expect_ok "폴더 조회" "$code"
  echo "폴더: 있음 ($FOLDER_UID)"
fi

# 5. 경보 규칙 그룹(규칙 uid 고정, 그룹 통째로 덮어쓰기). 데이터 소스 자리표시를 이 스택의 uid로 바꾼다.
#    규칙과 Slack 경로(notification_settings)가 한 요청이라 함께 반영되거나 함께 실패한다
jq --arg prom "$prom_uid" --arg loki "$loki_uid" \
  'walk(if . == "__PROM_UID__" then $prom elif . == "__LOKI_UID__" then $loki else . end)' \
  "$DIR/alert-rules.json" >"$work/rules.json"
code=$(grafana PUT "/api/v1/provisioning/folder/$FOLDER_UID/rule-groups/$RULE_GROUP" "$work/rules.json")
expect_ok "$RULES_STEP" "$code"
alert_state="경보 규칙: API가 받아들임($RULE_GROUP → $CONTACT_POINT. Slack 전달은 README 8.9 재시작 시험으로 확인)"
echo "경보 규칙: 반영 ($RULE_GROUP, $(jq '.rules | length' "$work/rules.json")개 → $CONTACT_POINT)"

# 6. 대시보드(uid 고정, 덮어쓰기)
jq --arg folder "$FOLDER_UID" '{dashboard: (. + {id: null}), folderUid: $folder, overwrite: true, message: "infra/grafana/sync-grafana.sh"}' \
  "$DIR/dashboard.json" >"$work/dashboard.json"
code=$(grafana POST /api/dashboards/db "$work/dashboard.json")
expect_ok "대시보드 반영" "$code"
echo "대시보드: 반영 ($(jq -r '.dashboard.uid' "$work/dashboard.json"))"
