# @aitube/admin

관리자 화면(`/admin/*`) Next 앱입니다. 공개 화면은 `apps/web`에 있습니다. 개발 서버는 `npm run -w @aitube/admin dev`(포트 3002)이고, `/`는 `/admin/review`로 보냅니다.

## 환경 변수 (서버 전용, 요청 시점에 읽음)

| 변수                    | 의미                                                                                                   | 예시                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------- |
| `API_BASE_URL`          | api 서버 주소입니다. 없으면 로컬 기본 주소를 씁니다.                                                   | `http://127.0.0.1:3001` |
| `AITUBE_GCP_PROJECT_ID` | 어드민 사이드바 "API 할당량 ↗" 링크가 여는 GCP 프로젝트 ID입니다. 비어 있으면 "미설정"으로 표시합니다. | `my-project-123`        |
| `AITUBE_GCP_AUTHUSER`   | (선택) 브라우저에서 몇 번째 구글 계정으로 열지 정하는 순번입니다. 기기마다 다를 수 있습니다.           | `0`, `1`                |

값을 넣을 위치는 실행 방식에 따라 다릅니다.

- **`next dev` 실행 시**: `apps/admin/.env.local`에 넣습니다. Next는 `apps/admin/` 폴더의 `.env*`만 읽습니다. 루트 `aitube-core/.env.local`은 api(서버·CLI 명령)용이라 admin이 읽지 않습니다.
- **standalone(`server.js`) 실행 시**: `.env.local`은 산출물에 복사되지 않습니다. 서버를 시작할 때 환경 변수로 넘깁니다. 예(`apps/admin` 폴더에서 실행): `HOSTNAME=127.0.0.1 PORT=3002 AITUBE_GCP_PROJECT_ID=my-project-123 node .next/standalone/apps/admin/server.js`
