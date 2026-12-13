# AUTOSS 하네스 — Threads 구조 적용 설계

원본 구조(사람=목표/결정, Telegram+웹앱, 24/7 PC, Orchestrator 30분,
Campaigns, 단일 Task queue, dispatcher 2분, Workers, Watchers,
Knowledgebase, Memory, Self-recursion 매시간, 외부 머신 분산)를 AUTOSS에
그대로 옮기되, 검증된 채널만 자동 실행한다.

## 매핑

| Threads 구조 | AUTOSS 구현 | 상태 |
|---|---|---|
| 사람 = 목표/결정 | 현수. 캠페인 생성·게이트 승인만 사람 몫 | 운영 중 |
| Telegram + 웹앱 인터페이스 | Telegram 그룹(PC GUI 중계) + AUTOSS 관제 앱 | 관제 앱 운영, Telegram 중계 부분 |
| 24/7 PC | 집 PC 방 서버(로그인 자동 시작, Tailscale 전용) + Muse VM | 검증 완료 |
| Orchestrator 30분 주기 | `orchestrator.py` tick + 30분 스케줄 | 구축, 스케줄 등록 |
| Campaigns | `queue.py` campaigns 테이블 | 구축 |
| 단일 Task queue | `queue.py` tasks 테이블 (SQLite) | 구축 |
| dispatcher 2분 주기 | `dispatcher.py --loop 120` | 구축, 상시 루프는 PC/VM 데몬 필요 |
| Workers | Pally MCP, Instinct 이메일, Muse, Antigravity, Vooy 비동기, **Pickle API 브리지** | Pally·Instinct·Pickle 검증, Cue·Poke 대기 |
| Watchers 스크립트 | `watchers.py` (PC 버스, 큐 정체, 마감, 게이트 대기) | 구축 |
| Knowledgebase | `knowledgebase/` + Notion 작업 DB + GitHub Markdown | 구조 구축, Notion 반영 승인 대기 |
| Memory | `memory/` lessons + 공유 기억(Drive/Notion/GitHub) | 구축 |
| Self-recursion 매시간 | `self_recursion.py` + 매시간 스케줄 | 구축, 스케줄 등록 |
| 외부 머신 분산 | Muse VM(제어면) + 집 PC(실행기) + 에이전트 서비스 | 운영 중 |

## Pickle 채널 — `pickle_bridge.mjs` (openpickle 프로토콜)

Pickle은 게이트 담당이자 실제 대화 상대다. 예전에는 GUI 어댑터가 없어
`gate:manual`로 손으로만 전달했는데, 이제 `junhoyeo/openpickle`이 문서화한
iOS 앱 API와 같은 경로로 **직접 송수신**한다.

- 엔드포인트: `POST /api/login-sessions/phone-code` → `POST /api/login-sessions`
  (SMS 인증 1회) → 이후 `POST /api/login-sessions/refresh`로 5분 액세스 토큰 발급,
  `GET /api/sync`(kind=`character` 방), `POST /api/rooms/{room}/messages`,
  `GET /api/rooms/{room}/history[/delta]`, `GET /api/events`(SSE).
- 요청 헤더는 앱이 보내는 그대로(`IOS_PROFILE`: `X-Client-Version` 1.1.19,
  `X-Client-Build`, `X-Pickle-Storefront-Country: KOR` 등) + `Authorization: Bearer <5분 JWT>`.
- **토큰 로테이션**: refresh는 보낸 `login_session_token`을 소모하고 새 토큰을 준다.
  브리지는 새 토큰을 디스크에 **원자적으로(tmp → rename, 0600)** 먼저 저장한 뒤 사용하고,
  잠금(`.lock` 폴더)으로 두 프로세스가 같은 토큰을 두 번 쓰지 않게 한다.
  401 `token_expired`면 한 번만 재시도하고, `session_not_found`면 정직하게 재로그인을 요구한다.
- 세션 파일: `.autoss_state/pickle_session.json` (gitignore: `.autoss_state/`, `*pickle_session*`).
  전화번호는 끝 4자리만, 토큰은 어떤 출력에도 남기지 않는다.
- 의존성 없음: Node 18+ 내장 `fetch`/`crypto`/`readline`만 쓴다. `git pull` 후 바로 실행.

