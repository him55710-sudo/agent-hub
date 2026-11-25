# agent-hub 관제 대시보드 (`dashboard/`)

Windows에서 API 키 없이 메모와 승인 기록을 관리하려면 [Agent Hub Windows 사용 안내](../WINDOWS.md)를 참고하세요.

현재 Windows 운영은 실제 Cue·Pickle·Vooy·ChatGPT Dot·Instinct·Poke 여섯 서비스와 별도의 Codex 내부 담당을 구분합니다. Muse는 제외합니다. 아래의 7인 로스터·클라우드 UI 설명은 초기 운영 방식을 보관한 자료이며, 현재 설치본의 3분할 작업·ADB·ego 연결과 검증 상태는 Windows 사용 안내를 따릅니다. GitHub Actions 러너는 템플릿을 별도 설치하는 선택 기능으로, 현재 저장소에 설치된 워크플로는 없습니다.

7-에이전트 팀(**Cue · Pickle · Dot · Vooy · Instinct · Muse · Poke**)을 **한 화면**에서 읽고·지시하고·승인하고·Codex로 실행하는 커맨드 센터입니다.

- 대화 원본: 노션 **「💬 에이전트 라운드테이블」** (append-only)
- 실행: 현재 PC의 Codex 연결. 선택적 Actions 실행은 `scripts/codex-runner.workflow.yml` 설치와 self-hosted 러너 연결 후 사용
- 알림: **Poke Inbound API** → Poke 계정에 설정된 메신저(현재 Telegram)
- 설계·보안·장애 대응 전문: **[../docs/DASHBOARD_ARCHITECTURE.md](../docs/DASHBOARD_ARCHITECTURE.md)**

```
┌ 상단바 ─ 상태 · 승인 대기 · 자동 새로고침 · 링크 ──────────────────────┐
├──────────────────────────────┬─────────────────────────────────────────┤
│ 라운드테이블 (실시간 로그)     │ 7-에이전트 로스터                        │
│  RT-0013 … 화자·상태·링크      ├─────────────────────────────────────────┤
│ ──────────────────────────── │ 오너 승인 큐 (4게이트)                   │
│ 통합 명령 컴포저 (발송/Codex)  ├─────────────────────────────────────────┤
│                              │ Windows Codex 러너 (실행 기록·실행 버튼) │
└──────────────────────────────┴─────────────────────────────────────────┘
```

---

## 1. 5분 실행 (Windows PowerShell)

개발 검증은 설치본과 같은 Node.js 24에서 `cd dashboard` 후 `npm test`, `npm run typecheck`, `npm run build`를 실행합니다. 테스트는 저장소의 `tests/register.mjs`를 사용하므로 개인 Codex 보조 파일이 필요하지 않습니다.

```powershell
git clone https://github.com/him55710-sudo/agent-hub.git
cd agent-hub\dashboard
copy .env.example .env.local
notepad .env.local            # NOTION_TOKEN 등 채우기
npm install
npm run dev                   # → http://localhost:3000
```

프로덕션 빌드:

```powershell
npm run build
npm start                     # 기본 포트 3000, 바꾸려면 set PORT=3200
```

### 최소 설정으로 시작하기

| 단계 | 채우는 값 | 바로 되는 것 |
| --- | --- | --- |
| 1 | 없음 | 화면·로스터·상태 표시 (라운드테이블은 "토큰 없음" 안내) |
| 2 | `NOTION_TOKEN` | 라운드테이블 읽기·쓰기, 승인 큐·승인 기록 |
| 3 | `GITHUB_TOKEN` | Codex 실행 목록·원클릭 실행 |
| 4 | `POKE_API_KEY` | 명령 발송 시 Poke Inbound API 호출 |
| 5 | `DASHBOARD_PASSCODE` | 접속 잠금(외부 배포 시 필수) |

