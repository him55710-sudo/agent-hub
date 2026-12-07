# Agent connection recovery — 2026-12-01 (Asia/Seoul)

## Verified actual receipt

- Instinct request: 07b673ff-5ae3-41ac-8bd6-c9db6584c205
- WhatsApp provider message: 5163F05D4277BD2864
- Received at UTC: 2026-11-30T15:14:21.478Z
- Actual result: AUTOSS-INSTINCT-e3648817: 42
- Immutable artifact: e9515a957ce375a82f72536d28fe5325f5641bd7c591edb529b19b4baf129cfc
- SHA-256: 7650e29fdd29fd068cf726c93c73b1c4e688207b7db0072ed826ec1f9964bd3d
- The original receipt, exact request correlation, and stored artifact hash were checked against the SQLite ledger. The actual /api/task-artifact HTTP download subsequently passed SHA-256 comparison at 2026-11-30T15:59:46.910Z.

## Confirmed failures

- Vooy 9ed0fe0b-aa66-488d-abb5-43d8d6a593b7 and Pickle 4bb3e298-2575-4ec1-8cfe-c36f31f0d6d2 failed in the app-launch command (Android monkey), before an Android job was persisted. The next observation obscured the original error. Both requests subsequently reached their deadline; neither was resent.
- Dot's bound renderer times out. Its existing b8520e49-9fba-4fff-bc05-bdc7c91e7c38 draft was preserved. One hung renderer also affected cross-agent connection checks.
- Native Cue's composer had multiple Send buttons in the wider document because email approvals expose Send too. The native helper now selects only the composer container; pending email approvals remain untouched. A separate existing Cue request cb93698a-eec1-4749-8355-e45e2cc3fad9 received a correlated native reply at 2026-11-30T15:49:39.409Z. The task itself was BLOCKED because Cue could not inspect its webhook authentication screen; this proves message transport, not webhook activation. This recovery did not send another Cue request.

## Recovery and implementation

- BlueStacks Desktop was restored through its auxiliary native window. Logged-in Vooy and Pickle conversations were visibly present.
- Ego's existing autoss connection verification 20261125 space was restored and its Dot/WhatsApp/Telegram tabs were visible. Existing drafts were preserved.
- Subsequent CUA browser and inventory calls timed out repeatedly. No browser session, login, or user draft was force-killed.
- Android launch now resolves the exact package's launcher and starts that activity, rejects foreign/ambiguous results, checks Android error output, and does not force-stop or retry the app.
- Android observations preserve the original failure when there is no persisted job.
- Ego selects Poke by tab metadata instead of evaluating every renderer. Per-agent health checks are saved separately so a Dot timeout cannot discard an Instinct result.
- Regression suite: 84 tests passed. Actual provider roundtrips remain distinct from fixture tests.

## Release

Installed release: 951dee40dc30417c9c18dae057e47f72. Activation result is recorded in artifacts/connection-recovery-release.json and artifacts/connection-recovery-install.log.

## Outstanding

- Recheck Vooy/Pickle through autoss after installing the launcher fix; require outgoing evidence plus correlated actual final replies.
- Restore Dot responsiveness and park the exact old draft before a new test.
- Verify Cue live with the scoped Send selector. Do not resend ambiguous previous requests.
- Poke reply-only MCP was verified in the prior run; this recovery did not create a new grant or rotate credentials.
- No additional provider API keys were fabricated or reused across services. No new paid resources were created. This laptop remains required for desktop/browser transports.

## Tool constraint

An automatic review rejected the terminal Cue test command with only “blocked by policy”. It was not retried. CUA was used for window recovery, but later timed out; no UI workaround through shell/ADB was used by the assistant.

## Transport boundaries

```mermaid
flowchart LR
  U[autoss project chat] --> B[Durable task ledger]
  B --> C[Cue coordinator]
  B --> I[Instinct / WhatsApp browser]
  B --> P[Poke / API and reply MCP]
  B --> V[Vooy / Android]
  B --> K[Pickle / Android]
  B --> D[Dot / bound browser tab]
  I --> R[Correlated original receipts]
  P --> R
  R --> A[Versioned final artifacts]
  R --> Q[Owner approval questions]
  Q --> B
  A --> U
```

## 후속 확인 — 2026-12-01 (KST)

- 릴리스 951dee40dc30417c9c18dae057e47f72를 실제 실행기에 설치했다. 직전의 Cue 웹훅 변경을 병합해 보존했고, 회귀 테스트 84개 및 최종 프로덕션 빌드가 통과했다.
- 설치 직후 2026-11-30T16:28:57.493Z에는 회신 API와 Instinct 결과 다운로드가 HTTP 200이었고, 원문 파일의 SHA-256이 저장된 값과 일치했다.
- Dot의 실제 대화 화면 점검은 16:31 UTC 이후 ready로 회복됐다. 이는 화면 접근 확인이며 새 요청·회신의 왕복 검증은 아니다. 기존 초안은 보존됐다.
- 후속 CUA 목록 조회는 성공했지만, 실제 탭 접근과 ego 창 접근은 각각 시간 초과로 끝났다. 도구 세션 초기화와 기존 창 선택으로도 해결되지 않았다.
- 이후 로컬 API에서도 10~20초 시간 초과가 반복됐다. 기존 실행기의 PID·시작 시각·실행 파일 검증을 거쳐 autoss 서버를 재시작했다. 첫 기동은 준비 제한시간을 넘겼고 이후 PID 40792로 재기동됐다. /api/status HTTP 200을 한 번 확인했으나 후속 원문·결과 API와 상태 확인이 다시 지연됐다. 따라서 현재 런타임의 안정성은 미확인이다.
- 같은 시점의 2초 자원 표본에서 llama-server는 CPU 7.38초, Python은 4.45초를 사용했다. 동시 부하가 관찰됐으나 직접 원인으로 확정하지 않았고 해당 프로세스를 종료하지 않았다.
- 우리 작업의 임시 설치 예약 파일은 ID를 대조한 뒤 해제했다. 다른 작업의 예약이나 사용자 기록은 삭제하지 않았다.
- Vooy·Pickle의 새 왕복 시험, Dot 초안 보관 후 새 요청, 안정적인 런타임 응답 확인은 남아 있다. 전체 연결 완료 또는 24시간 무중단이라고 표시하지 않는다.
