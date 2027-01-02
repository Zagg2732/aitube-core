#!/usr/bin/env bash
# 실행 중인 Mac 로컬 n8n에서 워크플로를 내보내 infra/n8n/workflows/에 정리한다(infra/n8n/README.md 「내보내기」).
# 정리: 저장소에 둘 키(id·name·nodes·connections·settings)만 남긴다. 실행 데이터·고정 데이터(pinData)·static data·
#       활성 상태·버전·인스턴스 정보, 노드의 webhookId·자격 증명 참조(credentials)를 버리고, 노드는 이름순,
#       객체 키는 정렬해 같은 워크플로면 같은 파일이 된다.
# 검사(하나라도 걸리면 어느 파일·노드의 어떤 종류인지만 알리고, 값은 출력하지 않고, 출력 폴더를 건드리지 않은 채 실패):
#   1) HTTP Request 노드: 요청 주소는 허용 목록(Slack·heartbeat $env 주소, 「도구 목록」이 만든 GitHub API 주소, 운영 API 3개)만.
#      쿼리 매개변수·JSON 헤더는 금지, 헤더는 Accept·User-Agent만, 본문은 표현식(={{ … }})만,
#      옵션은 timeout·응답 형식만(페이지네이션·프록시 금지). 인증은 자격 증명으로만 한다(운영 API는 Header Auth).
#   2) 보조: Slack webhook·Better Stack heartbeat 주소, 토큰 모양 문자열, 주소 안 사용자·비밀번호, tailnet 이름, 루프백 밖 IPv4.
# 통과하면 출력 폴더의 *.json을 이번 결과로 바꾼다(새 파일을 모두 옮긴 뒤 n8n에서 지운 워크플로의 파일만 지운다). 커밋은 사람이 한다.
#
# 필요: jq, docker(컨테이너에서 내보낼 때만). 사용
#   infra/n8n/export-n8n-workflows.sh                       컨테이너 aitube-n8n에서 내보내기
#   infra/n8n/export-n8n-workflows.sh --from-dir <폴더>     이미 받은 워크플로 JSON 정리·검사(시험·수동 내보내기)
#   --out-dir <폴더>   결과를 둘 폴더(기본 infra/n8n/workflows)
#   AITUBE_N8N_CONTAINER  컨테이너 이름(기본 aitube-n8n)
set -euo pipefail
shopt -s nullglob

DIR=$(cd "$(dirname "$0")" && pwd)
CONTAINER=${AITUBE_N8N_CONTAINER:-aitube-n8n}
from_dir=
out_dir=$DIR/workflows
container_dir=

