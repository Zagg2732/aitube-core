# infra/n8n — Mac 로컬 n8n (늦어도 되는 보고·전달)

- **무엇**: 이 Mac의 Docker에서 n8n 하나를 띄워, 늦게 가도 되는 보고·전달만 `#aitube-reports`(Slack) 한 채널로 보냅니다. 지금 흐름은 일일 운영 요약, 운영 점검 리마인더, 외부 도구 릴리스 소식, n8n 생존 heartbeat 4개입니다.
- **왜 n8n**: 문구·주기·대상이 자주 바뀌는 비긴급 보고를 코드 배포 없이 고치기 위해서입니다. 상태를 바꾸는 일은 NestJS가, 급한 경보는 Grafana Cloud·Better Stack이 맡습니다.
- **경계**: n8n은 DB·Redis·Mongo에 붙지 않고, 운영 비밀(DB·YouTube 키·Slack 봇 토큰·워커 토큰)을 갖지 않으며, 잡을 실행하지 않습니다. 우리 API는 일일 운영 요약 흐름만 부르고, 그 흐름의 운영 API 토큰(자격 증명)은 서버 `/ops/*`만 통과합니다(이벤트 임대·요약 조회·ack, 상태 변경은 전달 기록뿐).

## 파일

| 파일                           | 내용                                                                                           |
| ------------------------------ | ---------------------------------------------------------------------------------------------- |
| `compose.yaml`                 | n8n 컨테이너 1개: 버전 고정, `127.0.0.1:5678`, 서울 시간, 텔레메트리 끔, 실행 기록 7일 정리    |
| `n8n.env.example`              | 사용자가 `~/aitube-n8n/n8n.env`로 만드는 환경 파일 예시(Slack webhook·heartbeat·운영 API 주소) |
| `workflows/*.json`             | 가져오기 가능한 워크플로 4개(주소·토큰 없음, `$env` 이름만)                                    |
| `export-n8n-workflows.sh`      | 실행 중 n8n에서 워크플로를 내보내 `workflows/`에 정리·비밀 검사                                |
| `test-export-n8n-workflows.sh` | 위 스크립트 시험(가짜 JSON, docker·네트워크 없음)                                              |

저장소 밖(`AITUBE_N8N_HOME`, 기본 `~/aitube-n8n/`, 저장소에 넣지 않음):

```text
~/aitube-n8n/
├── n8n.env          # 비밀: Slack webhook·heartbeat 주소. 비밀 아닌 운영 API 주소도 여기(chmod 600)
├── encryption-key   # 비밀: n8n 암호화 키(chmod 600). 잃으면 저장된 자격 증명을 못 읽음
└── data/            # n8n 데이터(SQLite·설정), 컨테이너 /home/node/.n8n
```

## 설정 근거

| 설정                                                                                  | 값                         | 이유                                                                                                                                |
| ------------------------------------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 이미지                                                                                | `n8nio/n8n:3.7.6` + digest | 2026-12-24 stable. 태그는 다시 밀릴 수 있어 digest를 붙인다(설치 2)                                                                 |
| 포트                                                                                  | `127.0.0.1:5678:5678`      | UI는 이 Mac에서만. tailnet·LAN에 열지 않는다(같은 Mac의 워커와 ACL로 나눌 수 없음)                                                  |
| `GENERIC_TIMEZONE`·`TZ`                                                               | `Asia/Seoul`               | 앞은 Schedule 노드 기준(기본 `America/New_York`), 뒤는 컨테이너 시스템 시간. 워크플로 설정에도 `timezone`을 둔다                    |
| `N8N_DIAGNOSTICS_ENABLED`·`N8N_VERSION_NOTIFICATIONS_ENABLED`·`N8N_TEMPLATES_ENABLED` | `false`                    | 문서의 텔레메트리 opt-out 3개(기본 모두 `true`). 새 버전 확인은 릴리스 흐름이 대신한다                                              |
| `N8N_PERSONALIZATION_ENABLED`·`N8N_HIRING_BANNER_ENABLED`                             | `false`                    | 첫 실행 설문·배너 끔(기본 `true`)                                                                                                   |
| `N8N_PUBLIC_API_DISABLED`                                                             | `true`                     | n8n 공개 API를 쓰지 않는다(기본 `false`)                                                                                            |
| `EXECUTIONS_DATA_PRUNE`·`EXECUTIONS_DATA_MAX_AGE`·`EXECUTIONS_DATA_PRUNE_MAX_COUNT`   | `true`·`168`·`2000`        | 7일(단위는 시간, 기본 336) 또는 2,000건(기본 10,000)을 넘으면 지운다. heartbeat는 성공 실행을 아예 저장하지 않는다(워크플로 설정)   |
| `N8N_ENCRYPTION_KEY_FILE`                                                             | `/run/secrets/…`           | 키를 저장소 밖 파일로 명시해 백업·복구할 수 있게 한다(없으면 첫 실행 때 무작위 생성). `_FILE` 접미사로 환경 변수에 값을 두지 않는다 |
| `N8N_BLOCK_ENV_ACCESS_IN_NODE`                                                        | `false`                    | 아래 「비밀 두는 곳」(기본 `true`)                                                                                                  |
| `N8N_BLOCK_FILE_ACCESS_TO_N8N_FILES`·`N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS`          | `true`·`true`              | `.n8n` 폴더 파일 접근 차단, 설정 파일 0600. 둘 다 3.7.6 소스 기본 `true`를 명시한다(문서 표는 뒤 것을 `false`로 적음)               |
| `NODES_EXCLUDE`                                                                       | 셸·파일·SSH·Git 노드       | 기본 제외 2개(`executeCommand`·`localFileTrigger`)에 `readWriteFile`·`ssh`·`git`을 더한다. 흐름은 Schedule·Code·HTTP 노드만 쓴다    |
| `restart`                                                                             | `unless-stopped`           | 아래 「자동 시작」                                                                                                                  |

