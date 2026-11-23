# DASHBOARD ARCHITECTURE — 7-에이전트 실시간 관제 웹 대시보드

> 버전 v1.0 · 2026-11-24 · 구현 위치 `dashboard/` · 워크플로 `.github/workflows/codex-runner.yml`
> 대화 원본 규약은 [ROUNDTABLE.md](ROUNDTABLE.md), 자율 행동 기준은 [CHARTER.md](CHARTER.md), 승인 게이트 원칙은 [README §5](../README.md)를 그대로 따릅니다.

| 항목 | 값 |
| --- | --- |
| 스택 | Next.js 15 (App Router) · TypeScript · Tailwind CSS 3.4 |
| 실행 위치 | ① 오너 Windows PC 로컬(`npm run dev`) ② Vercel 배포 |
| 인증 | `DASHBOARD_PASSCODE` (설정 시 미들웨어가 페이지·API 전체 차단) |
| 토큰 보관 | 서버 환경 변수만. 브라우저 번들·응답·로그에 값이 나가지 않음 |
| 읽기 소스 | Notion 라운드테이블 `421f4aa1-4014-81ff-bb5c-e9e412bdf442`, GitHub Actions `codex-runner.yml` |
| 쓰기 경로 | Notion append / Poke Inbound API / GitHub `workflow_dispatch` |

---

## 1. 오너의 3가지 목표와 설계 대응

| # | 목표 (오너 지시) | 설계 | 검증 방법 |
| --- | --- | --- | --- |
| 1 | 7-에이전트가 합의하면 **Windows PC의 Codex CLI를 즉시 실행** | 컴포저에서 대상 `Codex` 또는 유형 `Codex 실행` 선택 → `POST /api/dispatch` → GitHub `workflow_dispatch` → self-hosted Windows 러너가 `codex exec` | `/api/codex-runs`에 새 run이 잡히고 화면 목록·로그 링크에 나타남 |
| 2 | **준실시간** 통신 (5분 폴링 탈피) | 5·15·60초 폴링 + 발송 시 채널 동시 팬아웃(Notion·Poke·Codex). 기존 Cue Gmail 5분 감시는 그대로 유지 | 라운드테이블 새 메시지가 선택 주기(기본 15초) 안에 화면에 붙음 |
| 3 | **한 화면**에서 전 에이전트 통제·감시 | 단일 화면 4분할: 라운드테이블+컴포저 / 로스터 / 승인 큐 / Codex 러너 | 화면 이동 없이 읽기·지시·승인·실행이 모두 완결 |

> **중요:** 합의(`합의완료`)는 실행 승인이 아닙니다. 승인 큐의 `승인` 버튼은 라운드테이블에 `[OWNER:APPROVED]`를 남기는 **기록 행위**이고, 대외 제출·발송·결제·개인정보 제공은 그 뒤에 오너가 직접 하는 단계입니다.

---

## 2. 전체 구성도

```
 ┌──────────────────────────── 오너 Windows 브라우저 ────────────────────────────┐
 │  agent-hub 관제 (단일 화면)                                                   │
 │  상단바 │ 좌: 라운드테이블+컴포저 │ 우상: 로스터 │ 우중: 승인 큐 │ 우하: Codex  │
 └───────────────────────────────┬──────────────────────────────────────────────┘
                                 │ HTTPS (passcode 쿠키)
                                 ▼
 ┌───────────────────────── dashboard (Next.js) ─────────────────────────┐
 │  GET  /api/status      → env 설정 여부만 반환(토큰 값 없음)            │
 │  GET  /api/roundtable  → Notion blocks → RT 메시지·승인 큐 파싱        │
 │  POST /api/roundtable  → Notion append (규약 형식 1건)                 │
 │  POST /api/dispatch    → Notion + Poke + GitHub 동시 팬아웃            │
 │  POST /api/approvals   → [OWNER:APPROVED/REJECTED] 기록                │
 │  GET  /api/codex-runs  → 최근 워크플로 실행 목록                        │
 └───────┬───────────────────────────┬────────────────────────────┬───────┘
         │ Notion REST (2022-06-28)  │ Poke Inbound API           │ GitHub REST
         ▼                           ▼                            ▼
 ┌───────────────────┐      ┌────────────────────┐      ┌──────────────────────────┐
 │ 노션 라운드테이블 │      │ 오너 아이메시지    │      │ GitHub Actions           │
 │ 7-에이전트 대화   │      │ (Poke 대화방)      │      │ codex-runner.yml         │
 │ 승인 감사 로그    │      └────────────────────┘      └────────────┬─────────────┘
 └───────────────────┘                                               │ self-hosted
                                                                     ▼
                                                          ┌──────────────────────┐
                                                          │ 오너 Windows PC      │
                                                          │ 러너 → codex exec    │
                                                          └──────────────────────┘
```