# HTTP Request 노드가 부를 수 있는 주소(정확히 이 표현식만). 새 주소가 필요하면 여기와 README 「내보내기」를 함께 고친다
ALLOWED_HTTP_URLS='[
  "={{ $env.AITUBE_N8N_SLACK_REPORTS_WEBHOOK_URL }}",
  "={{ $env.AITUBE_N8N_HEARTBEAT_URL }}",
  "={{ $json.api }}",
  "={{ $env.AITUBE_N8N_OPS_API_URL }}/ops/events/claim",
  "={{ $env.AITUBE_N8N_OPS_API_URL }}/ops/summaries/{{ encodeURIComponent($json.reportId) }}",
  "={{ $env.AITUBE_N8N_OPS_API_URL }}/ops/events/{{ $(\"Slack 문장 만들기\").item.json.id }}/ack"
]'
ALLOWED_HTTP_HEADERS='["accept", "user-agent"]'
# options는 세 흐름이 쓰는 것만. 페이지네이션(pagination)·프록시 등은 자체 헤더·쿼리·주소를 가질 수 있어 막는다
ALLOWED_HTTP_OPTIONS='["timeout", "response"]'
ALLOWED_HTTP_RESPONSE_OPTIONS='["responseFormat"]'
# 위반마다 "노드: 종류" 한 줄. 값은 싣지 않는다
HTTP_POLICY_FILTER='
  .nodes[] | select(.type == "n8n-nodes-base.httpRequest") | .name as $node | .parameters as $p
  | (if ($p.url // "" | IN($urls[]) | not) then "\($node): 허용 목록 밖 요청 주소" else empty end),
    (if ($p.sendQuery == true) or ($p | has("queryParameters")) or ($p | has("jsonQuery")) then "\($node): 쿼리 매개변수" else empty end),
    (if ($p | has("jsonHeaders")) then "\($node): JSON 헤더" else empty end),
    (($p.headerParameters.parameters // [])[] | select(.name // "" | ascii_downcase | IN($headers[]) | not)
      | "\($node): 허용 밖 헤더(\(.name // "이름 없음"))"),
    (if ($p | has("bodyParameters")) or ($p | has("body")) or (($p.jsonBody // "={{") | startswith("={{") | not)
      then "\($node): 표현식이 아닌 본문" else empty end),
    (($p.options // {}) | keys[] | select(IN($options[]) | not) | "\($node): 허용 밖 옵션(\(.))"),
    (($p.options.response.response // {}) | keys[] | select(IN($responseOptions[]) | not) | "\($node): 허용 밖 응답 옵션(\(.))")'
# 종류 이름|확장 정규식. 값이 아니라 모양으로 찾는다
SECRET_PATTERNS=(
  'Slack webhook 주소|hooks\.slack\.com/(services|workflows|triggers)/'
  'Slack 토큰|xox[abposr]-[A-Za-z0-9-]+'
  'Better Stack heartbeat 주소|(betterstack|betteruptime)\.com/api/v1/heartbeat/'
  'GitHub 토큰|(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_)'
  'Grafana 토큰|(glc|glsa)_[A-Za-z0-9_=+/-]{10,}'
  'AWS 액세스 키|AKIA[0-9A-Z]{16}'
  'Bearer 토큰|Bearer [A-Za-z0-9._~+/-]{16,}'
  'JWT|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'
  '긴 무작위 문자열|[A-Za-z0-9]{32,}'
  '주소 안 사용자·비밀번호|://[^/[:space:]:@"]+:[^/[:space:]@"]+@'
  'tailnet 이름|[A-Za-z0-9-]+\.ts\.net'
)
IPV4_PATTERN='([0-9]{1,3}\.){3}[0-9]{1,3}'
ALLOWED_IPV4='^(127\.0\.0\.1|0\.0\.0\.0)$'
# 저장소에 남길 최상위 키만 고르고, 노드는 이름순·webhookId·credentials 없이
CLEAN_FILTER='{id, name, nodes: (.nodes | map(del(.webhookId, .credentials)) | sort_by(.name)), connections, settings: (.settings // {})}
  | with_entries(select(.value != null))'
SLUG_FILTER='(.name | ascii_downcase | gsub("[^a-z0-9]+"; "-") | ltrimstr("-") | rtrimstr("-")) as $slug
  | if $slug == "" then "workflow-\(.id)" else $slug end'

# 저장소 밖 작업 폴더, 출력 폴더 안 임시 폴더, 컨테이너 안 내보내기 폴더를 지운다(EXIT trap)
function clean_up_temp_files() {
  rm -rf "$work" "$staging"
  if [[ -n $container_dir ]]; then
    docker exec -u node "$CONTAINER" rm -rf "$container_dir" >/dev/null 2>&1 ||
      echo "경고: 컨테이너 안 $container_dir 를 지우지 못했습니다(컨테이너를 다시 만들면 사라짐)" >&2
  fi
}

while [[ $# -gt 0 ]]; do
  case $1 in
    --from-dir) from_dir=${2:?--from-dir 다음에 폴더가 필요합니다}; shift 2 ;;
    --out-dir) out_dir=${2:?--out-dir 다음에 폴더가 필요합니다}; shift 2 ;;
    *) echo "실패: 알 수 없는 인자 $1" >&2; exit 2 ;;
  esac
done
if ! command -v jq >/dev/null; then
  echo "실패: jq가 필요합니다(macOS 15 이상 기본 포함, 없으면 brew install jq)" >&2
  exit 1
fi

work=$(mktemp -d)
staging="$out_dir/.export-staging-$$"
# 끝까지 가지 못했는데 종료 코드가 0이면 1로 바꾼다(bash 3.2는 set -e 아래 미설정 변수 오류에서 trap 안 $?가 0)
finished=0
trap 'status=$?; clean_up_temp_files; if [[ $status -eq 0 && $finished -ne 1 ]]; then status=1; fi; exit $status' EXIT
mkdir -p "$work/raw" "$work/clean"

if [[ -n $from_dir ]]; then
  input_files=("$from_dir"/*.json)
  if [[ ${#input_files[@]} -eq 0 ]]; then
    echo "실패: $from_dir 에 워크플로 JSON(*.json)이 없습니다" >&2
    exit 1
  fi
  cp "${input_files[@]}" "$work/raw/"
else
  # 실행마다 새 폴더라 지난번 내보내기 파일이 섞이지 않는다. 컨테이너 안 임시 폴더는 성공·실패 모두 끝날 때 지운다
  container_dir="/tmp/aitube-n8n-export-$(date +%s)-$$"
  docker exec -u node "$CONTAINER" n8n export:workflow --backup --output="$container_dir/" >/dev/null
  docker cp "$CONTAINER:$container_dir/." "$work/raw/" >/dev/null
fi

raw_files=("$work"/raw/*.json)
if [[ ${#raw_files[@]} -eq 0 ]]; then
  echo "실패: 내보낸 워크플로가 없습니다" >&2
  exit 1
fi

for file in "${raw_files[@]}"; do
  slug=$(jq -r "$SLUG_FILTER" "$file")
  target="$work/clean/$slug.json"
  if [[ -e $target ]]; then
    echo "실패: 파일 이름이 겹치는 워크플로가 있습니다($slug.json). n8n에서 이름을 바꾸세요" >&2
    exit 1
  fi
  jq -S --indent 2 "$CLEAN_FILTER" "$file" >"$target"
done

found=0
for target in "$work"/clean/*.json; do
  name=$(basename "$target")
  violations=$(jq -r --argjson urls "$ALLOWED_HTTP_URLS" --argjson headers "$ALLOWED_HTTP_HEADERS" \
    --argjson options "$ALLOWED_HTTP_OPTIONS" --argjson responseOptions "$ALLOWED_HTTP_RESPONSE_OPTIONS" \
    "$HTTP_POLICY_FILTER" "$target")
  if [[ -n $violations ]]; then
    while IFS= read -r violation; do
      echo "실패: $name — $violation. 인증 값은 자격 증명으로, 주소는 허용 목록으로 옮기세요" >&2
    done <<<"$violations"
    found=1
  fi
  for entry in "${SECRET_PATTERNS[@]}"; do
    if grep -Eq "${entry#*|}" "$target"; then
      echo "실패: $name 에 ${entry%%|*} 모양의 문자열이 있습니다. n8n 환경 변수(\$env)나 자격 증명으로 옮기세요" >&2
      found=1
    fi
  done
  if grep -Eo "$IPV4_PATTERN" "$target" | grep -Evq "$ALLOWED_IPV4"; then
    echo "실패: $name 에 루프백이 아닌 IPv4 주소가 있습니다" >&2
    found=1
  fi
done
if [[ $found -ne 0 ]]; then
  echo "저장소 파일은 바꾸지 않았습니다" >&2
  exit 1
fi

# 새 파일을 출력 폴더 안 임시 폴더에 다 복사한 뒤 옮긴다. 복사가 실패하면 기존 파일은 그대로 남는다
mkdir -p "$out_dir" "$staging"
cp "$work"/clean/*.json "$staging/"
for target in "$staging"/*.json; do
  mv -f "$target" "$out_dir/"
done
for existing in "$out_dir"/*.json; do
  if [[ ! -e "$work/clean/$(basename "$existing")" ]]; then
    rm -f "$existing"
  fi
done
echo "내보냄: $out_dir"
for target in "$work"/clean/*.json; do
  echo "  $(basename "$target")"
done
finished=1
