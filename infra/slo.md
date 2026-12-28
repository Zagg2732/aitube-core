# 서비스 수준 목표 (SLO)

2026-12-28 확정. 전제: EC2 t4g.small 1대와 Mac 워커 1대, 개인 운영(야간 대응 없음). 측정 창은 30일 이동 창입니다.
지표 수집은 alloy → Grafana Cloud(`README.md` 8.8), 외부 확인은 Better Stack(`README.md` 8.7)이 맡습니다. 경보 규칙과 대시보드는 `grafana/`의 파일이고 반영 방법은 `README.md` 8.9입니다.

| #   | SLI (무엇을 재나)                                 | 측정 위치                               | 목표 (30일)     | 오류 예산            |
| --- | ------------------------------------------------- | --------------------------------------- | --------------- | -------------------- |
| 1   | 공개 사이트 가용성: 외부 확인 성공 비율           | Better Stack Monitor                    | 99.5%           | 월 약 3.6시간        |
| 2   | 공개 api 오류율: 5xx 응답 비율(429 제외)          | api 접근 로그 → Grafana                 | 99% 이상 정상   | 1%                   |
| 3   | 검색 응답 시간: `/search` api p95                 | api 접근 로그                           | 1.5초 이하      | —                    |
| 4   | 피드·상세 응답 시간: 공개 api p95                 | api 접근 로그                           | 0.5초 이하      | —                    |
| 5   | 처리 신선도: 영상 수집 → 공개(요약·분류 완료)까지 | DB(잡 완료 시각)                        | 95%가 24시간 안 | 5%                   |
| 6   | 백업: 일일 백업 성공                              | Better Stack heartbeat(`README.md` 8.7) | 매일            | 26시간 무신호면 경보 |

## 경보 (Slack `#aitube-alerts`)

- **즉시**: 사이트 Down(Better Stack), 워커·백업 heartbeat 끊김, 5분 5xx 비율 5% 초과, 서버 사용 가능 메모리 200MiB 미만 10분, swap 사용 1GiB 초과, 디스크 85%.

  | 경보                         | 출처                   | 규칙 (`grafana/alert-rules.json`, `README.md` 8.9)                     |
  | ---------------------------- | ---------------------- | ---------------------------------------------------------------------- |
  | 사이트 Down                  | SLO 1                  | Better Stack Monitor(저장소 밖, Better Stack 설정)                     |
  | 워커·백업 heartbeat 끊김     | SLO 6, 워커            | Better Stack heartbeat(`README.md` 8.7)                                |
  | 5분 5xx 비율 5% 초과         | SLO 2                  | `aitube-api-5xx`(공개 경로만, 공개 요청 20건 이상일 때만)              |
  | 사용 가능 메모리 200MiB 미만 | 메모리 상향 기준       | `aitube-host-memory`                                                   |
  | swap 1GiB 초과               | 메모리 상향 기준       | `aitube-host-swap`                                                     |
  | 디스크 85%                   | 운영                   | `aitube-host-disk`                                                     |
  | OOM kill(서버 전체)          | 메모리 상향 기준       | `aitube-host-oom`                                                      |
  | 컨테이너 재시작(보조)        | 메모리 상향 기준       | `aitube-container-restart`(재시작 횟수 = 이 경보 + 대시보드 시작 시각) |
  | 지표 수집 끊김               | 위 Grafana 경보의 전제 | `aitube-alloy-down`                                                    |
  | 로그 수집 끊김               | 5xx 경보의 전제        | `aitube-logs-down`                                                     |

- **대시보드만(경보 없음)**: p95 지연(SLO 3·4, 대시보드 「aitube 운영」), 처리 신선도(SLO 5, DB 값이라 관리자 상태 페이지 MON-4). 1인 운영이라 밤중 경보 피로를 피하고 주 1회 확인합니다.

## 오류 예산 정책

- 30일 예산을 다 쓰면 새 기능 Ticket을 멈추고 원인을 고치는 안정화 Ticket을 먼저 합니다.
- 계획 배포 중 짧은 중단도 예산에 넣습니다(예외 없음). 무중단 배포가 필요한지 판단하는 근거입니다.