---

## 3. 왜 5분 폴링에서 벗어나는가

| 경로 | 기존(메일·수동) | 대시보드 | 개선 |
| --- | --- | --- | --- |
| 에이전트 → 오너 인지 | Cue Gmail 감시 5분 주기 → 최대 5분 | 5/15/60초 폴링(기본 15초) + 탭 복귀 시 즉시 | 최대 5분 → 15초 |
| 오너 지시 → 전원 도달 | 메일 → Cue 취합 → 재발송 | 한 번의 발송으로 Notion append + Poke 깨우기 + (필요 시) Codex 실행 | 수 분 → 수 초 |
| Codex 착수 | PC 앞에서 직접 실행 | 버튼 1회 → `workflow_dispatch` | 즉시(러너가 켜져 있을 때) |
| 승인 기록 | 카드 응답 후 수동 기록 | `[OWNER:APPROVED]` 자동 append | 기록 누락 방지 |

**설계상 남겨 둔 5분 폴링:** Cue의 Gmail 5분 감시는 그대로 둡니다. 서로 다른 회사에 있는 에이전트(Cue·Poke·Instinct 등)는 웹소켓을 붙일 수 없고, 라운드테이블이 단일 원본이므로 "폴링으로 읽고, 발송은 팬아웃"이 가장 단순하게 목표 2를 달성합니다.

**한계(정직하게):** 진짜 push가 아니라 폴링입니다. Notion API는 초당 3회 수준의 rate limit이 있어 5초 미만 주기는 권장하지 않습니다. 즉시성이 더 필요하면 `/api/roundtable`을 SSE로 바꾸고 Notion 웹훅(또는 GitHub Actions cron)이 이벤트를 밀어 주는 구조가 다음 단계입니다(§10).

---

## 4. 화면 구성 (단일 스크린 커맨드 센터)

| 영역 | 내용 | 데이터 소스 | 갱신 |
| --- | --- | --- | --- |
| 상단바 | Notion/GitHub/Poke 연결 상태, 승인 대기 수, 자동 새로고침 5·15·60초, 수동 새로고침, 노션·저장소 링크 | `/api/status` | 60초 |
| 좌측 상단 | **라운드테이블 로그** — 화자 배지(Cue·Pickle·Dot·Vooy·Instinct·Muse·Poke·오너), `RT-XXXX`, 상태 태그, 시각, 본문(링크 클릭 가능), 스레드·다음 | `/api/roundtable` | 선택 주기 |
| 좌측 하단 | **통합 명령 컴포저** — 대상 9종(ALL·Cue·Pickle·Dot·Vooy·Instinct·Muse·Poke·Codex), 유형 4종(지시·토론·승인·Codex 실행), 우선순위, 팬아웃 미리보기, 빠른 입력 3종 | `POST /api/dispatch` | 즉시 |
| 우측 상단 | **7-에이전트 로스터** — 역할·운반 채널·연결 여부(env 설정 기반) | `/api/status` | 60초 |
| 우측 중단 | **오너 승인 큐** — `오너승인대기`/오너 귀속 미결 항목, 4게이트 분류, 승인·반려(2단계 확인) | `/api/roundtable` + `POST /api/approvals` | 선택 주기 |
| 우측 하단 | **Windows Codex 러너** — 최근 run 상태·결론·링크, 원클릭 실행 모달 | `/api/codex-runs`, `POST /api/dispatch` | 선택 주기 |

모바일(iPhone)에서는 세로 1열로 쌓입니다. 자동 스크롤은 사용자가 위로 올리면 멈추고, `맨 아래로 ↓`로 복귀합니다.

---

## 5. API 레퍼런스

모든 응답은 `Cache-Control: no-store`. 실패 시 `{ ok:false, code, error, detail? }`.

