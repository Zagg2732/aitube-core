#!/usr/bin/env bash
# 운영 Postgres를 pg_dump(-Fc)로 떠서 S3에 올린다. systemd(aitube-pg-backup.timer → .service)가 root로 매일 실행한다.
#   수동 실행: sudo systemctl start aitube-pg-backup.service (로그: journalctl -u aitube-pg-backup.service)
# AITUBE_BACKUP_S3_URI(s3://<backup-bucket>/<prefix>)는 서비스의 EnvironmentFile(/opt/aitube/.env.prod)이 넘긴다.
# AITUBE_BACKUP_HEARTBEAT_URL(선택, 같은 파일)이 있으면 업로드까지 성공한 뒤 외부 감시 heartbeat를 한 번 부른다.
# S3 인증은 EC2 인스턴스 프로파일(IAM 역할)이다. 장기 키를 쓰지 않는다(infra/README.md 「8. Postgres 백업 (S3)」).
set -Eeuo pipefail

: "${AITUBE_BACKUP_S3_URI:?AITUBE_BACKUP_S3_URI가 필요합니다(s3://<backup-bucket>/<prefix>)}"
# 서버에 awscli를 설치하지 않고 고정 버전 컨테이너로 실행한다. --network host라야 IMDSv2 홉 제한 1에서도 역할 자격 증명을 받는다
aws_image=amazon/aws-cli:2.44.6
# heartbeat 호출 하나의 시간 상한(초)과 실패 시 다시 시도할 횟수·간격(초). 최악 약 40초
heartbeat_max_time=10
heartbeat_retries=2
heartbeat_retry_delay=5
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

# 외부 감시 heartbeat. 실패해도 백업 결과(종료 코드)는 바꾸지 않는다(감시 쪽은 신호가 없어 경보를 낸다).
# 주소는 비밀(아는 사람이 정상 신호를 위조할 수 있다)이라 로그에 싣지 않고, 명령행 인자 대신 설정 입력(-K -)으로 넘긴다.
# 서비스 환경에는 EnvironmentFile의 다른 운영 비밀과 함께 있다(root만 읽는다).
# 성공은 최종 HTTP 코드 2xx뿐이다. 리다이렉트는 따라가지 않아 3xx도 실패다(워커 heartbeat와 같은 판정).
# 재시도는 연결 실패·시간 초과(curl 오류, --retry-all-errors)와 curl이 일시 오류로 보는 응답(408·429·5xx 등)에만 한다. 3xx·그 밖의 4xx는 다시 시도하지 않는다.
# curl은 bootstrap이 설치한다(infra/server/bootstrap.sh). curl의 오류 메시지는 버리고 코드만 남긴다
if [[ -z "${AITUBE_BACKUP_HEARTBEAT_URL:-}" ]]; then
  echo "heartbeat: AITUBE_BACKUP_HEARTBEAT_URL이 없어 건너뜀"
else
  heartbeat_rc=0
  heartbeat_status=$(
    printf 'url = "%s"\n' "$AITUBE_BACKUP_HEARTBEAT_URL" |
      curl -s -o /dev/null -w '%{http_code}' --max-time "$heartbeat_max_time" \
        --retry "$heartbeat_retries" --retry-delay "$heartbeat_retry_delay" --retry-all-errors -K - 2>/dev/null
  ) || heartbeat_rc=$?
  if ((heartbeat_rc == 0)) && [[ "$heartbeat_status" == 2?? ]]; then
    echo "heartbeat: 전송(HTTP $heartbeat_status)"
  elif ((heartbeat_rc == 0)); then
    echo "경고: heartbeat 전송 실패(HTTP $heartbeat_status). 백업은 성공했습니다" >&2
  else
    echo "경고: heartbeat 전송 실패(curl 종료 코드 $heartbeat_rc). 백업은 성공했습니다" >&2
  fi
fi
