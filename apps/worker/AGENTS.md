# apps/worker 작업 지침

워커(`@aitube/worker`)는 호스트에서 도는 감독 프로세스다. HTTP 없이 Nest 애플리케이션 컨텍스트로 뜬다. 구조·DI·설정·테스트 규칙은 api와 같다. [`apps/api/AGENTS.md`](../api/AGENTS.md), 정본 [`docs/standards/backend-structure.md`](../../docs/standards/backend-structure.md), 검수 게이트 [`docs/standards/backend-review-checklist.md`](../../docs/standards/backend-review-checklist.md)를 따른다.

api와 다른 점은 정본 §12에 있다. 요약하면 다음과 같다.

- `src` 루트에는 `main.ts`와 `app.module.ts`(`WorkerAppModule`)만 둔다. ROLE과 CLI는 없다.
- 설정은 `src/common/config/`에서만 읽는다. 비밀은 저장소 밖 env 파일에 둔다(`WORKER_ENV_FILE`, 기본 `~/.config/aitube-worker/env`, 권한 0600 이하. Windows는 권한 비트 검사 없이 사용자가 `icacls`로 ACL을 확인·제한한다). 토큰과 Redis 비밀번호는 로그·오류에 싣지 않는다.
- 로그는 api와 같은 stdout 한 줄 JSON(pino, `service.name` `aitube-worker`, 형식은 `src/common/logging/` 한 곳)이고 잡 자식 프로세스도 같은 형식을 쓴다([구조 정본 §6.1](../../docs/standards/backend-structure.md#61-로그)).
- DB에 접근하지 않는다. 상태는 api 내부 API(claim·heartbeat·complete·fail)를 거친다.
- 가독성·선언 순서·코드 안 명명은 [`docs/standards/code-style.md`](../../docs/standards/code-style.md)를 따른다.
- 테스트는 `test/unit`, `test/queue`(실제 Redis 큐 시험, `npm run verify:queue`로만 실행), `test/engine`(실제 도구 엔진 시험, 아래 수동 명령으로만 실행)에 둔다. env 파일은 임시 디렉터리에만 만들고, 실제 `~/.config/aitube-worker`는 만들거나 고치지 않는다.
- 큐 소비는 BullMQ 잡을 failed로 끝내지 않는다(ACK 또는 미룸). claim 결과별 처리는 정본 §12의 표를 따른다. claim 410 `failed`(잡당 claim 3회 상한 도달·이미 FAILED)는 ACK한다.
- 잡은 자식 프로세스(새 프로세스 그룹)에서 실행한다. heartbeat·deadline·트리 종료(유예 → 5초 → 강제. macOS SIGTERM·SIGKILL 그룹 신호, Windows `taskkill /T`·`/T /F`, 분기는 `client/process-tree-kill.ts` 한 곳) 규칙은 정본 §12의 **잡 실행**을 따른다. 감독 시험의 자식은 `test/fixtures`의 fixture이고, 시험 뒤 자식·손자 프로세스를 남기지 않는다.
- 잡마다 `WORKER_SCRATCH_ROOT` 아래 작업 폴더(`g<세대>-e<lease_epoch>-<jobHash>`, 0700)를 만들어 자식 cwd로 주고 잡 처리가 끝나면 지운다. 기동 때는 이름 형식이 맞는 남은 폴더만 지운다(정본 §12).
- 자식에는 IPC로 `{ kind, params, input(요약·분류 잡), videoId, jobKey, outputDir, whisperModelsDir, audioCacheDir, summaryContextLength }`만 보내고(lease·워커 토큰 없음), 환경은 `PATH`·`HOME`·`TMPDIR`·`LANG`(Windows는 `PATH`·`SYSTEMROOT`·`USERPROFILE`·`TEMP`·`TMP`)만 넘긴다. 자식이 돌려준 결과로 부모가 digest를 계산해 complete를 보내고, 200(영수증)일 때만 BullMQ 잡을 ACK한다. 자식은 실패하면 `{ failure: { kind, stage } }`(kind·단계만, 메시지·도구 args·stderr 없음)를 보내고 0이 아닌 코드로 끝난다. kind가 영구 실패(계약 `PERMANENT_FAILURE_KINDS`: `video-unavailable`·`live-stream`·`invalid-input`·`unsupported-job`)면 부모가 fail을 보내고 200일 때만 ACK한다. 그 밖의 실패와 fail 비200은 미룬다(지수 백오프 없이 `WORKER_RETRY_DELAY_MS` + 지터, 시도 상한에서 api가 끝낸다). 자식은 결과보다 먼저 진행 메시지 `{ progress }`(단계 시작·25% 경계·요약·분류 요청 순번·오디오 캐시 적중 여부)를 보내고 부모 Logger가 잡 라벨과 함께 한 줄씩 남긴다(형식은 정본 §12).
- 워커 전체 YouTube 다운로드는 동시 1건이다: 캐시 미적중으로 yt-dlp를 부르는 구간(`fetchVideoInfo` → `downloadAudio`)만 Redis 슬롯(`aitube:worker:download-slot`, 만료 30초, 잡은 동안 갱신) 안에서 돈다. 다운로드가 끝나 놓으면 키를 지우지 않고 60초 간격 동안 남겨, 앞 다운로드가 끝난 시점부터 60초 동안 어느 워커도 다음 다운로드를 시작하지 못한다(연속 다운로드 봇 판정 방지. 워커가 죽거나 해제가 실패해 만료로 풀릴 때는 간격을 보장하지 않는다). 자식은 Redis에 붙지 않고 IPC로 부모에 요청한다. 못 잡으면 1초 간격으로 다시 시도하고(대기 로그는 처음 한 번) 자식이 끝나면(deadline·종료 신호 포함) 멈춘다(정본 §12 **다운로드 슬롯**).
- 오디오 파일 캐시(`WORKER_AUDIO_CACHE_DIR`, 선택, 기본 macOS `~/Library/Caches/aitube-worker/audio`, Windows `%LOCALAPPDATA%\aitube-worker\audio`): 전사 잡에서 `yt-dlp`가 받은 원본 오디오 파일(확장자 그대로)과 영상 정보(`info.json`)를 `<WORKER_AUDIO_CACHE_DIR>/<videoId>/`에 로컬 보존한다(wav 변환본은 저장하지 않음). 캐시에 둘 다 있으면 `yt-dlp`를 부르지 않고 작업 폴더로 복사해 재전사·재시도 시 반복 다운로드를 막고 원본 확인에 쓴다. 절대 경로만 허용하며 `WORKER_SCRATCH_ROOT`와 같거나 그 안은 기동 정리에 지워지므로 거부한다. 자동 삭제·용량 상한은 없으므로 지우려면 캐시 폴더(또는 개별 `<videoId>` 폴더)를 직접 비운다.
- 종료 신호(SIGTERM·SIGINT, Windows는 콘솔 Ctrl+C = SIGINT만)를 받으면 실행 중 자식 트리를 deadline과 같은 절차(유예 → 5초 → 강제)로 끝내고, complete 없이 잡을 미룬 뒤 코드 0으로 끝난다.
- 자식은 yt2script로 실제 다운로드·전사(transcribe 잡, whisper `large-v3`만, `WORKER_WHISPER_MODELS_DIR` 필수: 절대 경로, `ggml-large-v3.bin`이 있는 폴더)와 요약(summarize 잡, claim 응답의 제목·전사 세그먼트로 yt2script `summarize`, 모델 = `params.summaryModel`, Ollama 기본 주소, `WORKER_SUMMARY_CONTEXT_LENGTH` 필수: 양의 정수, 형식 재요청 2회)를 실행한다. 분류(classify 잡)는 claim 응답의 실행 입력과 관리자 예시를 받아 같은 Ollama 주소에서 JSON 스키마 응답을 요청한다. 형식이 틀리면 최초 요청을 포함해 최대 3회 시도한다. 운영 코드에 가짜·합성 결과 실행기를 두지 않는다(시험은 fixture 자식으로 진입점을 바꾼다). 다른 whisper 모델은 `unsupported-job`(영구 실패), yt2script 실패는 그 `kind`로 비0 종료이고 실패 로그는 `kind`·`stage`만 싣는다(제목·전사 문장·프롬프트 없음). `tool-missing`(도구·모델 파일 없음)도 일반 실패라 미뤄지고 시도 상한에 포함된다. FAILED 잡을 다시 돌리려면 api CLI `jobs:retry <jobKey>`를 쓴다. 실행기는 Ollama 모델을 내리지 않는다(정본 §12).
- 외부 감시 생존 신호(`WORKER_HEARTBEAT_URL`, 선택, 비면 끔): 사용자 정보 없는 `https://` 주소(Better Stack heartbeat, 비밀이라 env 파일에만 두고 로그에 싣지 않는다)로 기동 직후 한 번, 그 뒤 60초마다 GET한다. "워커 프로세스가 살아 있다"만 뜻하는 신호이고 api·Redis 연결이나 잡 진행과는 별개다. 실패는 잡에 영향이 없고 상태가 바뀔 때만 한 줄 남긴다(정본 §12 **생존 신호**).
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
2. env 파일: `~/.config/aitube-worker/env`에 `AITUBE_API_URL`·`WORKER_TOKEN`·`REDIS_URL`·`WORKER_SCRATCH_ROOT`·`WORKER_WHISPER_MODELS_DIR`·`WORKER_SUMMARY_CONTEXT_LENGTH`(예: 98304) 등을 두고 `chmod 600` (선택: `WORKER_AUDIO_CACHE_DIR`, 기본 `~/Library/Caches/aitube-worker/audio`. `WORKER_HEARTBEAT_URL`, 외부 감시 heartbeat 주소)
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

## Windows PC 수동 실행 (설치·실행은 사용자만)

같은 워커 코드를 Windows PC에서 띄우면 켜진 워커끼리 큐의 잡을 나눠 가진다. PC를 끄면 실행 중이던 잡은 lease 만료 뒤 다른 워커가 이어받는다. 서비스 자동 시작은 범위 밖이고, 명령은 PowerShell 기준이다.

1. 도구 확인(PATH): `node --version`(루트 `package.json` `engines.node` 범위), `yt-dlp --version`, `ffmpeg -version`, `whisper-cli --help`, `ollama list`(요약 모델이 있어야 함). `where.exe yt-dlp`처럼 각 도구가 PATH의 `.exe`로 잡혀야 한다(자식은 `.cmd`·`.bat` 래퍼를 찾지 못한다).
2. 빌드(저장소 루트): `npm ci`(yt2script가 GitHub 의존성이라 `git`이 PATH에 있어야 한다) 후 `npm run -w @aitube/worker build`
3. 워커 등록: **운영**은 서버 api 컨테이너에서 등록한다([`infra/README.md`](../../infra/README.md) 「운영 워커 연결」 1단계). **로컬 개발 스택**은 Mac에서 `npm run -w @aitube/api build` 후 `node --env-file-if-exists=.env.local apps/api/dist/cli.js worker:register <워커ID>`(예: `pc-win`). 출력된 토큰은 한 번만 보이므로 PC env 파일의 `WORKER_TOKEN`에 옮긴다. 기기마다 다른 워커 ID를 쓴다.
4. Tailscale 연결 — **로컬 개발 스택용**(Mac에서 띄운 로컬 Redis·api에 PC를 붙일 때만). 운영은 이 단계를 하지 않고 서버 tailnet 주소로 붙는다([`infra/README.md`](../../infra/README.md) 「운영 워커 연결」). Redis·api는 `127.0.0.1` 바인딩을 그대로 두고 tailnet에만 전달한다.

   ```sh
   tailscale serve --bg --tcp 6379 tcp://127.0.0.1:6379
   tailscale serve --bg --tcp 3001 tcp://127.0.0.1:3001
   tailscale serve status        # 전달 확인
   tailscale ip -4               # Mac의 tailnet 주소(또는 MagicDNS 이름)
   ```

   `--tcp`·`--bg`·`status`·`reset`은 Tailscale CLI 도움말(`tailscale serve --help`)로 확인했다. 대상 형식 `tcp://127.0.0.1:<포트>`는 Tailscale 문서 예시(`tcp://localhost:22`) 형식이다. 끌 때는 `tailscale serve reset`(이 기기의 serve 설정 전부 삭제)을 쓴다. 포트 하나만 끄는 `tailscale serve --tcp 6379 off`는 확인 필요. 로컬 개발 Redis에는 비밀번호가 없어 이 전달을 켜 둔 동안 tailnet 기기 누구나 닿는다(쓰지 않을 때는 끈다). 운영 Redis는 비밀번호가 있다.
5. env 파일: `%USERPROFILE%\.config\aitube-worker\env`(기본 위치)에 다음을 둔다. 경로는 모두 절대 경로다. 워커는 Windows에서 권한을 자동 검사하지 않으므로(권한 비트 없음) 실제 ACL을 직접 확인해 워커 실행 계정·SYSTEM·Administrators만 남긴다. 실제 권한은 상속과 파일의 명시 권한에 따르므로, 기존 파일을 다시 쓰거나 `WORKER_ENV_FILE`로 프로필 밖(공유 폴더 등)에 두면 다른 계정이 토큰을 읽을 수 있다. 가장 단순한 순서는 **토큰을 넣기 전 빈 파일에 ACL부터 적용**하고, 세 주체만 남은 것을 확인한 뒤 내용을 쓰는 것이다. 파일이 이미 있으면 새로 만들지 않고 내용을 그대로 둔 채 아래의 ACL 적용·조회·제거부터 한다. `WORKER_ENV_FILE`을 쓰면 `$envFile`을 그 실제 경로로 바꿔 같은 절차를 한다.

   ```powershell
   $envFile = "$env:USERPROFILE\.config\aitube-worker\env"   # WORKER_ENV_FILE을 쓰면 그 경로
   New-Item -ItemType Directory -Force (Split-Path $envFile) | Out-Null   # 폴더만(이미 있으면 그대로)
   if (-not (Test-Path $envFile)) { New-Item -ItemType File $envFile | Out-Null }   # 없을 때만 빈 파일(기존 파일은 내용 보존)
   # 상속을 끊고 워커 실행 계정·SYSTEM(*S-1-5-18)·Administrators(*S-1-5-32-544)에만 권한을 준다
   icacls $envFile /inheritance:r /grant:r "${env:USERNAME}:F" "*S-1-5-18:F" "*S-1-5-32-544:F"
   icacls $envFile                       # 결과 확인
   # 세 주체 밖의 명시 권한이 남아 있으면 주체마다 지우고 다시 확인한다(예: Users, Everyone)
   icacls $envFile /remove "<주체>"
   icacls $envFile                       # 세 주체만 남은 것을 확인한 뒤에 아래 내용(토큰)을 기록한다
   ```

   운영(서버에 붙을 때):

   ```text
   AITUBE_API_URL=http://<server-tailnet-ip>:3001/
   REDIS_URL=redis://:<redis-password>@<server-tailnet-ip>:6379
   WORKER_TOKEN=<3에서 서버에 등록해 받은 토큰>
   WORKER_SCRATCH_ROOT=C:\aitube-worker\scratch
   WORKER_WHISPER_MODELS_DIR=C:\<ggml-large-v3.bin이 있는 폴더>
   WORKER_SUMMARY_CONTEXT_LENGTH=98304
   ```

   로컬 개발(4의 Mac 전달에 붙을 때)은 주소만 `http://<Mac의 tailnet 주소>:3001/`·`redis://<Mac의 tailnet 주소>:6379`(비밀번호 없음)로, 토큰은 로컬 DB에서 등록한 것으로 바꾼다. 두 용도를 한 PC에서 오가면 파일을 따로 두고 `WORKER_ENV_FILE`로 고른다(위 ACL 절차는 파일마다). Redis 비밀번호의 URL 예약 문자 인코딩은 [`infra/README.md`](../../infra/README.md) 「운영 워커 연결」 6단계.

   선택: `WORKER_AUDIO_CACHE_DIR`(기본 `%LOCALAPPDATA%\aitube-worker\audio`), `WORKER_HEARTBEAT_URL`(외부 감시 heartbeat 주소. PC는 원할 때만 켜므로 상시 감시용 heartbeat를 Mac과 같이 쓰지 않는다).
6. 실행(저장소 루트): `node apps\worker\dist\main.js`. `npm start`는 빌드를 다시 하고 Ctrl+C 때 npm이 "일괄 작업을 끝내시겠습니까" 확인을 끼워 넣으므로 쓰지 않는다. 로그는 이 콘솔에 나온다(파일로 남기려면 `node apps\worker\dist\main.js *> worker.log`).
7. 종료: 콘솔에서 Ctrl+C(SIGINT). 실행 중 잡의 자식 트리를 `taskkill /T`(유예 5초 뒤 `/F`)로 끝내고 잡을 미룬 뒤 코드 0으로 끝난다. 콘솔 창을 바로 닫으면 이 정리를 거치지 않아 자식이 끝날 때까지 남을 수 있다(잡은 lease 만료 뒤 다른 워커가 다시 처리한다).
