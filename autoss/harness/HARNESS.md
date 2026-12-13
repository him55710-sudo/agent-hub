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
| Workers | Pally MCP, Instinct 이메일, Muse, Antigravity, Vooy 비동기, **Pickle API 브리지**(선택) | Pally·Instinct 검증, Poke 시험 발송 확인, Cue 대기 |
| Watchers 스크립트 | `watchers.py` (PC 버스, 큐 정체, 마감, 게이트 대기) | 구축 |
| Knowledgebase | `knowledgebase/` + Notion 작업 DB + GitHub Markdown | 구조 구축, Notion 반영 승인 대기 |
| Memory | `memory/` lessons + 공유 기억(Drive/Notion/GitHub) | 구축 |
| Self-recursion 매시간 | `self_recursion.py` + 매시간 스케줄 (일일 성과·병목 리포트 `memory/daily-*.md`·`.json`) | 구축, 스케줄 등록 |
| 외부 머신 분산 | Muse VM(제어면) + 집 PC(실행기) + 에이전트 서비스 | 운영 중 |

## 매일 이어지는 공모전·대회 파이프라인

에이전트는 **쉬지 않고 매일** 공모전·대회를 발굴하고 작품·서류를 만들어 둔다. 사람이 매번
"다음 거"를 정해 주지 않아도 큐에 공모전 과제가 비지 않게 하는 것이 목적이다.

1. **발굴·제작** (`discover`·`produce`·`code`, 무제한 에이전트) — 매일 후보를 스코어링하고
   다음 마감에 맞춰 제출 패키지를 만든다. **영상 공모전은 제외**(사용자 지시 2026-11-28).
2. **완성본 인계** — 다 만든 패키지(제출서류·안내·체크리스트)는 Pickle에게 `review` 과제로
   넘긴다. Pickle 채널은 아래 둘 중 검증된 경로를 쓴다:
   - `[TO:Pickle]` 제목의 Gmail 발송(5분 감시로 확인되는 주력 경로),
   - `agent-hub` 저장소 커밋(산출물·요약을 `contests/`에 두고 커밋 메시지로 알림).
3. **Pickle 검수** — Pickle이 빠진 항목·형식·마감을 확인한다.
4. **최종 제출 = 게이트** — 실제 제출은 `submit` 종류의 `blocked_gate` 과제다. 사람 승인 없이는
   디스패처가 절대 집지 않는다. 승인 뒤 Pickle이 **팀 제출 담당자(외부 제출 파트너)의 피클**에게
   건네 그쪽에서 제출을 마무리한다.

`self_recursion.py`는 이 흐름이 멈췄는지(열린 공모전 과제 0건 **그리고** 최근 24시간 완료 0건)를
매시간 확인하고, 멈췄으면 `discover` 과제를 한 건 다시 심는다(`add_task_once`로 중복 방지).
파이프라인 재촉은 내부 과제일 뿐이며, 4번 제출 게이트는 그대로다.

## 자가개선 산출물 — `memory/daily-YYYY-MM-DD.md` / `.json`

매시간 `self_recursion.py`가 하루 한 파일에 점검 구간을 덧붙인다(`AUTOSS_MEMORY_DIR`로 위치 변경 가능).

- 완료·실패·대기·진행·게이트 대기 건수와 **목표 달성률**(완료 / 완료+실패+대기+진행+게이트 대기)
- 에이전트별 할당·완료·실패·대기·게이트 건수, 완료율, 평균 처리 시간, 최장 미처리
- 병목: 발송 불가 채널에 쌓인 대기(건수·최장 대기), 열린 과제가 없는 유휴 에이전트,
  1시간 넘게 `running`인 정체 실행, 게이트 적체(종류·최장)
- 재배치 제안: 막힌 채널의 과제를 옮길 후보 목록과 함께 **게이트 과제**로 올린다
  (`final_decision` → `blocked_gate`). 같은 제안은 열려 있는 동안 다시 만들지 않는다.
- 공모전 파이프라인 상태(열린 건수·최근 24시간 완료·재촉 여부)

JSON은 `{date, updated_at, latest, runs[]}`(최근 96회)로 기계 판독용 요약을 남긴다.

## Pickle 채널 — `pickle_bridge.mjs` (openpickle 프로토콜, 선택 채널)

Pickle은 게이트 담당이자 실제 대화 상대다. 기본 경로는 위의 `[TO:Pickle]` Gmail과
`agent-hub` 커밋이고, 이 브리지는 **세션을 확보했을 때 쓰는 실시간 채널**이다. 예전에는
GUI 어댑터가 없어 `gate:manual`로 손으로만 전달했는데, 이제 `junhoyeo/openpickle`이 문서화한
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

### 403 진단 (2026-12-14 추가)

`POST /api/login-sessions/phone-code` 등이 **403**이면 응답 본문을 파싱해 원인을 나눈다.

- **HTML 차단 페이지**(CloudFront/WAF) → `kind: "html_block"`. 서버 앞단이 API 요청 자체를
  막은 것이다. 확인 순서: (1) 그 기기가 한국 IP인지(해외 VM·VPN·프록시면 차단), (2) 앱과 같은
  헤더로 가는지, (3) 한국 IP PC에서 `login`을 성공시킨 뒤 그 세션 파일을 쓰는 방법.
  login 단계에서 막히면 **번호·SMS 문제가 아니라 네트워크 앞단 문제**이므로 SMS를 기다리지 않는다.
- **JSON `detail`**(서버가 읽고 거절) → `kind: "json_detail"`. 세션·가입 상태·요청 본문을 확인한다.
- 세션 파일은 토큰 로테이션 때문에 **두 기기에서 동시에 쓰면 서로를 죽인다**. 옮겨 쓸 때는 한 기기에서만.

`--json` 출력에는 `status`·`kind`·`detail`·`hint`가 함께 나오고, 사람용 실행에서는 `힌트:` 줄로
안내가 붙는다. `status`의 `sync` 실패도 같은 진단(`failure_kind`·`http_status`·`hint`)을 남긴다.

### 현재 상태 (2026-12-14)

- Muse VM에서 403(HTML 차단), 집 PC에서도 SMS 미수신 → **세션 미발급**. 브리지는 선택 채널로 둔다.
- 그동안 Pickle 전달은 `[TO:Pickle]` Gmail(5분 감시)과 `agent-hub` 커밋으로 한다.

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
  하네스가 자기 규칙을 스스로 바꾸지 않는다. 대기 채널 재배치 제안도 게이트다.
- 공모전은 발굴·제작·Pickle 검수까지 자동으로 이어지고, **대외 최종 제출만 게이트**다.
  영상 공모전은 다루지 않는다(사용자 지시).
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
2. Poke는 시험 메시지 1건 성공(2026-12-14 확인)이지만, 디스패처에 Poke 발송 경로가 아직 없어
   `queue.CHANNELS`는 `email:waiting`으로 둔다(경로를 연결한 뒤 proven으로 올린다 — 가짜 완료 금지).
3. Pickle 브리지는 403/SMS 미수신으로 세션 미발급. `[TO:Pickle]` Gmail·`agent-hub` 커밋이 주력이고,
   세션이 생기면 `login` 한 번으로 켜진다(403 진단 내장).
4. Notion 역할 기록 승인 대기.
5. dispatcher 2분 상시 루프를 PC 예약 작업으로 올리는 것(큐 DB 공유 필요).
