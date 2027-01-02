#!/usr/bin/env bash
# export-n8n-workflows.sh 시험(순수 셸 + jq, docker·네트워크 없음). 가짜 워크플로 JSON을 임시 폴더에 만들어
#   1) 정리: 실행·고정 데이터·인스턴스 정보·자격 증명 참조가 빠지고, 노드가 이름순이고, 다시 돌려도 같은 파일인지
#      운영 API 허용 주소·Header Auth 자격 증명 노드는 통과하는지
#   2) 검사: HTTP 정책 위반(허용 밖 주소, 짧은 리터럴 인증 헤더, 쿼리, 페이지네이션 옵션)과 비밀 모양 문자열마다 실패하고,
#      출력 폴더를 그대로 두고, 값을 출력하지 않는지
#   3) 저장소 infra/n8n/workflows/가 이미 정리된 모양인지
# 본다. 가짜 비밀은 이 파일에 통째로 쓰지 않고 실행 때 이어 붙인다(저장소 비밀 검사 오탐 방지).
#   infra/n8n/test-export-n8n-workflows.sh
set -euo pipefail

DIR=$(cd "$(dirname "$0")" && pwd)
EXPORT="$DIR/export-n8n-workflows.sh"
work=$(mktemp -d)
# 끝까지 가지 못했는데 종료 코드가 0이면 1로 바꾼다(bash 3.2는 set -e 아래 미설정 변수 오류에서 trap 안 $?가 0)
finished=0
trap 'status=$?; rm -rf "$work"; if [[ $status -eq 0 && $finished -ne 1 ]]; then status=1; fi; exit $status' EXIT
failures=0

pass() { echo "통과: $1"; }
fail() { echo "실패: $1" >&2; failures=$((failures + 1)); }

# write_fixture 폴더 url값 [추가 매개변수 JSON]: 내보내기와 같은 모양의 가짜 워크플로(노드 순서 뒤섞임, 지울 키 포함)
write_fixture() {
  mkdir -p "$1"
  jq -n --arg url "$2" --argjson extra "${3:-"{}"}" '{
    id: "wf1", name: "Fixture Flow", active: true, versionId: "v-1", triggerCount: 1,
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-02T00:00:00.000Z",
    meta: { instanceId: "instance-1" }, pinData: { B: [ { json: { x: 1 } } ] },
    staticData: { global: { lastSeen: {} } }, tags: [], shared: [],
    nodes: [
      { id: "n2", name: "B", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2,
        position: [200, 0], parameters: ({ url: $url } + $extra), webhookId: "hook-1",
        credentials: { httpHeaderAuth: { id: "cred-1", name: "Fixture Header Auth" } } },
      { id: "n1", name: "A", type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2,
        position: [0, 0], parameters: {} }
    ],
    connections: { A: { main: [[ { node: "B", type: "main", index: 0 } ]] } },
    settings: { executionOrder: "v1" }
  }' >"$1/fixture.json"
}

# 1) 정상
write_fixture "$work/in-ok" '={{ $env.AITUBE_N8N_HEARTBEAT_URL }}'
mkdir -p "$work/out-ok"
echo '{}' >"$work/out-ok/stale.json"
"$EXPORT" --from-dir "$work/in-ok" --out-dir "$work/out-ok" >/dev/null
out="$work/out-ok/fixture-flow.json"
if [[ -f $out && ! -e $work/out-ok/stale.json ]]; then pass "이름으로 파일을 만들고 지난 파일을 비움"; else fail "출력 파일 구성"; fi
if [[ $(jq -c 'keys' "$out") == '["connections","id","name","nodes","settings"]' ]]; then pass "남길 키만 남음"; else fail "최상위 키: $(jq -c 'keys' "$out")"; fi
if [[ $(jq -c '[.nodes[].name]' "$out") == '["A","B"]' && $(jq '[.nodes[] | has("webhookId") or has("credentials")] | any' "$out") == false ]]; then
  pass "노드 이름순, webhookId·자격 증명 참조 없음"
else
  fail "노드 정리"
fi
mkdir -p "$work/out-again"
"$EXPORT" --from-dir "$work/out-ok" --out-dir "$work/out-again" >/dev/null
if cmp -s "$out" "$work/out-again/fixture-flow.json"; then pass "다시 돌려도 같은 파일"; else fail "정렬이 안정적이지 않음"; fi

# 1-2) 운영 API 정상: 새 허용 주소, Header Auth 자격 증명 노드(인증 값은 JSON에 없고 자격 증명 참조는 지워짐). 각 줄: 설명|요청 주소|추가 매개변수 JSON
ops_claim_url='={{ $env.AITUBE_N8N_OPS_API_URL }}/ops/events/claim'
header_auth='{"authentication":"genericCredentialType","genericAuthType":"httpHeaderAuth"}'
ok_cases=(
  "운영 API 허용 주소|$ops_claim_url|{\"method\":\"POST\"}"
  "Header Auth 자격 증명 노드|$ops_claim_url|$header_auth"
)
for case in "${ok_cases[@]}"; do
  IFS='|' read -r label url extra <<<"$case"
  rm -rf "$work/in-ops" "$work/out-ops"
  write_fixture "$work/in-ops" "$url" "$extra"
  if "$EXPORT" --from-dir "$work/in-ops" --out-dir "$work/out-ops" >/dev/null 2>"$work/stderr" &&
    [[ $(jq -c --argjson extra "$extra" '(.nodes[] | select(.name == "B") | .parameters | contains($extra)) and ([.nodes[] | has("credentials")] | any | not)' "$work/out-ops/fixture-flow.json") == true ]]; then
    pass "$label: 통과, 매개변수 유지·자격 증명 참조 없음"
  else
    fail "$label: $(head -1 "$work/stderr")"
  fi
