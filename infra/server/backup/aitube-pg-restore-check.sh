#!/usr/bin/env bash
# 백업 덤프를 임시 Postgres 컨테이너에 복원해 테이블별 행 수를 출력한다. 운영 컨테이너·볼륨은 건드리지 않는다.
#   sudo /opt/aitube/backup/aitube-pg-restore-check.sh                         # S3 최신 백업
#   sudo /opt/aitube/backup/aitube-pg-restore-check.sh s3://<backup-bucket>/<prefix>/YYYY/MM/aitube-….dump
#   sudo /opt/aitube/backup/aitube-pg-restore-check.sh /path/to/aitube-….dump  # 로컬 파일
# S3 모드는 AITUBE_BACKUP_S3_URI를 환경 변수에서, 없으면 /opt/aitube/.env.prod에서 읽는다.
set -Eeuo pipefail

aws_image=amazon/aws-cli:2.44.6
# infra/compose.prod.yaml의 postgres 이미지와 같게 유지한다(확장 vector·pg_trgm이 같은 버전으로 있어야 복원된다)
pg_image=pgvector/pgvector:0.8.7-pg16
source="${1:-}"

work=$(mktemp -d)
name="aitube-pg-restore-check-$$"
cleanup() {
  # -v: 이미지가 선언한 데이터 디렉터리 익명 볼륨까지 지운다
  docker rm -f -v "$name" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

aws() {
  docker run --rm --network host -v "$work:/restore" "$aws_image" "$@"
}

if [ -n "$source" ] && [ -f "$source" ]; then
  cp "$source" "$work/aitube.dump"
else
  if [ -z "$source" ]; then
    uri="${AITUBE_BACKUP_S3_URI:-$(sed -n 's/^AITUBE_BACKUP_S3_URI=//p' /opt/aitube/.env.prod)}"
    uri="${uri%/}"
    : "${uri:?AITUBE_BACKUP_S3_URI가 필요합니다(s3://<backup-bucket>/<prefix>)}"
    bucket="${uri#s3://}"
    bucket="${bucket%%/*}"
    # 키에 UTC 타임스탬프가 들어 있어 키 이름순 마지막이 최신이다
    latest=$(aws s3 ls --recursive "$uri/" | awk '$4 ~ /\.dump$/ { print $4 }' | sort | tail -n 1)
    : "${latest:?$uri/ 아래에 백업이 없습니다}"
    source="s3://$bucket/$latest"
  fi
  echo "내려받기: $source"
  aws s3 cp --only-show-errors "$source" /restore/aitube.dump
fi
echo "덤프 크기: $(wc -c <"$work/aitube.dump" | tr -d ' ') bytes"

# 호스트 포트·네트워크 없음(--network none). 2GB 서버에서 운영 서비스와 함께 돌도록 메모리 한도를 둔다
docker run -d --name "$name" --network none --memory 256m \
  -e POSTGRES_USER=aitube -e POSTGRES_DB=aitube -e POSTGRES_HOST_AUTH_METHOD=trust \
  -v "$work:/restore:ro" "$pg_image" \
  postgres -c shared_buffers=32MB -c maintenance_work_mem=64MB -c fsync=off >/dev/null

# 최초 초기화 중 임시 서버는 소켓으로만 받으므로, TCP(127.0.0.1) 응답을 기다려 초기화 완료 뒤의 서버만 준비로 본다
for _ in $(seq 1 60); do
  if docker exec "$name" pg_isready -q -h 127.0.0.1 -U aitube -d aitube; then
    break
  fi
  sleep 1
done
docker exec "$name" pg_isready -q -h 127.0.0.1 -U aitube -d aitube

# 덤프에는 사람용 계정 aitube_admin의 권한(GRANT)이 들어 있지만 역할 자체는 없다(클러스터 객체). 먼저 만들어야 복원된다
# (infra/README.md 「DB 직접 접속」. 운영에 아직 이 계정이 없어도 만들어 두는 것은 무해하다)
docker exec "$name" psql -X -q -v ON_ERROR_STOP=1 -U aitube -d aitube -c 'CREATE ROLE aitube_admin NOLOGIN'
echo "복원: pg_restore"
docker exec "$name" pg_restore -U aitube -d aitube --exit-on-error --single-transaction /restore/aitube.dump

echo "테이블별 행 수"
docker exec -i "$name" psql -X -q -v ON_ERROR_STOP=1 -U aitube -d aitube <<'SQL'
SELECT string_agg(
         format('SELECT %L AS "table", count(*) AS rows FROM %I.%I', n.nspname || '.' || c.relname, n.nspname, c.relname),
         ' UNION ALL ' ORDER BY n.nspname, c.relname
       ) || ' ORDER BY 1'
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p')
  AND NOT c.relispartition
  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
\gexec
SQL
echo "복원 점검 완료: $source"