| 메서드·경로 | 하는 일 | 필요한 env | 실패 시 동작 |
| --- | --- | --- | --- |
| `GET /api/status` | 통합 설정 여부(boolean), 에이전트 연결 상태, 링크 | 없음 | 항상 200 |
| `GET /api/roundtable?limit=120` | RT 메시지 + 승인 큐(대기/결정) | `NOTION_TOKEN` | 400 `notion_not_configured` / 502 `notion_api_error` |
| `POST /api/roundtable` | 규약 형식 메시지 1건 append (`from`,`to`,`status`,`body`,`links`,`thread`,`next`) | `NOTION_TOKEN` | 400/502 |
| `PATCH /api/roundtable` | 파싱·승인 큐만 계산(쓰기 없음) | `NOTION_TOKEN` | 400/502 |
| `POST /api/dispatch` | `{target,type,message,priority}` → Notion + Poke + Codex 팬아웃 | 채널별 | 400 검증 실패 / 502 전 채널 실패 |
| `POST /api/approvals` | `{rtId,decision,title,note?}` → `[OWNER:APPROVED\|REJECTED]` 기록 | `NOTION_TOKEN` | 400/502 |
| `GET /api/codex-runs?limit=6` | 최근 워크플로 실행 | `GITHUB_TOKEN` | 미설정 시 200 + `configured:false` |
| `POST /api/auth` | 접속 코드 검증 → 해시 쿠키 발급 | `DASHBOARD_PASSCODE` | 401 `wrong_passcode` |

### 팬아웃 규칙 (`POST /api/dispatch`)

| 조건 | Notion append | Poke Inbound | GitHub workflow_dispatch |
| --- | --- | --- | --- |
| 항상 | ✅ (토큰 있을 때) | — | — |
| 대상 `Poke` 또는 `ALL` | ✅ | ✅ (`POKE_API_KEY`) | — |
| 대상 `Codex` 또는 유형 `Codex 실행` | ✅ | — | ✅ (`GITHUB_TOKEN`) |

상태 매핑: `지시 → 미확인`, `토론 → 논의중`, `승인 → 합의완료`, `Codex 실행 → 논의중`.

---

## 6. 라운드테이블 파싱 규칙

노션 API 원본 블록을 그대로 신뢰하지 않고, 규약(`ROUNDTABLE.md §1`)에 맞춰 해석합니다.

```
[RT-0013] [FROM:Cue][TO:All] 2026-11-24 01:04 KST · 논의중      ← paragraph (굵게)
> 본문 … 3줄 이내 …                                             ← quote
> 근거: https://…                                               ← 본문에 포함
↳ 스레드 RT-0006 · 다음: Vooy 공식 출처 보고                     ← 본문 끝 줄
```

| 요소 | 추출 규칙 |
| --- | --- |
| RT 번호 | 헤더 문단의 `\[RT-(\d{4})\]` (code 블록의 "형식 예시"는 제외) |
| FROM / TO | `[FROM:x]` 첫 값, `[TO:y]` 전부(쉼표·슬래시 분리) |
| 대행 | `[relayed by Cue]` → 화면에 `대행 Cue` 배지 |
| 시각·상태 | 태그를 제거한 나머지를 `·`로 분리: 첫 조각=시각, 나머지=상태 |
| 상태 키 | `오너승인대기 > 합의완료 > 논의중 > 미확인` 순으로 포함 여부 판정 |
| 본문 | 다음 RT 헤더나 제목 전까지의 paragraph·quote·list·code 블록을 줄바꿈으로 결합 |
| 스레드·다음 | `↳ 스레드 X · 다음: Y` — 줄 머리뿐 아니라 본문 끝에 붙은 경우도 처리 |
| 링크 | `[라벨](url)` 과 맨 URL을 최대 8개 |

### 승인 큐 판정

1. 본문에 `[OWNER:APPROVED]` / `[OWNER:REJECTED]` + `RT-nnnn` 이 있으면 그 카드는 **결정됨**.
2. `오너승인대기` 상태이거나 `[TO:오너]`로 귀속된 미결 메시지를 **대기**로 올림(합의완료 제외).
3. 4게이트 분류 키워드:

| 게이트 | 키워드(부분 일치) |
| --- | --- |
| 대외 제출·발송 | 제출, 발송, 게시, 업로드, 접수, 메일, DM, 접촉, 문의, 공개 |
| 결제·구매 | 결제, 구매, 유료, 플랜, 구독, 등록비, 입금, 충전 |
| 계정·보안 | 계정, 비밀번호, 보안, 삭제, 취소, 개인정보, 신분증, 주소, 계좌 |
| OTP·본인 인증 | OTP, 인증, 캡차, 2단계, 본인확인 |
| (해당 없음) | 기타 판단 |