`N8N_RUNNERS_ENABLED`는 2.0부터 필요 없어(문서상 deprecated) 넣지 않았습니다. 컨테이너 healthcheck는 이미지 안 도구(wget·curl 유무)를 확인하지 못해 넣지 않았습니다. 생존은 heartbeat 흐름이 Better Stack으로 봅니다.

### 비밀 두는 곳

- Slack webhook·heartbeat 주소는 주소 자체가 비밀입니다. 그런데 n8n 변수(`$vars`)는 self-hosted Business·Enterprise 기능이라 무료 Community 판에는 없습니다. n8n 자격 증명에는 헤더·쿼리 값만 둘 수 있고 주소 전체는 둘 수 없습니다.
- 그래서 두 주소를 `~/aitube-n8n/n8n.env`의 환경 변수로 두고, 워크플로는 `{{ $env.AITUBE_N8N_SLACK_REPORTS_WEBHOOK_URL }}`처럼 **이름만** 씁니다. 워크플로 JSON에는 값이 들어가지 않습니다.
- 대가: `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`이면 워크플로(표현식·Code 노드)가 컨테이너 환경 변수를 모두 읽을 수 있습니다. 그래서 컨테이너 환경에는 이 두 주소, 비밀이 아닌 운영 API 주소(`AITUBE_N8N_OPS_API_URL`)와 비밀이 아닌 설정만 두고, 암호화 키는 `_FILE`로 파일에서 읽게 했습니다. 워크플로를 고칠 수 있는 사람은 소유자 계정 하나뿐입니다(UI는 이 Mac에서만 열림).
- 확인(3.7.6 소스, 검수): `_FILE`로 읽은 키는 설정 객체에만 들어가고 `process.env`에 다시 쓰이지 않습니다(`@n8n/config` `decorators.ts`). `$env`가 보여 주는 것은 `process.env`라서 키 원문은 보이지 않습니다. 보이는 비밀은 두 주소뿐이고, 그 밖에 비밀이 아닌 운영 API 주소가 보입니다(키 파일 경로 문자열도 보임).
- 조건: 워크플로를 고칠 수 있는 사람을 믿어야 합니다. 운영 비밀을 이 컨테이너 환경에 더하면 그만큼 `$env`로 읽히는 범위가 넓어집니다.
- **운영 API 토큰**(서버 `AUTOMATION_API_TOKEN`): `n8n.env`가 아니라 n8n **Header Auth 자격 증명**(암호화 저장)에 둡니다. 그래야 `$env`로 보이는 비밀이 두 주소로 유지됩니다. 내보내기 스크립트는 노드의 자격 증명 참조를 지우고, 리터럴 `Authorization` 헤더는 막습니다.
- 운영 API 주소는 서버 tailnet 주소라 공개 저장소에 둘 수 없어(내보내기 검사가 IPv4·`*.ts.net`을 막음) `n8n.env`에 둡니다. 알아도 토큰 없이는 `/ops/*`가 401이고, api 포트는 tailnet에만 열려 있습니다.

### 자동 시작

- 이 Mac은 Docker Desktop을 씁니다(`docker context ls`의 `desktop-linux`, colima·OrbStack 없음). 확인 당시 Docker Desktop 설정의 `AutoStart`는 꺼져 있었습니다.
- 그래서 launchd를 따로 만들지 않습니다. Docker Desktop의 「Start Docker Desktop when you sign in to your computer」를 켜고 컨테이너는 `restart: unless-stopped`로 둡니다. 로그인 → Docker Desktop 시작 → 컨테이너 재시작 순서로 뜹니다. `docker compose stop`으로 멈춘 경우에는 다시 띄우지 않습니다.
- 한계: 로그인 전·잠자기·꺼짐 동안에는 돌지 않습니다(워커 LaunchAgent와 같은 조건). 이 동안 heartbeat가 끊겨 Better Stack이 알립니다. 리마인더·릴리스 흐름은 Schedule 노드 1.4의 「If Execution Is Missed: Run the Most Recent Missed Execution」(`misfirePolicy: coalesce_owner`, JSON에 들어 있음)으로 깨어난 뒤 가장 최근 1회를 보충합니다. heartbeat는 보충하지 않습니다(`skip`).

## 설치 (사용자, 1회)

