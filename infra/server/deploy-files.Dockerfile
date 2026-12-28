# 서버 파일 묶음(파일만 있는 이미지). 자동 배포가 이미지와 같은 커밋으로 만들어 GHCR(aitube-deploy-files:<태그>)에 올리고,
# 서버 배포 스크립트(aitube-deploy.sh)가 꺼내 /opt/aitube에 덮어쓴다. 빌드 컨텍스트는 infra/ 폴더다.
#   docker build -f infra/server/deploy-files.Dockerfile infra
FROM scratch
COPY compose.prod.yaml Caddyfile postgres/init/001-extensions.sql alloy/config.alloy /files/
COPY server/README.server.md /files/README.md