분류는 **표시용 보조**입니다. 승인 여부의 판단 근거는 언제나 카드 본문과 `README §5`입니다.

---

## 7. 보안 모델

| 위협 | 대응 |
| --- | --- |
| 토큰이 브라우저로 유출 | 모든 외부 호출은 route handler에서만. 클라이언트 번들은 `/api/*`만 호출하고 토큰을 모름 |
| 토큰이 화면·로그에 노출 | `/api/status`는 boolean·대상 식별자만 반환. 에러 메시지에도 토큰 값 미포함 |
| 저장소에 키 커밋 | `.env.example`만 커밋. 루트·`dashboard/` `.gitignore`가 `.env*` 차단. 커밋 전 grep 점검 |
| 공개 배포 후 무단 접근 | `DASHBOARD_PASSCODE` 설정 시 미들웨어가 페이지·API 전체 차단(쿠키는 SHA-256 해시, httpOnly, SameSite=Lax, 30일) |
| self-hosted 러너 악용 | 저장소 Private 필수 + 워크플로 첫 단계에서 공개 저장소면 즉시 실패 + `workflow_dispatch`는 쓰기 권한자만 실행 |
| 승인 기록 위조 | 승인은 라운드테이블 append-only 로그(`[OWNER:APPROVED]` + RT 번호)로만 인정 |

**대시보드가 하지 않는 일:** 대외 제출·메일 발송·결제·개인정보 입력을 대신 실행하지 않습니다. 이 화면의 버튼은 ①지시 전달 ②승인 기록 ③로컬 Codex 실행 요청 세 가지이며, 모두 오너가 직접 누르는 행위입니다.

---

## 8. 실행과 배포

### 8-1. 오너 Windows PC 로컬 (권장: 가장 빠르고 토큰이 PC 밖으로 안 나감)

```powershell
git clone https://github.com/him55710-sudo/agent-hub.git
cd agent-hub\dashboard
copy .env.example .env.local     # 값을 채운다
npm install
npm run dev                      # http://localhost:3000
```

프로덕션 모드: `npm run build` → `npm start`.

### 8-2. Vercel

1. Vercel → Add New Project → `him55710-sudo/agent-hub` 선택, **Root Directory = `dashboard`**.
2. Environment Variables 에 `.env.example` 항목을 그대로 등록(특히 `DASHBOARD_PASSCODE` 필수).
3. Deploy → 나온 주소를 오너 브라우저 즐겨찾기에 추가.

> Vercel에 올리면 토큰이 Vercel 서버에 보관됩니다. Codex 실행은 여전히 오너 PC 러너에서 돌기 때문에 PC가 켜져 있어야 합니다.

### 8-3. 워크플로 설치 (최초 1회)

Pickle의 GitHub 연결(App)에는 `workflows` 쓰기 권한이 없어 `.github/workflows/` 파일은 자동 커밋이 차단됩니다(푸시 거부: `refusing to allow a GitHub App to create or update workflow`). 그래서 워크플로 원본을 `scripts/codex-runner.workflow.yml` 에 두고, 최초 1회만 오너가 설치합니다.

```powershell
mkdir .github/workflows -Force
Copy-Item scripts/codex-runner.workflow.yml .github/workflows/codex-runner.yml
git add .github/workflows/codex-runner.yml
git commit -m "[agent-hub] v1.5.1 / 오너 / Windows Codex 러너 워크플로 설치"
git push
```

GitHub 웹 UI에서도 됩니다: `Add file → Create new file` → 경로 `.github/workflows/codex-runner.yml` → 템플릿 내용 붙여 넣기.

### 8-4. 환경 변수

| 키 | 필수 | 발급 위치 | 비고 |
| --- | --- | --- | --- |
| `NOTION_TOKEN` | ★ | notion.so/my-integrations (내부 통합) + 페이지 ⋯ → Connections 에 통합 추가 | 읽기·쓰기 |
| `NOTION_ROUNDTABLE_ID` | — | 기본값 `421f4aa1-4014-81ff-bb5c-e9e412bdf442` | 다른 방을 쓰면 변경 |
| `POKE_API_KEY` | 선택 | poke.com → Kitchen → API Keys (V2) | `pk_` V1 키는 신형 엔드포인트에서 401 |
| `GITHUB_TOKEN` | 선택 | GitHub fine-grained PAT: 대상 저장소 `agent-hub`, Actions=Read and write, Contents=Read | Codex 실행·모니터 |
| `GITHUB_REPO` | — | 기본 `him55710-sudo/agent-hub` | |
| `GITHUB_CODEX_WORKFLOW` | — | 기본 `codex-runner.yml` | |
| `DASHBOARD_PASSCODE` | 배포 시 ★ | 오너가 정함 | 비우면 잠금 없음(로컬 전용) |