명령은 저장소 루트에서 실행합니다. 전제: Docker Desktop, `jq`(macOS 15 이상 기본 포함, 없으면 `brew install jq`), `openssl`.
저장소 밖 폴더를 기본값(`~/aitube-n8n`)이 아닌 곳에 두려면 먼저 `export AITUBE_N8N_HOME=<폴더>`를 실행합니다. 이후 compose 명령도 같은 셸에서 실행합니다. 아래 명령은 그 값을 `N8N_HOME`으로 받아 씁니다.

```sh
N8N_HOME=${AITUBE_N8N_HOME:-$HOME/aitube-n8n}
```

1. **Docker Desktop 자동 시작**: Docker Desktop → Settings → General → 「Start Docker Desktop when you sign in to your computer」를 켭니다.
2. **이미지 받기와 digest 고정**:

   ```sh
   docker pull n8nio/n8n:3.7.6
   docker image inspect --format '{{index .RepoDigests 0}}' n8nio/n8n:3.7.6 | cut -d@ -f2   # sha256:…
   ```

   `compose.yaml`의 `image:`를 `n8nio/n8n:3.7.6@<위 값>`으로 바꾸고 커밋합니다. 위 값은 이미 `sha256:`으로 시작하므로 접두사를 한 번 더 붙이지 않습니다. digest는 공개 값이라 커밋해도 됩니다(`infra/compose.prod.yaml`의 alloy와 같은 방식).
3. **저장소 밖 폴더·키·환경 파일**:

   ```sh
   mkdir -p "$N8N_HOME/data" && chmod 700 "$N8N_HOME"
   ( umask 077 && set -C && openssl rand -hex 32 > "$N8N_HOME/encryption-key" )   # set -C: 있는 키를 덮어쓰지 않음
   ( umask 077 && cp -n infra/n8n/n8n.env.example "$N8N_HOME/n8n.env" )
   ```

   이 단계에서는 `n8n.env`의 두 값을 예시 자리표시 그대로 둡니다. 실제 값은 6에서 넣습니다.
4. **첫 실행**:

   ```sh
   docker compose -f infra/n8n/compose.yaml up -d
   docker compose -f infra/n8n/compose.yaml logs -f n8n   # "Editor is now accessible via" 나오면 Ctrl-C
   ```

   권한 오류가 나면 컨테이너의 `node` 사용자가 키 파일을 읽을 수 있는지와 `data/`에 쓸 수 있는지를 함께 봅니다. 예: `docker compose -f infra/n8n/compose.yaml run --rm --entrypoint sh n8n -c 'id; ls -ln /run/secrets /home/node/.n8n'`.
   - 키만 못 읽으면 `chmod 644 "$N8N_HOME/encryption-key"`로 바꿉니다. 상위 폴더가 700이라 Mac의 다른 계정은 여전히 못 읽습니다. 컨테이너 안에서는 누구나 읽을 수 있게 되지만, 이 컨테이너에는 n8n만 있습니다.
5. **계정**: `http://localhost:5678`에서 소유자 계정을 만들고, 개인 설정에서 2FA를 켭니다. 2FA 강제(전원)는 Enterprise 기능이지만 개인 2FA는 됩니다. 계정을 더 만들지 않습니다.
   - 「Your n8n server is configured to use a secure cookie」 안내가 나오면 `compose.yaml`에 `N8N_SECURE_COOKIE: "false"`를 더합니다. 루프백 전용이라 영향이 없습니다(기본 `true`, HTTPS에서만 쿠키 전송).
6. **비밀 값 넣기**:
   - Slack: https://api.slack.com/apps 에서 앱을 고르거나 만들고, Incoming Webhooks를 켠 뒤 `#aitube-reports` 채널용 webhook을 추가합니다.
   - Better Stack: https://uptime.betterstack.com/ → Heartbeats → 새 heartbeat `aitube n8n`(주기 1분 = 송신 간격, 유예 5분)을 만듭니다. 마지막 신호 뒤 약 6분이면 경보가 납니다.
   - 두 주소를 `$N8N_HOME/n8n.env`에 넣고 `docker compose -f infra/n8n/compose.yaml up -d`로 다시 만듭니다. 환경 파일은 컨테이너를 다시 만들어야 반영됩니다. 주소를 채팅·저장소·n8n 노드에 직접 쓰지 않습니다.
7. **워크플로 가져오기**: UI → Workflows → 오른쪽 위 메뉴 → Import from File에서 `infra/n8n/workflows/`의 파일을 하나씩 가져옵니다. `aitube-ops-daily-summary`는 아래 「일일 운영 요약 설치」를 따릅니다(이 단계에서는 가져오지 않아도 됨).
8. **놓친 실행 확인**: Schedule 노드는 1.4이고 JSON에 놓친 실행 정책이 들어 있습니다. 노드마다 Settings → 「If Execution Is Missed」를 확인합니다.
   - `aitube-ops-reminders`(2개)·`aitube-tool-releases`: 「Run the Most Recent Missed Execution」
   - `aitube-n8n-heartbeat`·`aitube-ops-daily-summary`: 「Don't Run Missed Executions」(운영 요약은 놓쳐도 서버 이벤트가 남아 다음 회차가 가져감)
   - 이 옵션은 durable scheduler(3.7.6 기본)에서 동작합니다.