> 노션 통합은 **페이지 연결**까지 해야 동작합니다: 라운드테이블 페이지 우측 상단 `⋯` → `Connections` → 만든 통합 추가.

---

## 2. 화면에서 되는 일

| 동작 | 결과 |
| --- | --- |
| 메시지 읽기 | `RT-XXXX`, 화자(Cue·Pickle·Dot·Vooy·Instinct·Muse·Poke·오너), 상태(미확인/논의중/합의완료/오너승인대기), 본문·근거 링크, 스레드·다음 |
| 지시 보내기 | 대상 9종 × 유형 4종(지시·토론·승인·Codex 실행) → 노션 RT 기록 + (Poke/ALL이면) Poke API 호출 + (Codex면) 로컬 Codex |
| 승인/반려 | `[OWNER:APPROVED]` / `[OWNER:REJECTED]` 를 라운드테이블에 기록(감사 로그). 2단계 확인 후 실행 |
| Codex 실행 | 버튼 → `workflow_dispatch` → 오너 PC `codex exec`, 결과는 목록·로그 링크로 |
| 새로고침 | 자동 5·15·60초 또는 수동. 탭으로 돌아오면 즉시 1회 갱신 |

빠른 키: `Ctrl(⌘) + Enter` 로 컴포저 발송.

---

## 3. 환경 변수

| 키 | 필수 | 설명 |
| --- | --- | --- |
| `NOTION_TOKEN` | ★ | 노션 내부 통합 토큰(`secret_…`/`ntn_…`). 라운드테이블 읽기·쓰기 |
| `NOTION_ROUNDTABLE_ID` | — | 기본 `421f4aa1-4014-81ff-bb5c-e9e412bdf442` |
| `POKE_API_KEY` | 선택 | Poke **V2** 키(Kitchen에서 발급). `pk_` V1 키는 `/inbound/api-message` 에서 401 |
| `GITHUB_TOKEN` | 선택 | fine-grained PAT — `agent-hub` 저장소, Actions: Read and write, Contents: Read |
| `GITHUB_REPO` | — | 기본 `him55710-sudo/agent-hub` |
| `GITHUB_CODEX_WORKFLOW` | — | 기본 `codex-runner.yml` |
| `DASHBOARD_PASSCODE` | 배포 시 ★ | 접속 코드. 비우면 잠금 없음(로컬 전용) |

**키는 절대 커밋하지 않습니다.** `.env.local` 은 `.gitignore` 처리되어 있고, `.env.example` 만 커밋됩니다.

---

## 4. API (같은 서버, 브라우저에서 토큰을 다루지 않음)

| 메서드·경로 | 설명 |
| --- | --- |
| `GET /api/status` | 통합 설정 여부(boolean)·에이전트 연결·링크. **토큰 값은 반환하지 않음** |
| `GET /api/roundtable` | 최근 RT 메시지 + 승인 큐 |
| `POST /api/roundtable` | 규약 형식 메시지 1건 추가 |
| `POST /api/dispatch` | `{target,type,message,priority}` 팬아웃 |
| `POST /api/approvals` | `{rtId,decision,title}` 오너 결정 기록 |
| `GET /api/codex-runs` | 최근 Codex 워크플로 실행 |
| `POST /api/auth` | 접속 코드 검증 → 세션 쿠키 |

자세한 요청·응답·실패 코드: [../docs/DASHBOARD_ARCHITECTURE.md §5](../docs/DASHBOARD_ARCHITECTURE.md).

---

## 5. 파일 구조