```bash
# 1) SMS 인증 1회 (집 PC든 Muse VM이든 그 기기에서 한 번)
node autoss/harness/pickle_bridge.mjs login --phone +8210XXXXXXXX --carrier lgu
# 2) 상태 확인 (세션·만료·sync·character 방)
node autoss/harness/pickle_bridge.mjs status
# 3) 전송 / 응답까지 대기 / 실시간 구독
node autoss/harness/pickle_bridge.mjs send --text "안녕" --wait --timeout 120
node autoss/harness/pickle_bridge.mjs listen
```

세션 파일은 기기마다 따로 만든다(기기별 로그인 세션). 다른 기기로 옮기려면 그 기기에서
`login`을 한 번 더 하면 되고, 앱 로그인은 그대로 유지된다.

### 디스패처 연동

- `queue.CHANNELS["pickle"] = "bridge:proven"`이고, `channel_ready("pickle")`은
  **세션 파일이 있을 때만** 참이다. 세션이 없으면 Pickle 과제는 `queued`로 남고
  `watchers.py`의 `waiting_channels`에 `pickle`이 뜬다(가짜 완료 없음).
- `dispatcher.py`의 Pickle 경로:
  - `execute=False` → "pickle dry-run: not sent (execute=False)" 결과만 기록.
  - `execute=True` + 세션/브리지/node 준비됨 → `pickle_bridge.mjs send --json`으로
    `[AUTOSS <task-id>] <제목>`을 실제 전송하고 결과를 기록.
  - 준비 안 됨(세션 없음·node 없음·브리지 없음) → 아무것도 보내지 않고 `defer`로
    큐에 되돌리며 이유를 남긴다.
  - `AUTOSS_PICKLE_WAIT=<초>`를 주면 전송 후 응답까지 기다린다(기본 0 = 전송만).
- 게이트는 그대로다: `submit`·`payment`·`public_post`·`personal_data`·`final_decision`은
  `blocked_gate`로 생성되어 Pickle 채널이 준비돼 있어도 `claim_next()`가 집지 않는다.

## 원칙 (하네스가 스스로 못 넘는 선)

- 중요한 결정은 사람 게이트: 제출·결제·공개 게시·개인정보·최종 결정
  종류의 작업은 `blocked_gate`로 생성되고 디스패처가 절대 집지 않는다.
- 결제 0원, 공개 게시 금지, 개인정보 제출 금지, 타인 명의 금지.
- 검증 안 된 채널(Cue webhook 404, Poke 답 대기)은 디스패치하지 않고 대기
  상태로 정직하게 표시한다. 가짜 완료 금지.
- 무제한 에이전트(Instinct·Pally·Poke·Vooy)가 발산, 유한 에이전트
  (Cue·Muse·Pickle)는 수렴·판정·게이트에만 투입.
- Self-recursion의 규칙 변경 제안도 게이트 작업으로 생성된다.
  하네스가 자기 규칙을 스스로 바꾸지 않는다.
- 브리지는 토큰을 출력·로그·커밋하지 않는다. 세션 파일은 0600, `.autoss_state/`는 gitignore.

## 실행

```bash
python3 queue.py            # 보드 JSON
python3 orchestrator.py     # 30분 tick 1회
python3 dispatcher.py       # 1건 디스패치 (기본 dry-run 기록)
python3 dispatcher.py --loop 120 --execute   # 2분 루프 상시
python3 watchers.py         # 워처 사실 보고
python3 self_recursion.py   # 시간당 자기개선 1회
python3 -m pytest tests/    # 하네스 + Pickle 브리지 테스트
```

## 남은 병목

1. Cue webhook 시험 POST 404 — 답 대기, 이메일 대안 요청됨.
2. Poke 시험 메일 답 대기.
3. Pickle 브리지는 구축·테스트 완료. 남은 것은 **현수가 기기에서 `login`을 한 번 실행하는 것**
   (SMS 코드는 본인만 받는다) — 그 전까지 Pickle 과제는 `queued`로 대기한다.
4. Notion 역할 기록 승인 대기.
5. dispatcher 2분 상시 루프를 PC 예약 작업으로 올리는 것(큐 DB 공유 필요).
