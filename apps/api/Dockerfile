# api 이미지: ROLE=api(HTTP)·ROLE=jobs(relay·예약 실행기)를 같은 이미지로 띄우고,
# 마이그레이션도 같은 이미지에서 `node dist/cli.js db:migrate`로 적용한다.
# 빌드 컨텍스트는 저장소 루트: docker build -f apps/api/Dockerfile -t aitube-api:local .
# COPY는 빌드 입력만 허용 목록으로 둔다(컨텍스트에 섞인 로컬 파일이 레이어에 실리지 않게).
FROM node:26.14.0-slim AS manifests
WORKDIR /app
# npm ci는 잠금 파일의 모든 워크스페이스 package.json을 요구한다
COPY package.json package-lock.json ./
COPY apps/admin/package.json apps/admin/
COPY apps/embedder/package.json apps/embedder/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/contracts/package.json packages/contracts/
COPY packages/job-contracts/package.json packages/job-contracts/
COPY packages/web-shared/package.json packages/web-shared/

FROM manifests AS build
RUN npm ci -w @aitube/api -w @aitube/job-contracts -w @aitube/contracts --include-workspace-root
COPY tsconfig.json ./
COPY packages/contracts/src packages/contracts/src
COPY packages/job-contracts/tsconfig.json packages/job-contracts/tsconfig.build.json packages/job-contracts/
COPY packages/job-contracts/src packages/job-contracts/src
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/nest-cli.json apps/api/
COPY apps/api/src apps/api/src
COPY apps/api/drizzle apps/api/drizzle
# prebuild가 @aitube/job-contracts를 먼저 빌드한다
RUN npm run -w @aitube/api build

# 패키지 목록만으로 설치해 소스가 바뀌어도 이 단계는 캐시를 쓴다
FROM manifests AS prod-deps
RUN npm ci --omit=dev -w @aitube/api -w @aitube/job-contracts -w @aitube/contracts

FROM node:26.14.0-slim AS runtime
# 컨테이너 안 127.0.0.1(코드 기본값)은 밖에서 닿지 않아 모든 인터페이스에 연다. 포트 공개는 Compose가 정한다
ENV NODE_ENV=production HOST=0.0.0.0
WORKDIR /app
COPY --from=prod-deps /app/node_modules node_modules
COPY package.json ./
COPY packages/job-contracts/package.json packages/job-contracts/
COPY --from=build /app/packages/job-contracts/dist packages/job-contracts/dist
# @aitube/contracts는 타입 전용이라 런타임에는 package.json만 둔다(작업 공간 링크가 끊기지 않게)
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
# 마이그레이션 폴더는 dist 기준 상대 경로라 dist/와 drizzle/을 형제로 둔다
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/drizzle apps/api/drizzle
WORKDIR /app/apps/api
USER node
CMD ["node", "dist/main.js"]