done

# 2) 정책 위반·비밀 모양마다 실패. 각 줄: 설명|요청 주소|추가 매개변수 JSON(없으면 {})
heartbeat_env='={{ $env.AITUBE_N8N_HEARTBEAT_URL }}'
short_key="k3y""-9z"
cases=(
  "허용 밖 주소|https://internal.example.invalid/hook|{}"
  "짧은 리터럴 인증 헤더|$heartbeat_env|{\"sendHeaders\":true,\"headerParameters\":{\"parameters\":[{\"name\":\"X-API-Key\",\"value\":\"$short_key\"}]}}"
  "리터럴 Authorization 헤더|$ops_claim_url|{\"sendHeaders\":true,\"headerParameters\":{\"parameters\":[{\"name\":\"Authorization\",\"value\":\"Bearer $short_key\"}]}}"
  "쿼리 매개변수|$heartbeat_env|{\"sendQuery\":true,\"queryParameters\":{\"parameters\":[{\"name\":\"token\",\"value\":\"$short_key\"}]}}"
  "페이지네이션 헤더|={{ \$json.api }}|{\"options\":{\"pagination\":{\"pagination\":{\"parameters\":{\"parameters\":[{\"type\":\"headers\",\"name\":\"X-API-Key\",\"value\":\"$short_key\"}]}}}}}"
  "Slack webhook|https://hooks.slack"".com/services/T0000/B0000/fakefakefake|{}"
  "Better Stack heartbeat|https://uptime.betterstack"".com/api/v1/heartbeat/fakefake|{}"
  "Slack 토큰|$heartbeat_env|{\"jsonBody\":\"={{ 'xox""b-0000-fake' }}\"}"
  "GitHub 토큰|$heartbeat_env|{\"jsonBody\":\"={{ 'gh""p_$(printf 'a%.0s' {1..36})' }}\"}"
  "tailnet 이름|$heartbeat_env|{\"jsonBody\":\"={{ 'api.fake-tailnet.ts"".net' }}\"}"
  "사설 IPv4|$heartbeat_env|{\"jsonBody\":\"={{ '10.0.0"".12' }}\"}"
)
for case in "${cases[@]}"; do
  IFS='|' read -r label url extra <<<"$case"
  rm -rf "$work/in-bad" "$work/out-bad"
  write_fixture "$work/in-bad" "$url" "$extra"
  mkdir -p "$work/out-bad"
  echo '{"keep":true}' >"$work/out-bad/existing.json"
  if "$EXPORT" --from-dir "$work/in-bad" --out-dir "$work/out-bad" >"$work/stdout" 2>"$work/stderr"; then
    fail "$label: 걸려야 하는데 성공함"
    continue
  fi
  leaked=0
  if grep -qF "$short_key" "$work/stdout" "$work/stderr" || grep -qF "$url" "$work/stderr"; then leaked=1; fi
  if [[ $leaked -eq 0 && -f $work/out-bad/existing.json && ! -e $work/out-bad/fixture-flow.json ]] && ! ls -A "$work/out-bad" | grep -q '^\.export-staging'; then
    pass "$label: 실패·출력 폴더 유지·값 미출력 — $(head -1 "$work/stderr" | sed -e 's/^실패: fixture-flow.json //' -e 's/^— //')"
  else
    fail "$label: 실패 처리"
  fi
done

# 빈 --from-dir는 알아보기 쉬운 오류
mkdir -p "$work/in-empty"
if ! "$EXPORT" --from-dir "$work/in-empty" --out-dir "$work/out-empty" 2>"$work/stderr" >/dev/null && grep -q '워크플로 JSON(\*.json)이 없습니다' "$work/stderr"; then
  pass "빈 입력 폴더는 안내 오류"
else
  fail "빈 입력 폴더 처리"
fi

# 3) 저장소 워크플로는 이미 정리된 모양
mkdir -p "$work/out-repo"
"$EXPORT" --from-dir "$DIR/workflows" --out-dir "$work/out-repo" >/dev/null
if diff -r "$DIR/workflows" "$work/out-repo" >/dev/null; then pass "저장소 workflows/는 정리 결과와 같음"; else fail "저장소 workflows/가 정리 결과와 다름"; fi

if [[ $failures -ne 0 ]]; then
  echo "실패 ${failures}건" >&2
  exit 1
fi
finished=1
echo "모두 통과"