9. **시험·활성화**:
   - 리마인더: 캔버스에서 「매주 월 10:00」과 「매월 1일 10:00」 Schedule 노드를 **각각** 실행합니다(노드 위 실행 버튼). Slack에 주간·월간 메시지가 하나씩 와야 합니다.
   - 릴리스: 수동 실행하면 "기준 버전 처음 기록" 메시지가 와야 합니다. 단, 수동 실행은 static data(본 태그)를 저장하지 않으므로, 활성 실행의 첫 회차도 기준만 다시 기록합니다.
   - 그 뒤 3개(운영 요약 제외)를 활성화(Publish)합니다. Better Stack에서 heartbeat가 Up인지 확인합니다.
10. **내보내기**: `infra/n8n/export-n8n-workflows.sh`를 실행합니다. 출력된 파일을 `git diff`로 보고 사람이 커밋합니다.

## 일일 운영 요약 설치 (사용자, 1회)

서버가 09·21시(서울)마다 직전 12시간 구간의 `daily_summary.ready` 이벤트를 원장에 남기고, 이 흐름이 5분마다 받아 Slack에 보냅니다. 위 「설치」 1~9를 마친 뒤에 합니다.

1. **서버 토큰**(서버에서, 값을 화면에 내지 않음): 토큰을 만들어 `.env.prod`에 넣고 api만 다시 만듭니다. 블록을 통째로 붙여 넣습니다(`set -euo pipefail`이라 한 줄이라도 실패하면 거기서 멈추고, api 재생성은 파일을 바꾼 뒤에만 합니다).
   - 파일이 없거나 이미 토큰 값이 있으면 아무것도 바꾸지 않고 멈춥니다(덮어쓰면 n8n 자격 증명도 바꿔야 함).
   - 토큰이 64자리 hex로 만들어졌을 때만 씁니다. `.env.prod.example`에서 복사한 빈 `AUTOMATION_API_TOKEN=` 줄은 지우고 새 줄 하나를 넣습니다. 마지막 줄에 줄바꿈이 없어도 기존 값과 붙지 않습니다(awk가 줄마다 줄바꿈을 붙임).
   - 새 내용은 같은 폴더의 임시 파일에 만들고, 키가 정확히 1개인지 확인한 뒤 원본의 소유자·그룹·권한(root 600)을 맞춰 `mv`로 한 번에 바꿉니다. 중간에 실패하면 원본은 그대로이고 임시 파일은 지워집니다(서버 Ubuntu의 GNU `chown`·`chmod --reference`).

   ```sh
   sudo bash -s <<'EOF'
   set -euo pipefail
   f=/opt/aitube/.env.prod
   test -f "$f"
   if grep -q '^AUTOMATION_API_TOKEN=.' "$f"; then
     echo "이미 토큰이 있습니다. 아무것도 바꾸지 않았습니다(api 재생성 없음)" >&2
     exit 1
   fi
   token=$(openssl rand -hex 32)
   [[ $token =~ ^[0-9a-f]{64}$ ]] || { echo "토큰을 만들지 못했습니다" >&2; exit 1; }
   tmp=$(mktemp "$f.XXXXXX")   # 같은 폴더: mv가 한 번에 바꾼다
   trap 'rm -f "$tmp"' EXIT
   awk '$0 != "AUTOMATION_API_TOKEN="' "$f" >"$tmp"
   printf 'AUTOMATION_API_TOKEN=%s\n' "$token" >>"$tmp"
   [[ $(grep -c '^AUTOMATION_API_TOKEN=' "$tmp") == 1 ]] || { echo "토큰 키가 정확히 1개가 아닙니다" >&2; exit 1; }
   chown --reference="$f" "$tmp"
   chmod --reference="$f" "$tmp"
   mv -f "$tmp" "$f"
   echo "토큰을 넣었습니다. api를 다시 만듭니다"
   docker compose -p aitube-prod -f /opt/aitube/compose.prod.yaml --env-file "$f" up -d --wait --no-deps api
   EOF
   ```

2. **주소**: `$N8N_HOME/n8n.env`의 `AITUBE_N8N_OPS_API_URL`에 서버 tailnet 주소의 api 주소(`http://<서버 tailnet 주소>:3001`, 끝 슬래시 없이, Mac 워커의 `AITUBE_API_URL`과 같은 서버)를 넣고 `docker compose -f infra/n8n/compose.yaml up -d`로 다시 만듭니다.
3. **컨테이너 안 연결 확인**: Docker Desktop 컨테이너에서 Mac의 Tailscale 경로로 서버에 닿는지는 아직 확인하지 않았습니다. 상태 코드만 출력합니다.

   ```sh
   docker exec aitube-n8n node -e "fetch(process.env.AITUBE_N8N_OPS_API_URL + '/health').then((r) => { console.log(r.status); process.exit(r.status === 200 ? 0 : 1) }, (e) => { console.error(e.cause?.code ?? e.name); process.exit(1) })"
   ```

   `200`이 아니면(종료 코드 1, 시간 초과·연결 거부 등) **여기서 멈추고 알려 주세요**. 다른 연결 방법을 따로 정해야 합니다.
