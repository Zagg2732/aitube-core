# apps/embedder 작업 지침

검색(M3)용 임베딩 서버다. 운영 Compose 내부 네트워크에서만 api가 `http://embedder:3300`으로 부른다(호스트 포트 없음). 구조·설정·오류·로그·시험은 [`docs/standards/backend-structure.md`](../../docs/standards/backend-structure.md)의 해당 규칙을 따르고, 코드 스타일은 [`docs/standards/code-style.md`](../../docs/standards/code-style.md)를 따른다. Nest 없이 `node:http` 하나로 띄운다(라우트 3개).

## 구조

- `src/main.ts`(진입점·종료 신호), `src/app.ts`(서버 조립·접근 로그)
- `src/common/config/embedder-config.ts`: `process.env`를 읽는 유일한 곳. `HOST`(기본 127.0.0.1, 이미지 0.0.0.0), `PORT`(기본 3300), `EMBEDDER_MODEL_DIR`(필수, 절대 경로)
- `src/common/logging/log-format.ts`: api·worker와 같은 한 줄 JSON(`service.name` `aitube-embedder`). 요청 텍스트는 로그에 싣지 않는다
- `src/modules/embedding/`: `embedding.controller.ts`(경로·본문 검증·상태 코드), `embedding.service.ts`(접두사·토큰 한도·직렬 추론), `client/embedding-model.client.ts`(`@huggingface/transformers` 유일 사용처), `domain/embedding-limits.ts`(모델과 무관한 요청 한도)

## 모델 설정 (한 곳)

`model-manifest.json`이 모델 이름·revision·dtype·차원·pooling·정규화·질의/문서 접두사·토큰 한도·파일 sha256의 유일한 위치다. `scripts/fetch-model.mjs`가 이 파일대로 받아 sha256을 확인하고 모델 루트에 복사하며, 서버는 모델 루트의 그 복사본을 읽는다(응답의 `model`·`dimensions`도 여기서 나온다). 실행 중에는 원격에서 받지 않는다(`env.allowRemoteModels = false`).

**모델 교체 시**: ① `model-manifest.json`을 바꾸고(파일 sha256은 Hugging Face tree API의 LFS oid 또는 받은 파일의 `shasum -a 256`), ② 시험의 384차원 단정을 새 차원으로, ③ 소비 쪽 벡터 열 차원과 재색인(응답 `model` 값으로 구분), ④ dtype이 `q8`가 아니면 `ModelSettings.dtype` 타입을 넓힌다. 메모리 측정을 다시 하고 `infra/compose.prod.yaml`의 `mem_limit`을 맞춘다.

## API

| 경로             | 요청                                              | 응답                                                                                  |
| ---------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `POST /embed`    | `{ kind: "query" \| "passage", texts: string[] }` | 200 `{ model, dimensions, items: [{ tokens, embedding }] }`(mean pooling + L2 정규화) |
| `POST /tokenize` | 같음                                              | 200 `{ items: [{ tokens }] }`(임베딩 없음, 한도 판정 없음)                            |
| `GET /health`    |                                                   | 모델 로드 뒤 200 `{ status: "ok" }`, 그 전 503                                        |

- 접두사(`query: `·`passage: `)는 서버가 붙인다. `tokens`는 접두사와 특수 토큰(`<s>`·`</s>`)을 포함한 수다.
- 400 `invalid-request`: JSON 아님, kind가 다름, texts가 1~32개 문자열 배열이 아님, 공백뿐이거나 8192자를 넘는 텍스트(메시지에 항목 index)
- 413: 본문 2MiB 초과
- 422 `token-limit-exceeded` `{ index, tokens, limit }`: 질의 256·문서 480토큰을 넘는 첫 항목. **자르지 않는다**
- 503 `model-loading`(로드 전)·`busy`(실행 중 1개를 포함해 추론 요청이 이미 8개, 즉 실행 1 + 대기 7), `retry-after: 5`

## 한도와 근거

- **토큰 상한 256/480**: 스펙(무절단). 모델 위치 한도 512 안쪽이다.
- **개수 32**: 청킹(S-2)이 영상 하나를 몇 번에 보내게 하는 크기다. 추론은 한 텍스트씩 돌므로 메모리 최고치는 개수와 무관하고, 32×480토큰 요청 하나가 약 2.5~3초 걸린다.
- **글자 8192**: 토큰화 전에 큰 입력을 막는다. 이 토크나이저는 한국어·영어 모두 토큰당 평균 몇 글자라 480토큰 문서보다 훨씬 크다.
- **본문 2MiB**: 32개 × 8192자 × UTF-8 최대 4바이트(약 1MiB)에 JSON 여유를 더한 값이다.
- **추론 요청 총 8(실행 1 + 대기 7)**: 추론을 겹치면 메모리 최고치가 겹친다. 대기 7 × 최대 약 3초(약 21초)를 넘기면 호출자가 다시 보내는 편이 낫다.

## 측정 (로컬 arm64 컨테이너, `--cpus 2`, 2026-12-23)

| 항목                                       | 값                                                                                                             |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| 이미지 크기                                | 697MB(arm64). 모델 135MB, node_modules 77MB(onnxruntime-node 대상 arch만, onnxruntime-web 제거), 나머지 베이스 |
| 모델 로드                                  | 약 0.85초                                                                                                      |
| 유휴 cgroup 메모리                         | 약 430~480MiB(기동 직후. 토크나이저 약 195MiB + ONNX 세션 약 145MiB + 기동 잔여물)                             |
| 32×480토큰 요청 최고(한 개씩 추론, 힙 192) | cgroup 약 464MiB(측정 프로세스 약 45MiB 포함) → embedder 약 420MiB, 512m 한도 통과, 448m은 실패                |
| 같은 요청을 한 번에 배치 추론하면          | RSS 약 1078MiB, 6.5~7초(그래서 한 개씩 돈다. 2·4·8개 묶음도 한 개씩보다 느리고 크다)                           |
| 32×480토큰 요청 소요                       | 약 2.5~3.3초                                                                                                   |
| 질의 1건 지연                              | p50 약 3ms, p95 약 4~12ms                                                                                      |

## 명령 (저장소 루트)

```sh
npm run verify:embedder                          # lint·typecheck·build·test(pretest가 모델을 받는다)
npm run -w @aitube/embedder model:fetch          # 모델을 apps/embedder/models/에 받기(있고 sha256이 맞으면 건너뜀)
npm run -w @aitube/embedder start:local          # 로컬 서버 127.0.0.1:3300(모델 받기·빌드 후)
docker build -f apps/embedder/Dockerfile -t aitube-embedder:local .
```

시험은 `test/http/`에 두고 실제 모델로 돈다(합성 텍스트). 로컬 개발 Compose(`infra/compose.yaml`)에는 넣지 않는다: 그 파일은 공개 이미지의 인프라(Postgres·Redis·Mongo)만 띄우고 앱은 npm으로 돌리기 때문이다.
