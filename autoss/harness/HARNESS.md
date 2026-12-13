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
| Workers | Pally MCP, Instinct 이메일, Muse, Antigravity, Vooy 비동기 | Pally·Instinct 검증, Cue·Poke 대기 |
| Watchers 스크립트 | `watchers.py` (PC 버스, 큐 정체, 마감, 게이트 대기) | 구축 |
| Knowledgebase | `knowledgebase/` + Notion 작업 DB + GitHub Markdown | 구조 구축, Notion 반영 승인 대기 |
| Memory | `memory/` lessons + 공유 기억(Drive/Notion/GitHub) | 구축 |
| Self-recursion 매시간 | `self_recursion.py` + 매시간 스케줄 | 구축, 스케줄 등록 |
| 외부 머신 분산 | Muse VM(제어면) + 집 PC(실행기) + 에이전트 서비스 | 운영 중 |

## 원칙 (하네스가 스스로 못 넘는 선)

- 중요한 결정은 사람 게이트: 제출·결제·공개 게시·개인정보·최종 결정
  종류의 작업은 `blocked_gate`로 생성되고 디스패처가 절대 집지 않는다.
- 결제 0원, 공개 게시 금지, 개인정보 제출 금지, 타인 명의 금지.
- 검증 안 된 채널(Cue webhook 404, Poke 답 대기, Pickle GUI)은
  디스패치하지 않고 대기 상태로 정직하게 표시한다. 가짜 완료 금지.
- 무제한 에이전트(Instinct·Pally·Poke·Vooy)가 발산, 유한 에이전트
  (Cue·Muse·Pickle)는 수렴·판정·게이트에만 투입.
- Self-recursion의 규칙 변경 제안도 게이트 작업으로 생성된다.
  하네스가 자기 규칙을 스스로 바꾸지 않는다.

## 실행

```bash
python3 queue.py            # 보드 JSON
python3 orchestrator.py     # 30분 tick 1회
python3 dispatcher.py       # 1건 디스패치 (기본 dry-run 기록)
python3 dispatcher.py --loop 120 --execute   # 2분 루프 상시
python3 watchers.py         # 워처 사실 보고
python3 self_recursion.py   # 시간당 자기개선 1회
```

## 남은 병목

1. Cue webhook 시험 POST 404 — 답 대기, 이메일 대안 요청됨.
2. Poke 시험 메일 답 대기.
3. Pickle GUI 어댑터 미구축 — 게이트 수동 경로.
4. Notion 역할 기록 승인 대기.
5. dispatcher 2분 상시 루프를 PC 예약 작업으로 올리는 것(큐 DB 공유 필요).