4. **Header Auth 자격 증명**: 토큰을 화면에 내지 않고 Mac 클립보드로만 받습니다(`<서버>`는 서버에 들어가는 ssh 이름, 서버의 sudo가 비밀번호를 묻지 않아야 함).

   ```sh
   { printf 'Bearer '; ssh <서버> "sudo sed -n 's/^AUTOMATION_API_TOKEN=//p' /opt/aitube/.env.prod" | tr -d '\n'; } | pbcopy
   pbpaste | wc -c   # 71(Bearer 7자 + 토큰 64자)이어야 함. 값은 출력하지 않음
   ```

   UI → Credentials → Create → 「Header Auth」에서 이름 `aitube ops API`, Name `Authorization`, Value에 붙여 넣고 저장한 뒤 `pbcopy < /dev/null`로 클립보드를 비웁니다. 토큰을 채팅·저장소·n8n 노드·`n8n.env`에 쓰지 않습니다.
5. **가져오기·켜기**: `infra/n8n/workflows/aitube-ops-daily-summary.json`을 가져온 뒤 「이벤트 임대」·「요약 조회」·「ack」 세 노드에서 자격 증명 `aitube ops API`를 고릅니다(내보낸 JSON에는 자격 증명 참조가 없음). 「5분마다」의 놓친 실행 정책이 「Don't Run Missed Executions」인지 보고 활성화(Publish)합니다.
6. **쌓인 이벤트**: 서버에 이 흐름 전에 쌓인 요약 이벤트(하루 2건씩)가 첫 회차에 한꺼번에(한 번에 10건까지, 나머지는 5분마다) 옵니다. 각 메시지에 구간이 적혀 있습니다. 지난 구간은 대부분 잠정이 아닙니다.

동작:

- 「이벤트 임대」(`POST /ops/events/claim`, 10건까지) → 「이벤트 나누기」 → 이벤트마다 「요약 조회」(`GET /ops/summaries/:reportId`) → 「Slack 문장 만들기」 → Slack → 「ack」(`POST /ops/events/:id/ack`, 임대 토큰).
- 「요약 조회」·Slack·「ack」는 실패한 항목을 연결하지 않은 오류 출력으로 보내 그 이벤트만 멈춥니다(다른 이벤트는 계속). ack하지 않은 이벤트는 임대 5분이 지난 뒤 다음 회차에 다시 오고, 그때 제목에 「(재전송)」이 붙습니다. Slack까지 갔는데 ack만 실패했다면 같은 요약이 한 번 더 갑니다(최소 한 번 전달).
- 문장은 서버 값을 옮기기만 합니다(회차 판정·잠정 여부·숫자는 서버가 정함). 서버가 집계에 실패하면 요약 조회가 500이라 그 이벤트는 다음 회차에 다시 시도합니다.
- 성공 실행과 수동 실행은 저장하지 않습니다(5분마다 도는 흐름이 실행 기록 상한 2,000건을 채우지 않게). 「요약 조회」·Slack·「ack」의 항목별 실패는 오류 출력으로 처리되어 실행은 성공으로 끝나므로 역시 저장되지 않습니다. Slack의 「(재전송)」으로 알아봅니다.
- **오류 실행은 저장됩니다**(7일 또는 2,000건 정리 대상). 「이벤트 임대」 실패에는 임대 토큰이 없지만, 임대 뒤 「이벤트 나누기」·「Slack 문장 만들기」 같은 노드가 실패해 실행이 멈추면 그 실행 기록(임대 응답·문장 데이터)에 `leaseToken`이 남을 수 있습니다. 임대는 5분이지만 서버는 만료 뒤에도 다른 claim이 새로 임대하기 전까지 그 토큰의 ack를 받습니다. 다만 ack에는 Header Auth(운영 API 토큰)도 있어야 하므로, 임대 토큰만으로는 ack할 수 없습니다. 실행 기록을 볼 수 있는 사람은 소유자 계정뿐입니다(UI는 이 Mac에서만).

## 흐름

| 워크플로                   | 주기(서울)     | 하는 일                                                                                                                                                                        | 근거                                                       |
| -------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `aitube-ops-daily-summary` | 5분마다        | 서버 일일 요약 이벤트(09·21시, 직전 12시간)를 받아 구간·새 영상(회차별)·처리 완료·대기·실패·공개 영상 수를 보내고 ack                                                          | RPT 결정 3(하루 2회 운영 요약), 위 「일일 운영 요약 설치」 |
| `aitube-ops-reminders`     | 매주 월 10:00  | 주간 점검: p95 지연(SLO 3·4) 대시보드, 처리 신선도(SLO 5), 30일 오류 예산                                                                                                      | `infra/slo.md` "대시보드만(경보 없음) … 주 1회 확인"       |
|                            | 매월 1일 10:00 | 월간 점검: Postgres 복원 점검 스크립트 실행·행 수 비교, n8n 워크플로 내보내기·데이터 백업                                                                                      | `infra/README.md` 8.5 복원 점검, 이 문서 「복구」          |
| `aitube-tool-releases`     | 매주 월 10:05  | yt-dlp·whisper.cpp·Ollama·n8n(3.x)·pgvector·Grafana Alloy·Caddy의 새 정식 버전을 도구당 5개까지 보냄(아래). 조회 실패는 이름만 알림. 새 것·기준 기록·실패가 없으면 보내지 않음 | `apps/worker/AGENTS.md`, `infra/compose.prod.yaml`         |
| `aitube-n8n-heartbeat`     | 1분마다        | Better Stack heartbeat 호출(시간 상한 10초). 끊기면 Better Stack이 경보(주기 1분·유예 5분 → 약 6분)                                                                            | RPT 결정 2(n8n 생존 heartbeat)                             |