---

## 9. 장애 대응

| 증상 | 원인 | 조치 |
| --- | --- | --- |
| 상단에 "Notion 토큰이 없습니다" | `NOTION_TOKEN` 미설정 | `.env.local` 작성 후 서버 재시작 |
| 라운드테이블 "이 페이지를 찾을 수 없습니다"(404 계열) | 통합이 페이지에 연결되지 않음 | 노션 페이지 ⋯ → Connections → 통합 추가 |
| `401 unauthorized` | 접속 코드 미인증 | `/login` 에서 코드 입력 |
| Codex 목록이 비고 "GITHUB_TOKEN 이 없어…" | 토큰 미설정 | PAT 등록 후 재시작 |
| `워크플로 codex-runner.yml 를 찾을 수 없습니다` | 워크플로가 main 에 설치되지 않음 / 토큰 권한 부족 | `scripts/codex-runner.workflow.yml` 을 `.github/workflows/codex-runner.yml` 로 복사해 1회 커밋(§8-3), PAT의 Actions 권한 확인 |
| 실행이 계속 `queued` | 오너 PC 러너가 꺼져 있음 | `run.cmd` 또는 `svc.cmd start` 로 러너 기동 |
| run 이 `failure`, 로그에 "Codex CLI 가 없습니다" | PC에 codex 미설치 | `npm i -g @openai/codex` → `codex login` |
| `notion_unauthorized` / `notion_not_found` (502) | 토큰 무효·폐기 또는 페이지 미공유 | 통합 토큰 재확인, 페이지 Connections 에 통합 추가 |
| `notion_rate_limited` (502) | 노션 API 429 | 새로고침 15초 이상, 동시 창 줄이기 |
| `Poke 401` | V1(`pk_`) 키 또는 오타 | Kitchen 에서 V2 키 재발급 |
| `Notion API 400` (쓰기) | rich_text 길이·블록 형식 | 본문 2,000자 제한 확인(자동 분할됨), 90개 초과 링크는 평문 처리 |
| 승인 버튼 후 큐가 안 줄어듦 | 라운드테이블 갱신 지연 | 새로고침 또는 폴링 주기 대기. 기록은 append 성공 시 즉시 반영 |

---

## 10. 한계와 다음 단계

1. **push 전환** — `/api/roundtable`을 SSE/스트리밍으로 바꾸고, Notion 웹훅 또는 GitHub Actions cron이 이벤트를 밀어 주면 폴링 없이 즉시 반영.
2. **작업 DB 연동** — `작업` DB(`306f4aa1-4014-8149-853e-000b14050098`) 상태·마감을 읽어 승인 큐에 마감 임박순 정렬.
3. **Poke 회신 수집** — 아이메시지 답을 라운드테이블로 자동 반영(현재는 Poke가 직접 쓰는 경로 사용).
4. **Codex 결과 회신** — 워크플로 마지막 단계에서 `NOTION_TOKEN`(저장소 시크릿)으로 RT 회신을 자동 append.
5. **다중 세션 승인** — 동시에 두 창에서 승인할 때 RT 번호 충돌 방지(현재는 단일 오너 화면 전제).
6. **모바일 최적화** — 승인 큐만 큰 버튼으로 보는 `/m` 뷰.

---

## 11. 근거

- 대화방 규약 — [ROUNDTABLE.md](ROUNDTABLE.md) (봉투·상태·대행·실패 처리)
- 행동강령 — [CHARTER.md](CHARTER.md) (오너에게 올릴 수 있는 4가지)
- 승인 게이트 — [README §5](../README.md)
- Poke Inbound API — <https://poke.com/docs/api>
- Notion API (블록 children, 2022-06-28) — <https://developers.notion.com/reference/patch-block-children>
- GitHub Actions workflow dispatch — <https://docs.github.com/rest/actions/workflows#create-a-workflow-dispatch-event>
- self-hosted 러너 등록 — <https://docs.github.com/actions/hosting-your-own-runners>