```
dashboard/
├─ .env.example                 # 환경 변수 예시(커밋 대상)
├─ .gitignore                   # node_modules/.next/.env* 차단
├─ package.json                 # next 15 / react 19 / tailwind 3.4
├─ next.config.mjs · tsconfig.json · tailwind.config.ts · postcss.config.mjs
└─ src/
   ├─ middleware.ts             # DASHBOARD_PASSCODE 게이트(페이지·API 공통)
   ├─ app/
   │  ├─ layout.tsx · page.tsx · globals.css
   │  ├─ login/page.tsx
   │  └─ api/
   │     ├─ status/route.ts
   │     ├─ roundtable/route.ts   # GET·POST·PATCH
   │     ├─ dispatch/route.ts
   │     ├─ approvals/route.ts
   │     ├─ codex-runs/route.ts
   │     └─ auth/route.ts
   ├─ components/
   │  ├─ CommandCenter.tsx        # 상태·폴링·토스트 총괄
   │  ├─ TopBar.tsx · RoundtablePanel.tsx · Composer.tsx
   │  ├─ AgentRoster.tsx · ApprovalQueue.tsx
   │  ├─ CodexPanel.tsx (+ CodexRunModal) · LoginForm.tsx · ui.tsx
   └─ lib/
      ├─ types.ts · agents.ts · constants.ts
      ├─ env.ts · http.ts · auth.ts
      ├─ roundtable.ts             # 노션 블록 → RT 메시지·승인 큐 파서
      ├─ notion.ts · github.ts · poke.ts
```

---

## 6. Windows Codex 러너 준비 (한 번만)

```powershell
# 0) 워크플로 설치 — Pickle 의 GitHub 연결(App)에는 workflows 쓰기 권한이 없어
#    이 파일만은 오너가 한 번 넣어야 합니다(약 30초).
mkdir .github/workflows -Force
Copy-Item scripts/codex-runner.workflow.yml .github/workflows/codex-runner.yml
git add .github/workflows/codex-runner.yml
git commit -m "[agent-hub] v1.5.1 / 오너 / Windows Codex 러너 워크플로 설치"
git push

# 1) 러너 등록 (토큰은 GitHub → Settings → Actions → Runners → New self-hosted runner)
cd C:\actions-runner
.\config.cmd --url https://github.com/him55710-sudo/agent-hub --token <RUNNER_TOKEN> --labels windows,codex --name owner-pc
.\svc.cmd install
.\svc.cmd start        # PC가 켜져 있으면 상시 실행

# 2) Codex CLI
npm i -g @openai/codex
codex login
codex --version
```

- 저장소는 **Private** 이어야 합니다(공개면 누구나 오너 PC에서 코드를 돌릴 수 있음 — 워크플로가 공개 저장소에서 즉시 실패하도록 막아 두었습니다).
- 러너가 꺼져 있으면 실행은 `queued` 로 남습니다.

---

## 7. 문제 해결 빠른 표

| 증상 | 먼저 확인 |
| --- | --- |
| 상단 "Notion 토큰이 없습니다" | `.env.local` 의 `NOTION_TOKEN`, 서버 재시작 |
| 라운드테이블 404/권한 오류 | 노션 페이지 `⋯ → Connections` 에 통합 추가 |
| `/login` 으로 계속 튕김 | `DASHBOARD_PASSCODE` 값과 입력값, 쿠키 차단 여부 |
| Codex 목록 비어 있음 | `GITHUB_TOKEN` 권한(Actions), 워크플로가 설치돼 있는지(`scripts/codex-runner.workflow.yml` 복사) |
| 실행이 `queued` | 오너 PC 러너 서비스 상태 |
| `codex exec` 실패 | `codex --version`, `codex login`, 로그 아티팩트 |

전체 표: [../docs/DASHBOARD_ARCHITECTURE.md §9](../docs/DASHBOARD_ARCHITECTURE.md).

---

## 8. 원칙

- 대화는 라운드테이블, 상태는 `작업` DB, 파일은 GitHub — 대시보드는 이 원본들을 **읽고 덧붙이기만** 합니다.
- `합의완료`는 실행 승인이 아닙니다. 대외 제출·발송·결제·개인정보 제공은 오너가 직접 합니다([README §5](../README.md)).
- 토큰은 서버에만, 화면에는 boolean만. 승인 기록은 append-only로 남습니다.