- 월간 점검 주기는 문서에 정해진 값이 없어 이번에 정했습니다(복원 점검 문서는 "필요할 때"). 바꾸려면 n8n에서 고친 뒤 내보냅니다.
- 릴리스 소식은 참고용입니다. 보안 공지를 받는 유일한 경로로 삼지 않습니다(각 저장소의 Watch → Security alerts 등).
- 릴리스 판정: 인증 없는 GitHub REST API `GET /repos/{owner}/{repo}/releases`를 씁니다. `draft`·`prerelease`가 아니고 `tag_name`이 정식 형식(`tagPattern`)인 것만 정식으로 봅니다.
  - n8n은 쓰는 3.x 줄(`n8n@3.x.y`)만 봅니다. `v2`·`stable` 같은 이동 태그와 1.x·2.x 줄은 뺍니다. 4.x로 올리면 「도구 목록」의 `tagPattern`을 바꿉니다.
  - pgvector는 GitHub 릴리스 객체를 만들지 않아(목록이 비어 있음) 태그 목록 `GET /repos/pgvector/pgvector/tags`를 씁니다. 태그에는 프리릴리스 표시가 없어 `v x.y.z` 형식으로만 거릅니다.
- 기억: 본 태그 이름을 워크플로 static data(n8n DB)에 도구별로 최대 100개 둡니다. 같은 태그는 다시 보내지 않습니다(다시 게시돼 시각만 바뀌어도 같음).
  - 도구별 첫 성공은 그때 보이는 정식 태그를 기준으로 기록만 하고, 메시지에는 "기준 버전 처음 기록" 한 줄만 남깁니다.
  - static data는 활성 실행이 성공했을 때만 저장됩니다. 내보내기 스크립트는 이를 저장소에 싣지 않습니다.
- 한도: 인증 없는 API는 IP당 시간당 60회입니다. 이 흐름은 주 1회 7회만 부릅니다(수동 시험을 몇 번 더해도 한도 안). 한도 초과·오류 응답은 "조회 실패"로 알립니다.
- GitHub API는 `User-Agent` 헤더가 없는 요청을 거부하므로 `User-Agent: aitube-n8n-release-digest`와 `Accept: application/vnd.github+json`을 보냅니다(비밀 아님).

## 내보내기·시험

```sh
infra/n8n/export-n8n-workflows.sh                      # 컨테이너 aitube-n8n → infra/n8n/workflows/
infra/n8n/export-n8n-workflows.sh --from-dir <폴더>    # 받아 둔 JSON 정리·검사만
infra/n8n/test-export-n8n-workflows.sh                 # 시험(가짜 JSON)
```

- 내보내기는 `n8n export:workflow --backup`(= `--all --pretty --separate`)을 컨테이너 안 임시 폴더에 쓴 뒤, 저장소 밖 임시 폴더로 옮겨 정리합니다.
- 정리: `id·name·nodes·connections·settings`만 남깁니다. `pinData`·`staticData`·`active`·`versionId`·`meta`·태그·공유·시각과 노드의 `webhookId`·자격 증명 참조(`credentials`의 이름·ID)는 버립니다. 노드는 이름순, 키는 정렬합니다.
  - 자격 증명을 쓰는 노드는 가져온 뒤 화면에서 자격 증명을 다시 고릅니다.
- 검사 1(HTTP Request 노드, 허용 목록 방식):
  - 요청 주소는 `={{ $env.AITUBE_N8N_SLACK_REPORTS_WEBHOOK_URL }}`, `={{ $env.AITUBE_N8N_HEARTBEAT_URL }}`, `={{ $json.api }}`(「도구 목록」 Code가 만든 GitHub API 주소)와 운영 API 3개(`={{ $env.AITUBE_N8N_OPS_API_URL }}` 뒤 `/ops/events/claim`, `/ops/summaries/{{ encodeURIComponent($json.reportId) }}`, `/ops/events/{{ $("Slack 문장 만들기").item.json.id }}/ack`)만 허용합니다. 표현식 한 글자까지 같아야 합니다.
  - 쿼리 매개변수와 JSON 헤더는 금지합니다. 헤더는 `Accept`·`User-Agent`만 됩니다. 본문은 표현식(`={{ … }}`)만 됩니다.
  - 그래서 cURL에서 가져온 리터럴 인증 헤더·쿼리(짧은 `X-API-Key` 등)도 걸립니다. 인증은 자격 증명으로만 합니다. 새 주소가 필요하면 스크립트의 `ALLOWED_HTTP_URLS`를 고칩니다.
