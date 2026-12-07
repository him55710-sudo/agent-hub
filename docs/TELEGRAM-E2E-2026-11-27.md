# Telegram 에이전트 실제 왕복 검증 — 2026-11-27 (KST)

결과: Cue, Pickle, Vooy, Dot, Instinct, Poke 6개 모두 실제 서비스 답변이 Telegram에 전달됨. 에이전트 선택 후 일반 메시지를 보내는 Poke 후속 테스트까지 총 7건 성공.

- 봇: [Kirio Agent Hub](https://t.me/kirio_him55710_team_bot)
- 테스트 식별자: KIRIO-E2E-1127-7C42
- 설치된 수정본: 35180cdb4a704ce1beddedb2ec2968b3

## 검증 방법

Telegram Desktop에서 각 /에이전트 명령으로 고유 식별자와 17+26 계산 요청을 전송했다. 요청에는 정답 43을 넣지 않았다. 각 실제 서비스의 회신을 요청 ID에 맞춰 수집한 뒤 Telegram Desktop의 수신 메시지와 대조했다. 임의 답변 생성이나 수동 완료 처리는 사용하지 않았다.

| 에이전트 | 실제 처리 경로 | Hub 회신 확인 시각 (KST) | 결과 |
|---|---|---|---|
| Cue | BlueStacks Cue 앱 → ADB 회신 수집 | 04:40:36 | 실제 답변 43 · Telegram 수신 확인 |
| Pickle | BlueStacks Pickle 앱 → ADB 회신 수집 | 04:28:59 | 실제 답변 43 · Telegram 수신 확인 |
| Vooy | BlueStacks Vooy 앱 → ADB 회신 수집 | 04:27:36 | 실제 답변 43 · Telegram 수신 확인 |
| Dot | 기존 Dot 웹 대화 → 웹 회신 수집 | 04:24:12 | 실제 답변 43 · Telegram 수신 확인 |
| Instinct | 기존 Instinct WhatsApp 대화 → 웹 회신 수집 | 04:22:16 | 실제 답변 43 · Telegram 수신 확인 |
| Poke | Poke API → 동일 요청 ID의 Notion 완료 기록 | 04:21:43 | 실제 답변 43 · Telegram 수신 확인 |

시각은 Hub가 실제 답변을 수집한 시각이다. 첫 실행에서는 대화 간 작업 중단 및 Cue 수집 오류로 지연이 있었으며, 수정·재설치 후 완료했다. 공유 BlueStacks의 앱 접근은 순차 처리된다.

## 발견한 문제와 반영한 수정

1. /poke처럼 이름만 보내면 선택이 되지 않고 뒤의 일반 메시지도 처리되지 않던 문제: 선택 에이전트를 저장하고 다음 일반 메시지를 해당 에이전트로 전달하도록 수정.
2. 서로 다른 에이전트에게 보낸 개인 요청이 기존 요청을 중단시키던 문제: 역할이 겹치지 않는 개인 대화는 독립적으로 진행하고 기존 교차 중단 상태도 복구하도록 수정.
3. Cue는 이미 답했지만 Hub가 화면의 말풍선을 놓치던 문제: 답변 전체가 하나의 Android 접근성 노드에 담기는 경우를 처리. 발신 요청이나 다른 요청 ID를 답변으로 오인하지 않는 회귀 검사도 추가.

## 선택 후 일반 메시지 검증

/poke로 에이전트를 선택한 다음, 명령어 없이 KIRIO-E2E-1127-7C42-FOLLOWUP 및 31+11 계산을 요청했다. 실제 Poke 답변 42가 Telegram에 도착했다.

- 실행 ID: fa42271f-0e27-b401-6589-a30f3afd176d
- 요청 ID: bd6452af-4d37-4d1f-82a1-de576e187f40
- Hub 확인: 04:32:21 KST
- 실제 회신: request_id: bd6452af-4d37-4d1f-82a1-de576e187f40  추가 왕복 테스트 KIRIO-E2E-1127-7C42-FOLLOWUP의 계산 결과는 31 + 11 = 42입니다.

## 요청별 증거

### Cue

- 실행 ID: c4e58108-775e-4ba4-0816-77c81356709a
- 요청 ID: 3b1ad46d-efa2-4965-a3e4-7fa8655397f0
- 확인 근거: 실제 앱의 요청 ID와 완료 회신 확인

실제 서비스 회신:

```text
KIRIO-E2E-1127-7C42-CUE의 계산 결과는 17+26=43입니다.
```

### Pickle

- 실행 ID: bff5369a-749a-cd56-c86a-7989acf9347b
- 요청 ID: 37dbddfc-aecb-442d-9199-513da17bfd57
- 확인 근거: 실제 앱의 요청 ID와 완료 회신 확인

실제 서비스 회신:

```text
[request_id: 37dbddfc-aecb-442d-9199-513da17bfd57] KIRIO-E2E-1127-7C42-PICKLE 테스트 요청에 대한 17+26 계산 결과는 43입니다.
```

### Vooy

- 실행 ID: 5f6ff2bd-a657-5ad3-5e04-de5656dd200e
- 요청 ID: 58e526a8-c1a5-45c6-997d-2e21994a69c3
- 확인 근거: 실제 앱의 요청 ID와 완료 회신 확인

실제 서비스 회신:

```text
request_id 58e526a8-c1a5-45c6-997d-2e21994a69c3: 테스트 KIRIO-E2E-1127-7C42-VOOY의 계산 결과는 17+26=43입니다.
```

### Dot

- 실행 ID: ba70d541-b17e-852d-5c70-63b5c99aa7e9
- 요청 ID: 1951bf8b-0289-44f4-836c-187f285f0934
- 확인 근거: 실제 Dot 웹의 요청 번호와 완료 회신 확인

실제 서비스 회신:

```text
request_id: 1951bf8b-0289-44f4-836c-187f285f0934
KIRIO-E2E-1127-7C42-DOT의 계산 결과는 17 + 26 = 43입니다.
```

### Instinct

- 실행 ID: ec2094ba-fa23-e3df-431b-088ec0a8f594
- 요청 ID: 353c19a2-aa95-4a83-9f9b-7ebecc7c2d54
- 확인 근거: 실제 Instinct WhatsApp의 요청 번호와 완료 회신 확인

실제 서비스 회신:

```text
request_id: 353c19a2-aa95-4a83-9f9b-7ebecc7c2d54
KIRIO-E2E-1127-7C42-INSTINCT의 계산 결과는 17+26=43입니다.
```

### Poke

- 실행 ID: 1b8a2a9f-b2ce-af94-dbdb-e3e0a610bf8e
- 요청 ID: 65c4a4ca-8d4e-4873-b4dd-d1947febaf08
- 확인 근거: Poke API 요청과 일치하는 Notion 완료 기록 확인

실제 서비스 회신:

```text
request_id: 65c4a4ca-8d4e-4873-b4dd-d1947febaf08

실제 요청·회신 테스트 KIRIO-E2E-1127-7C42-POKE의 계산 결과는 17 + 26 = 43입니다.
```

## 코드 검증 및 적용

- 자동 테스트 135개 통과, 실패 0개.
- TypeScript 검사 및 Windows 설치용 Next.js production build 성공.
- Cue 접근성 노드 문제는 실제 앱의 UI XML로 재현하고 수정 후 실제 Telegram 수신까지 검증.
- 수정본을 로컬 Agent Hub에 설치·실행. 테스트 7건 모두 완료 상태이며 일시정지나 교차 대기 없음.
- 봇 토큰, 페어링 코드, 개인 chat_id는 이 기록에 포함하지 않음.

이번 검증 범위는 개별 실제 요청과 응답의 왕복 및 발견한 오류 수정이다. 장시간 부하, 서비스별 사용량 제한, PC 종료 상태의 가동은 검증하지 않았다.
