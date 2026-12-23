#!/usr/bin/env bash
# deploy 사용자의 로그인 셸. 서버 /usr/local/sbin/aitube-deploy-shell(root 소유 0755)에 설치한다(setup-deploy-user.sh).
# Tailscale SSH가 원격 명령을 "<셸> -c '<명령>'"으로 실행하므로, 명령이 정확히 "deploy <태그>" 또는 "rollback <태그>"일 때만
# sudo로 서버 배포 스크립트를 부른다. 대화형 로그인·그 밖의 명령은 모두 거절한다(deploy 사용자에게 일반 셸이 없다).
set -Eeuo pipefail

deny() {
  echo "허용하지 않는 명령입니다. 허용: deploy <태그> | rollback <태그>" >&2
  exit 1
}

[ $# -eq 2 ] && [ "$1" = -c ] || deny
# 입력 전체를 한 줄 형식으로 검증한다(개행·탭·여분 공백 거절, 셸 해석·IFS 없음). 서버 배포 스크립트가 다시 검증한다
[[ "$2" =~ ^(deploy|rollback)\ ([0-9a-f]{12})$ ]] || deny
exec /usr/bin/sudo -n /usr/local/sbin/aitube-deploy "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}"
