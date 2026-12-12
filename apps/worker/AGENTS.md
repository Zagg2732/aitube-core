# apps/worker 작업 지침

워커(`@aitube/worker`)는 호스트에서 도는 감독 프로세스다. HTTP 없이 Nest 애플리케이션 컨텍스트로 뜬다. 구조·DI·설정·테스트 규칙은 api와 같다. [`apps/api/AGENTS.md`](../api/AGENTS.md), 정본 [`docs/standards/backend-structure.md`](../../docs/standards/backend-structure.md), 검수 게이트 [`docs/standards/backend-review-checklist.md`](../../docs/standards/backend-review-checklist.md)를 따른다.

api와 다른 점은 정본 §12에 있다. 요약하면 다음과 같다.

- `src` 루트에는 `main.ts`와 `app.module.ts`(`WorkerAppModule`)만 둔다. ROLE과 CLI는 없다.
- 설정은 `src/common/config/`에서만 읽는다. 비밀은 저장소 밖 env 파일에 둔다(`WORKER_ENV_FILE`, 기본 `~/.config/aitube-worker/env`, 권한 0600 이하). 토큰과 Redis 비밀번호는 로그·오류에 싣지 않는다.
- DB에 접근하지 않는다. 상태는 api 내부 API(claim·heartbeat·complete·fail)를 거친다.
- 가독성·선언 순서·코드 안 명명은 [`docs/standards/code-style.md`](../../docs/standards/code-style.md)를 따른다.
- 테스트는 `test/unit`, `test/queue`(실제 Redis 큐 시험, `npm run verify:queue`로만 실행), `test/engine`(실제 도구 엔진 시험, 아래 수동 명령으로만 실행)에 둔다. env 파일은 임시 디렉터리에만 만들고, 실제 `~/.config/aitube-worker`는 만들거나 고치지 않는다.
- 큐 소비는 BullMQ 잡을 failed로 끝내지 않는다(ACK 또는 미룸). claim 결과별 처리는 정본 §12의 표를 따른다. claim 410 `failed`(잡당 claim 3회 상한 도달·이미 FAILED)는 ACK한다.
- 잡은 자식 프로세스(새 프로세스 그룹)에서 실행한다. heartbeat·deadline·그룹 종료(SIGTERM → 5초 → SIGKILL) 규칙은 정본 §12의 **잡 실행**을 따른다. 감독 시험의 자식은 `test/fixtures`의 fixture이고, 시험 뒤 자식·손자 프로세스를 남기지 않는다.
- 잡마다 `WORKER_SCRATCH_ROOT` 아래 작업 폴더(`g<세대>-e<lease_epoch>-<jobHash>`, 0700)를 만들어 자식 cwd로 주고 잡 처리가 끝나면 지운다. 기동 때는 이름 형식이 맞는 남은 폴더만 지운다(정본 §12).
- 자식에는 IPC로 `{ kind, params, input(요약 잡만), videoId, jobKey, outputDir, whisperModelsDir, audioCacheDir, summaryContextLength }`만 보내고(lease·워커 토큰 없음), 환경은 `PATH`·`HOME`·`TMPDIR`·`LANG`만 넘긴다. 자식이 돌려준 결과로 부모가 digest를 계산해 complete를 보내고, 200(영수증)일 때만 BullMQ 잡을 ACK한다. 자식은 실패하면 `{ failure: { kind, stage } }`(kind·단계만, 메시지·도구 args·stderr 없음)를 보내고 0이 아닌 코드로 끝난다. kind가 영구 실패(계약 `PERMANENT_FAILURE_KINDS`: `video-unavailable`·`live-stream`·`invalid-input`·`unsupported-job`)면 부모가 fail을 보내고 200일 때만 ACK한다. 그 밖의 실패와 fail 비200은 미룬다(지수 백오프 없이 `WORKER_RETRY_DELAY_MS` + 지터, 시도 상한에서 api가 끝낸다). 자식은 결과보다 먼저 진행 메시지 `{ progress }`(단계 시작·25% 경계·요약 요청 순번·오디오 캐시 적중 여부)를 보내고 부모 Logger가 잡 라벨과 함께 한 줄씩 남긴다(형식은 정본 §12).
- 오디오 파일 캐시(`WORKER_AUDIO_CACHE_DIR`, 선택, 기본 `~/Library/Caches/aitube-worker/audio`): 전사 잡에서 `yt-dlp`가 받은 원본 오디오 파일(확장자 그대로)과 영상 정보(`info.json`)를 `<WORKER_AUDIO_CACHE_DIR>/<videoId>/`에 로컬 보존한다(wav 변환본은 저장하지 않음). 캐시에 둘 다 있으면 `yt-dlp`를 부르지 않고 작업 폴더로 복사해 재전사·재시도 시 반복 다운로드를 막고 원본 확인에 쓴다. 절대 경로만 허용하며 `WORKER_SCRATCH_ROOT`와 같거나 그 안은 기동 정리에 지워지므로 거부한다. 자동 삭제·용량 상한은 없으므로 지우려면 캐시 폴더(또는 개별 `<videoId>` 폴더)를 직접 비운다.
- 종료 신호(SIGTERM·SIGINT)를 받으면 실행 중 자식 트리를 deadline과 같은 절차(SIGTERM → 5초 → SIGKILL)로 끝내고, complete 없이 잡을 미룬 뒤 코드 0으로 끝난다.
- 자식 실행기는 yt2script 하나다: 실제 다운로드·전사(transcribe 잡, whisper `large-v3`만, `WORKER_WHISPER_MODELS_DIR` 필수: 절대 경로, `ggml-large-v3.bin`이 있는 폴더)와 요약(summarize 잡, claim 응답의 제목·전사 세그먼트로 yt2script `summarize`, 모델 = `params.summaryModel`, Ollama 기본 주소, `WORKER_SUMMARY_CONTEXT_LENGTH` 필수: 양의 정수, 형식 재요청 2회)이다. 운영 코드에 가짜·합성 결과 실행기를 두지 않는다(시험은 fixture 자식으로 진입점을 바꾼다). 다른 whisper 모델은 `unsupported-job`(영구 실패), yt2script 실패는 그 `kind`로 비0 종료이고 실패 로그는 `kind`·`stage`만 싣는다(제목·전사 문장·프롬프트 없음). `tool-missing`(도구·모델 파일 없음)도 일반 실패라 미뤄지고 시도 상한에 포함된다. FAILED 잡을 다시 돌리려면 api CLI `jobs:retry <jobKey>`를 쓴다. 실행기는 Ollama 모델을 내리지 않는다(정본 §12).
- yt2script 실행기는 자식 PATH에서 `yt-dlp`·`ffmpeg`·`whisper-cli`를 찾는다. launchd 예시 plist의 `PATH`에는 Homebrew 폴더(`/opt/homebrew/bin`)가 이미 있다. 다른 위치에 설치했으면 그 폴더를 더한다.

