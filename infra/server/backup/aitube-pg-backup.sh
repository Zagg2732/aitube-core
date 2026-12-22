#!/usr/bin/env bash
# 운영 Postgres를 pg_dump(-Fc)로 떠서 S3에 올린다. systemd(aitube-pg-backup.timer → .service)가 root로 매일 실행한다.
#   수동 실행: sudo systemctl start aitube-pg-backup.service (로그: journalctl -u aitube-pg-backup.service)
# AITUBE_BACKUP_S3_URI(s3://<backup-bucket>/<prefix>)는 서비스의 EnvironmentFile(/opt/aitube/.env.prod)이 넘긴다.
# S3 인증은 EC2 인스턴스 프로파일(IAM 역할)이다. 장기 키를 쓰지 않는다(infra/README.md 「8. Postgres 백업 (S3)」).
set -Eeuo pipefail

: "${AITUBE_BACKUP_S3_URI:?AITUBE_BACKUP_S3_URI가 필요합니다(s3://<backup-bucket>/<prefix>)}"
# 서버에 awscli를 설치하지 않고 고정 버전 컨테이너로 실행한다. --network host라야 IMDSv2 홉 제한 1에서도 역할 자격 증명을 받는다
aws_image=amazon/aws-cli:2.44.6
compose=(docker compose -p aitube-prod -f /opt/aitube/compose.prod.yaml --env-file /opt/aitube/.env.prod)

stamp=$(date -u +%Y%m%dT%H%M%SZ)
key="${AITUBE_BACKUP_S3_URI%/}/${stamp:0:4}/${stamp:4:2}/aitube-$stamp.dump"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
dump="$work/aitube-$stamp.dump"

echo "덤프: $dump"
"${compose[@]}" exec -T postgres pg_dump -U aitube -d aitube -Fc >"$dump"
echo "크기: $(wc -c <"$dump" | tr -d ' ') bytes"

echo "업로드: $key"
docker run --rm --network host -v "$work:/backup:ro" "$aws_image" s3 cp --only-show-errors "/backup/${dump##*/}" "$key"
echo "완료: $key"
