# embedder 이미지: multilingual-e5-small(int8 ONNX) 임베딩 서버(내부 전용, 호스트 포트 없음).
# 빌드 컨텍스트는 저장소 루트: docker build -f apps/embedder/Dockerfile -t aitube-embedder:local .
# 모델은 빌드 때 고정 revision·sha256으로 받아 이미지에 넣는다(받지 못하거나 sha256이 다르면 빌드 실패). 실행 중에는 받지 않는다.
# COPY는 빌드 입력만 허용 목록으로 둔다(컨텍스트에 섞인 로컬 파일이 레이어에 실리지 않게).
FROM node:26.14.0-slim AS manifests
# onnxruntime-node의 postinstall은 linux/x64에서 쓰지 않는 CUDA 라이브러리를 NuGet에서 받는다(CPU 바인딩은 패키지에 들어 있다).
# build·prod-deps 단계가 이 ENV를 물려받는다
ENV ONNXRUNTIME_NODE_INSTALL=skip
WORKDIR /app
# npm ci는 잠금 파일의 모든 워크스페이스 package.json을 요구한다
COPY package.json package-lock.json ./
COPY apps/admin/package.json apps/admin/
COPY apps/api/package.json apps/api/
COPY apps/embedder/package.json apps/embedder/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/contracts/package.json packages/contracts/
COPY packages/job-contracts/package.json packages/job-contracts/
COPY packages/web-shared/package.json packages/web-shared/

# manifest·받기 스크립트만 입력이라 소스가 바뀌어도 모델 층(약 135MB)은 캐시를 쓴다
FROM node:26.14.0-slim AS model
WORKDIR /fetch
COPY apps/embedder/model-manifest.json ./
COPY apps/embedder/scripts/fetch-model.mjs scripts/
RUN node scripts/fetch-model.mjs /models

FROM manifests AS build
RUN npm ci -w @aitube/embedder --include-workspace-root
COPY tsconfig.json ./
COPY apps/embedder/tsconfig.json apps/embedder/tsconfig.build.json apps/embedder/
COPY apps/embedder/src apps/embedder/src
RUN npm run -w @aitube/embedder build

FROM manifests AS prod-deps
ARG TARGETARCH
RUN npm ci --omit=dev -w @aitube/embedder
# onnxruntime-node는 모든 플랫폼의 네이티브 라이브러리를 담아 온다(약 290MB). 이 이미지의 linux/<arch>만 남긴다.
# onnxruntime-web은 브라우저 백엔드라 Node에서는 쓰지 않는다(transformers의 node 빌드는 onnxruntime-node를 쓴다)
RUN ort_arch=$([ "$TARGETARCH" = amd64 ] && echo x64 || echo "$TARGETARCH") \
  && ort_bin=node_modules/onnxruntime-node/bin/napi-v6 \
  && test -f "$ort_bin/linux/$ort_arch/onnxruntime_binding.node" \
  && find "$ort_bin" -mindepth 1 -maxdepth 1 ! -name linux -exec rm -rf {} + \
  && find "$ort_bin/linux" -mindepth 1 -maxdepth 1 ! -name "$ort_arch" -exec rm -rf {} + \
  && rm -rf node_modules/onnxruntime-web

FROM node:26.14.0-slim AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3300 EMBEDDER_MODEL_DIR=/models
WORKDIR /app
COPY --from=prod-deps /app/node_modules node_modules
COPY package.json ./
COPY apps/embedder/package.json apps/embedder/
COPY --from=build /app/apps/embedder/dist apps/embedder/dist
COPY --from=model /models /models
WORKDIR /app/apps/embedder
USER node
CMD ["node", "dist/main.js"]