- 검사 2(보조, 모양): Slack webhook·Better Stack heartbeat 주소, Slack·GitHub·Grafana·AWS 토큰, Bearer·JWT, 32자 넘는 무작위 문자열, 주소 안 `사용자:비밀번호@`, `*.ts.net`, 루프백이 아닌 IPv4를 찾습니다.
- 하나라도 걸리면 파일·노드와 종류만 알리고(값은 출력하지 않음) 실패합니다. 이때 출력 폴더는 바꾸지 않습니다.
- 통과하면 새 파일을 출력 폴더 안 임시 폴더에 모두 복사한 뒤 옮기고, 마지막에 n8n에서 지운 워크플로의 파일만 지웁니다. 복사가 실패하면 기존 파일이 남습니다.
  - 저장소 밖 작업 폴더와 컨테이너 안 내보내기 폴더는 성공·실패 모두 끝날 때 지웁니다.
  - 파일 이름은 워크플로 이름에서 만들므로 이름은 영문으로 짓습니다.

## 갱신 (n8n 버전 올리기)

1. 내보내기를 실행하고 커밋한 뒤, 아래 「복구」 1로 데이터 폴더를 백업합니다.
2. 릴리스 노트(브레이킹 변경)를 읽고, 설치 2처럼 새 태그를 받아 `compose.yaml`의 `image:`(태그와 digest)를 바꿉니다. 그 뒤 `docker compose -f infra/n8n/compose.yaml up -d`를 실행합니다.
3. 흐름을 수동 실행하거나 다음 회차를 확인하고, heartbeat가 Up인지 봅니다.

## 복구

묶음 하나에 데이터(SQLite, 운영 API 자격 증명 포함)·암호화 키·`n8n.env`(webhook·heartbeat·운영 API 주소)가 함께 들어 있고, 셋은 짝이어야 합니다. 설정 파일(`data/config`)의 키와 입력 키가 다르면 n8n이 기동을 거부합니다. 묶음은 비밀로 다룹니다(저장소·채팅·클라우드 공유 금지).
블록마다 `set -euo pipefail` 서브셸이라, 한 줄이라도 실패하면 그 자리에서 멈추고 다음 단계(묶기·기존 홈 이동·기동)로 가지 않습니다. 저장소 루트에서 블록을 통째로 붙여 넣습니다.

- n8n은 compose가 아니라 컨테이너 이름(`aitube-n8n`)으로 확인·정지합니다. 그래서 `n8n.env`를 잃어 `docker compose` 명령이 실패하는 경우에도 같은 블록을 씁니다.
- 컨테이너가 없거나 Docker Desktop이 꺼져 있으면 정지할 것이 없으므로 그대로 진행합니다. 정지가 실패하거나, 정지 뒤에도 아직 돌고 있으면 멈춥니다.
- `AITUBE_N8N_HOME`을 바꿨다면 같은 셸에서 export한 뒤 실행합니다.

1. **백업**(월간 점검 때). 실행 중인 SQLite를 묶지 않도록 멈춘 상태에서 만들고, 묶은 뒤에만 다시 띄웁니다.

   ```sh
   (
     set -euo pipefail
     N8N_HOME=${AITUBE_N8N_HOME:-$HOME/aitube-n8n}
     BACKUP_DIR=$HOME/aitube-n8n-backups
     test -s "$N8N_HOME/encryption-key"   # n8n 홈이 맞는지
     mkdir -p "$BACKUP_DIR"
     chmod 700 "$BACKUP_DIR"
     if docker ps -a --format '{{.Names}}' | grep -x aitube-n8n >/dev/null; then docker stop aitube-n8n >/dev/null; fi
     test -z "$(docker ps -q --filter 'name=^aitube-n8n$')"   # 아직 돌고 있으면 여기서 멈춤
     # umask 077: 묶음을 0600으로. set -C: 같은 이름이 있으면 덮어쓰지 않고 실패
     ( umask 077 && set -C && tar czf - -C "$N8N_HOME" . >"$BACKUP_DIR/aitube-n8n-$(date +%Y%m%d-%H%M%S).tgz" )
     docker start aitube-n8n >/dev/null
     ls -l "$BACKUP_DIR"   # 새 묶음이 -rw------- 인지 확인
   )
   ```

   묶는 중에 실패하면 n8n은 멈춘 채로 남습니다. 원인을 고친 뒤 덜 만들어진 묶음을 지우고 블록을 다시 실행하거나, `docker start aitube-n8n`으로 띄웁니다.
