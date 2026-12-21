# @aitube/web

공개 화면 Next 앱입니다. 관리자 화면(`/admin/*`)은 별도 앱 `apps/admin`(`@aitube/admin`)에 있고, 이 앱에는 관리자 라우트·코드가 없습니다.

## 환경 변수 (서버 전용, 요청 시점에 읽음)

| 변수           | 의미                                                 | 예시                    |
| -------------- | ---------------------------------------------------- | ----------------------- |
| `API_BASE_URL` | api 서버 주소입니다. 없으면 로컬 기본 주소를 씁니다. | `http://127.0.0.1:3001` |

- **`next dev` 실행 시**: `apps/web/.env.local`에 넣습니다. Next는 `apps/web/` 폴더의 `.env*`만 읽습니다. 루트 `aitube-core/.env.local`은 api(서버·CLI 명령)용이라 web이 읽지 않습니다.
- **standalone(`server.js`) 실행 시**: 서버를 시작할 때 환경 변수로 넘깁니다. 예(`apps/web` 폴더에서 실행): `HOSTNAME=127.0.0.1 PORT=3011 API_BASE_URL=http://127.0.0.1:3001 node .next/standalone/apps/web/server.js`
