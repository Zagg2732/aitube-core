#!/usr/bin/env bash
# 자동 배포용 서버 준비(1회, 다시 실행해도 안전하다). root로, 이 파일과 같은 폴더에 aitube-deploy.sh·aitube-deploy-shell.sh를 두고 실행한다.
#   sudo bash setup-deploy-user.sh
# 하는 일: 서버 배포 스크립트와 deploy 로그인 셸을 /usr/local/sbin에 root 소유로 설치, deploy 사용자 생성(셸 = 제한 셸,
# 비밀번호 잠금), sudoers에 "deploy는 서버 배포 스크립트 하나만 root로" 한 줄(visudo로 검증한 뒤에만 설치).
# 서버 배포 스크립트를 고쳤을 때도 이 스크립트를 다시 실행해 설치한다(배포가 자기 스크립트를 바꾸지 않는다).
set -Eeuo pipefail

readonly DEPLOY_USER=deploy
readonly DEPLOY_BIN=/usr/local/sbin/aitube-deploy
readonly DEPLOY_SHELL=/usr/local/sbin/aitube-deploy-shell
readonly SUDOERS_FILE=/etc/sudoers.d/aitube-deploy

step="시작 전"
trap 'echo "실패: [$step] (줄 $LINENO)" >&2' ERR
begin() {
  step="$1"
  echo "==> $step"
}

begin "실행 환경 확인"
if [ "$(id -u)" -ne 0 ]; then
  echo "root로 실행하세요: sudo bash $0" >&2
  exit 1
fi
src_dir=$(cd "$(dirname "$0")" && pwd)

begin "서버 배포 스크립트·제한 셸 설치($DEPLOY_BIN, $DEPLOY_SHELL)"
install -o root -g root -m 0755 "$src_dir/aitube-deploy.sh" "$DEPLOY_BIN"
install -o root -g root -m 0755 "$src_dir/aitube-deploy-shell.sh" "$DEPLOY_SHELL"

begin "$DEPLOY_USER 사용자(셸 = 제한 셸, 비밀번호 잠금)"
if id "$DEPLOY_USER" >/dev/null 2>&1; then
  usermod --shell "$DEPLOY_SHELL" "$DEPLOY_USER"
else
  useradd --create-home --shell "$DEPLOY_SHELL" "$DEPLOY_USER"
fi
passwd --lock "$DEPLOY_USER" >/dev/null

begin "sudoers($SUDOERS_FILE): $DEPLOY_USER → $DEPLOY_BIN 만"
# 임시 파일을 visudo로 검증한 뒤에만 제자리에 둔다(문법 오류로 sudo 전체가 막히지 않게)
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
echo "$DEPLOY_USER ALL=(root) NOPASSWD: $DEPLOY_BIN" >"$tmp"
visudo -cf "$tmp"
install -o root -g root -m 0440 "$tmp" "$SUDOERS_FILE"
visudo -c

step="완료"
sudo -l -U "$DEPLOY_USER"
cat <<EOF

==> 끝. 서버 /opt/aitube/.env.prod에 AITUBE_IMAGE_REGISTRY=ghcr.io/<소문자 owner> 줄이 있어야 배포가 GHCR에서 이미지를 받습니다.
    tailnet 정책의 ssh 규칙(tag:ci → tag:aitube-server, users ["$DEPLOY_USER"])은 infra/README.md 「자동 배포 (GitHub Actions)」.
EOF