## 명령 (저장소 루트)

```sh
npm run verify                      # worker typecheck·build·test 포함
npm run -w @aitube/worker test      # 빌드 후 worker 테스트(dist/main.js 신호 종료 포함)
npm run verify:queue                # 격리 Redis로 api·worker 큐 테스트(잔여 0 확인)
```

엔진 시험(수동, `verify`·`verify:queue`에 넣지 않음): 실제 `yt-dlp`·`ffmpeg`·`whisper-cli`(PATH)와 large-v3 모델 파일로 yt2script 실행기를 돌린다. 사용자가 지정한 시험용 쇼츠 2편을 실제로 내려받으므로 필요할 때만 실행한다. 모델 폴더 env가 없거나 도구·모델 파일이 없으면 건너뛴다(exit 0). 내려받은 오디오·전사 결과는 OS 임시 폴더에만 생기고 시험 뒤 지운다.

```sh
WORKER_WHISPER_MODELS_DIR=<ggml-large-v3.bin이 있는 절대 경로> npm run -w @aitube/worker test:engine
```

요약 엔진 시험만(YouTube 접속 없음, 이 기기의 Ollama에 `gemma4:12b`가 있어야 하고 없으면 건너뛴다. 모델 내려받기·설정 변경 없음):

```sh
npm run -w @aitube/worker test:engine -- test/engine/yt2script-summary.engine.test.ts
```

## launchd 상시 실행 (설치는 사용자만)

예시 [`launchd/local.aitube.worker.plist`](launchd/local.aitube.worker.plist)를 쓴다. Agent는 `launchctl`을 실행하거나 `~/Library/LaunchAgents`에 접근하지 않고, 예시를 고치면 `plutil -lint`로 형식만 확인한다.

1. 빌드: `npm run -w @aitube/worker build` (워커 코드를 바꾸면 다시 빌드하고 4의 재시작을 한다)
2. env 파일: `~/.config/aitube-worker/env`에 `AITUBE_API_URL`·`WORKER_TOKEN`·`REDIS_URL`·`WORKER_SCRATCH_ROOT`·`WORKER_WHISPER_MODELS_DIR`·`WORKER_SUMMARY_CONTEXT_LENGTH`(예: 98304) 등을 두고 `chmod 600` (선택: `WORKER_AUDIO_CACHE_DIR`, 기본 `~/Library/Caches/aitube-worker/audio`)
3. 설치: 예시를 `~/Library/LaunchAgents/local.aitube.worker.plist`로 복사하고 `/Users/YOU`·node 경로(`which node`)를 실제 절대 경로로 바꾼 뒤

   ```sh
   mkdir -p ~/Library/Logs/aitube-worker
   plutil -lint ~/Library/LaunchAgents/local.aitube.worker.plist
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.aitube.worker.plist
   ```

4. 재시작: `launchctl kickstart -k gui/$(id -u)/local.aitube.worker`
5. 상태·로그: `launchctl print gui/$(id -u)/local.aitube.worker`, `tail -f ~/Library/Logs/aitube-worker/worker.log`
6. 제거: `launchctl bootout gui/$(id -u)/local.aitube.worker` 뒤 plist 삭제

`KeepAlive`라 401(워커 토큰 폐기)로 끝나도 launchd 기본 간격(10초)으로 다시 뜬다. 토큰을 고칠 때까지 멈추려면 6을 한다.

절전 방지(전원 연결 중 잠자기 끔): `sudo pmset -c sleep 0`