2. **복원**. 묶음을 먼저 검사하고, 기존 홈은 지우지 않고 옆으로 옮겨 보존한 뒤, 빈 홈에만 풉니다.

   ```sh
   (
     set -euo pipefail
     N8N_HOME=${AITUBE_N8N_HOME:-$HOME/aitube-n8n}
     BACKUP=$HOME/aitube-n8n-backups/aitube-n8n-YYYYMMDD-HHMMSS.tgz   # 복원할 묶음으로 바꾼다
     test -f "$BACKUP"
     tar tzf "$BACKUP" >/dev/null   # 깨진 묶음이면 아무것도 바꾸기 전에 멈춤
     if docker ps -a --format '{{.Names}}' | grep -x aitube-n8n >/dev/null; then docker stop aitube-n8n >/dev/null; fi
     test -z "$(docker ps -q --filter 'name=^aitube-n8n$')"
     if [ -e "$N8N_HOME" ]; then mv "$N8N_HOME" "$N8N_HOME.before-restore-$(date +%Y%m%d-%H%M%S)"; fi
     ( umask 077 && mkdir "$N8N_HOME" && tar xzpf "$BACKUP" -C "$N8N_HOME" )
     test -d "$N8N_HOME/data"
     test -s "$N8N_HOME/encryption-key"
     test -f "$N8N_HOME/n8n.env"
     ls -la "$N8N_HOME"   # 홈 700, 키·env 600인지 확인
     docker compose -f infra/n8n/compose.yaml up -d
     docker compose -f infra/n8n/compose.yaml logs -f n8n   # 키 불일치 오류 없이 "Editor is now accessible via"가 나오면 Ctrl-C
   )
   ```

   그 뒤 네 흐름이 활성 상태인지, Better Stack heartbeat가 Up인지 봅니다. 문제가 없으면 보존한 `…before-restore-…` 폴더를 지웁니다(비밀이 들어 있음). 블록이 중간에 멈췄다면 기동하지 않은 상태입니다. 보존한 폴더를 원래 이름으로 되돌리면 이전 상태로 돌아갑니다.
3. **데이터를 잃었을 때**(묶음이 없거나 키와 데이터의 짝이 깨졌을 때). n8n을 멈추고 기존 홈을 보존합니다.

   ```sh
   (
     set -euo pipefail
     N8N_HOME=${AITUBE_N8N_HOME:-$HOME/aitube-n8n}
     if docker ps -a --format '{{.Names}}' | grep -x aitube-n8n >/dev/null; then docker stop aitube-n8n >/dev/null; fi
     test -z "$(docker ps -q --filter 'name=^aitube-n8n$')"
     if [ -e "$N8N_HOME" ]; then mv "$N8N_HOME" "$N8N_HOME.before-reset-$(date +%Y%m%d-%H%M%S)"; fi
   )
   ```

   - 블록이 끝난 뒤에만, 빈 새 홈에서 설치 3~9를 다시 합니다(새 키, 새 계정). 워크플로는 저장소 `workflows/`에서 가져옵니다.
   - webhook·heartbeat 주소는 보존한 폴더의 `n8n.env`에서 옮겨 와도 됩니다. 새로 발급하면 이전 주소는 Slack·Better Stack에서 폐기합니다.
   - 릴리스 흐름은 첫 회차에 기준만 다시 기록합니다.
   - 일일 운영 요약은 「일일 운영 요약 설치」 2·4·5를 다시 합니다: `n8n.env`의 `AITUBE_N8N_OPS_API_URL`(보존한 폴더에서 옮겨 와도 됨), 새 n8n에 Header Auth 자격 증명 `aitube ops API` 만들기(서버 토큰은 그대로 씀), 가져온 세 노드에서 자격 증명 고르기·활성화. ack되지 않고 쌓인 요약은 다음 회차에 「(재전송)」 등으로 옵니다.

## 하지 않는 것

- 긴급 경보(Grafana Cloud·Better Stack), 정기 수집·발굴·통계 스케줄, 잡 실행·LLM 처리·백업·배포.
- 상태 변경(예외: 일일 운영 요약의 이벤트 임대·ack, 서버 전달 기록만 바뀜), Slack 인바운드(버튼·명령), DB·Redis·Mongo 직결, 운영 비밀 보유(예외: `/ops/*`만 통과하는 전용 자격 증명 `aitube ops API`).
- 검색어·IP·토큰·원본 예외 같은 개인정보·비밀 전송, 권리자 요청 1차 접수, 배포 완료 알림(GitHub Actions가 직접).
- UI를 tailnet·LAN에 열기, 커뮤니티 노드 설치, n8n Git 연동(유료 기능, 수동 내보내기로 대신).

## 출처 (2026-12-29 확인)

- Docker 설치(이미지 `n8nio/n8n`, `/home/node/.n8n`, `GENERIC_TIMEZONE`·`TZ`): https://docs.n8n.io/hosting/installation/docker/
- 배포 변수(텔레메트리·템플릿·설문·배너·공개 API·암호화 키 기본값): https://docs.n8n.io/hosting/configuration/environment-variables/deployment/
- 텔레메트리 opt-out: https://docs.n8n.io/privacy-and-security/
- 실행 기록 정리: https://docs.n8n.io/hosting/configuration/environment-variables/executions/
- 보안 변수(`N8N_BLOCK_ENV_ACCESS_IN_NODE` 등): https://docs.n8n.io/hosting/configuration/environment-variables/security/
- 노드 제외(`NODES_EXCLUDE` 기본값): https://docs.n8n.io/hosting/configuration/environment-variables/nodes/
- 시간대: https://docs.n8n.io/hosting/configuration/environment-variables/timezone-localization/
- `_FILE` 접미사: https://docs.n8n.io/hosting/configuration/configuration-methods/
- 변수(`$vars`) 제공 판: https://docs.n8n.io/code/variables/
- CLI 내보내기·가져오기: https://docs.n8n.io/hosting/cli-commands/
- Schedule Trigger 놓친 실행: https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.scheduletrigger/
- 2FA: https://docs.n8n.io/user-management/two-factor-auth
- 릴리스(3.7.6 stable, 2026-12-24): https://github.com/n8n-io/n8n/releases
