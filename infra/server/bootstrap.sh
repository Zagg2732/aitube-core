#!/usr/bin/env bash
# 운영 서버(Ubuntu 24.04 arm64) 1회 준비. root로 실행하고, 다시 실행해도 안전하다(이미 된 단계는 그대로 둔다).
#   sudo bash bootstrap.sh
# 하는 일: Docker Engine·compose 플러그인, Tailscale, 스왑 2GB, 자동 보안 업데이트, 비로컬 바인드 sysctl, /opt/aitube(backup/ 포함).
# 비밀값·도메인은 받지 않는다. tailscale 로그인은 사람이 해야 하므로 마지막에 명령만 안내한다(infra/README.md 「운영 서버 구성」).
set -Eeuo pipefail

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
# shellcheck source=/dev/null
. /etc/os-release
codename="${UBUNTU_CODENAME:-$VERSION_CODENAME}"
export DEBIAN_FRONTEND=noninteractive

begin "apt 저장소 추가(Docker·Tailscale 공식)"
apt-get update -q
apt-get install -y -q ca-certificates curl
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
cat >/etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $codename
Components: stable
Signed-By: /etc/apt/keyrings/docker.asc
EOF
install -m 0755 -d /usr/share/keyrings
curl -fsSL "https://pkgs.tailscale.com/stable/ubuntu/$codename.noarmor.gpg" -o /usr/share/keyrings/tailscale-archive-keyring.gpg
curl -fsSL "https://pkgs.tailscale.com/stable/ubuntu/$codename.tailscale-keyring.list" -o /etc/apt/sources.list.d/tailscale.list

begin "패키지 설치(Docker Engine·compose 플러그인·Tailscale·unattended-upgrades)"
apt-get update -q
apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-compose-plugin tailscale unattended-upgrades
systemctl enable --now docker tailscaled

begin "자동 보안 업데이트"
# 패키지 목록 갱신·보안 업데이트를 매일. 자동 재부팅은 하지 않는다(커널 업데이트 뒤 재부팅은 사람이)
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF

begin "비로컬 주소 바인드 허용(재부팅 순서)"
# redis 6379·api 3001은 tailnet IP(AITUBE_TAILNET_BIND)에 게시한다. 부팅 때 Docker가 tailscale0에 주소가 붙기 전에
# 컨테이너를 띄우면 bind가 실패해 그 컨테이너가 뜨지 않는다. 아직 없는 주소에도 bind를 허용해 순서와 무관하게 한다
cat >/etc/sysctl.d/60-aitube-nonlocal-bind.conf <<'EOF'
net.ipv4.ip_nonlocal_bind = 1
EOF
sysctl -q -p /etc/sysctl.d/60-aitube-nonlocal-bind.conf

begin "스왑 파일 2GB"
swapfile_active() { swapon --show=NAME --noheadings | grep -qx /swapfile; }
if swapfile_active; then
  echo "/swapfile이 이미 켜져 있어 건너뜁니다"
elif [ -n "$(swapon --show --noheadings)" ]; then
  echo "다른 스왑이 이미 켜져 있어 /swapfile을 만들지 않습니다"
else
  if [ ! -f /swapfile ]; then
    # 중간에 끊겨도 다음 실행이 처음부터 다시 만들도록 임시 파일에서 mkswap까지 끝낸 뒤 최종 경로로 옮긴다
    rm -f /swapfile.tmp
    (umask 077 && fallocate -l 2G /swapfile.tmp)
    chmod 600 /swapfile.tmp
    mkswap /swapfile.tmp
    mv /swapfile.tmp /swapfile
  fi
  swapon /swapfile
fi
# 실제로 켜진 /swapfile만 재부팅 뒤에도 켜지게 등록한다
if swapfile_active && ! grep -q '^/swapfile ' /etc/fstab; then
  echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi

begin "운영 폴더 /opt/aitube"
# compose.prod.yaml·Caddyfile·.env.prod(600)·postgres/init/을 둔다. .env.prod에 비밀이 있으므로 root만 읽는다
install -d -m 0700 -o root -g root /opt/aitube
install -d -m 0755 -o root -g root /opt/aitube/postgres /opt/aitube/postgres/init
# Postgres 백업 스크립트(server/backup/*.sh). 유닛은 /etc/systemd/system에 둔다(infra/README.md 「8. Postgres 백업 (S3)」)
install -d -m 0700 -o root -g root /opt/aitube/backup

step="완료"
docker --version
docker compose version
tailscale version | sed -n 1p
cat <<'EOF'

==> 끝. 다음은 사람이 합니다(infra/README.md 「운영 서버 구성」).
  1. tailnet 정책 파일에 tag:aitube-server 소유자를 먼저 등록한 뒤:
       sudo tailscale up --ssh --advertise-tags=tag:aitube-server
  2. tailscale ip -4 값을 .env.prod의 AITUBE_TAILNET_BIND에 넣습니다.
EOF
