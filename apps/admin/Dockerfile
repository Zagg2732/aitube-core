# admin 이미지: 관리자 Next standalone 서버. 화면은 요청 때 렌더하므로 빌드는 API를 부르지 않는다.
# 빌드 컨텍스트는 저장소 루트: docker build -f apps/admin/Dockerfile -t aitube-admin:local .
# COPY는 빌드 입력만 허용 목록으로 둔다(컨텍스트에 섞인 로컬 파일이 레이어에 실리지 않게).
FROM node:26.14.0-slim AS build
ENV NEXT_TELEMETRY_DISABLED=1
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
# contracts가 job-contracts 타입(src, zod)을 import하므로 타입 검사에 함께 둔다(런타임 값 import 없음, 빌드 불필요)
RUN npm ci -w @aitube/admin -w @aitube/web-shared -w @aitube/contracts -w @aitube/job-contracts --include-workspace-root
COPY tsconfig.json ./
COPY packages/contracts/src packages/contracts/src
COPY packages/job-contracts/src packages/job-contracts/src
# 공용 웹 패키지는 소스(TS·TSX·CSS)를 그대로 export하고 Next가 함께 컴파일한다(transpilePackages). testing은 시험 전용이라 넣지 않는다
COPY packages/web-shared/src packages/web-shared/src
COPY apps/admin/tsconfig.json apps/admin/next.config.ts apps/admin/postcss.config.mjs apps/admin/
COPY apps/admin/scripts apps/admin/scripts
COPY apps/admin/src apps/admin/src
# postbuild가 .next/static을 standalone 안으로 복사한다(public 폴더를 만들면 위에 COPY를 더한다)
RUN npm run -w @aitube/admin build

FROM node:26.14.0-slim AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
# standalone은 워크스페이스 루트 기준이라 서버가 apps/admin/server.js에 있다
COPY --from=build --chown=node:node /app/apps/admin/.next/standalone ./
USER node
CMD ["node", "apps/admin/server.js"]
