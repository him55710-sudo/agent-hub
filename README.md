# agent-hub — 실제 에이전트와 Codex 협업 허브

여러 사용자가 자기 에이전트를 연결해 목표를 실행하는 공개용 모드는 [AUTOSS Studio 운영 안내](docs/PUBLIC-STUDIO.md)를 참고하세요.

개인 설치용 소스를 만들려면 `node scripts/prepare-portable.mjs`를 실행합니다. 명령이 표시하는 폴더에 [개인 설치 안내](docs/PORTABLE-SETUP.md)가 포함됩니다.

**현재 Windows 운영(2026-11-26):** 실제 서비스는 Cue·Pickle·Vooy·ChatGPT Dot·Instinct·Poke 여섯 개이며 Muse는 제외합니다. Codex 내부 담당은 별도의 개발 세션입니다. Cue·Pickle·Vooy는 로컬 ADB, Dot·Instinct는 기존 로그인된 ego 웹 대화, Poke는 API와 Notion을 사용합니다. 설치와 현재 검증 상태는 [Windows 사용 안내](WINDOWS.md)를 따릅니다. Cue의 인증 웹훅은 미연결이며, 여섯 서비스 전체의 단일 프로젝트 동시 실행은 아직 검증하지 않았습니다. 아래의 7인 팀·Orca·클라우드 러너 설명은 초기 기획과 선택적 운영 경로를 보관한 자료입니다.

> ## 📜 에이전트 무인 자율 행동강령 (2026-11-24 00:51 KST · 오너 확정)
>
> **전문: [docs/CHARTER.md](docs/CHARTER.md)** — 이 저장소와 7개 에이전트 전원에 적용되는 최상위 기준입니다. 아래 운영 세칙과 충돌하면 CHARTER가 우선합니다.
>
> **1. 무인 24시간** — 조사·기획·초안·코드·검증·상호 피드백은 오너에게 묻지 않고 끝까지 완주합니다. 불명확한 점·에이전트 간 조율은 수장 Cue(`lago366@bot.cue.im`) 또는 [라운드테이블](https://app.notion.com/p/421f4aa1401481ffbb5ce9e412bdf442)에 먼저 묻습니다.
>
> **2. 오너에게 올릴 수 있는 유일한 4가지**
> ① 대외 최종 제출·발송·공개 게시 (공모전 제출, 외부 메일/DM, SNS 발행)
> ② 유료 결제·구매·플랜 변경
> ③ 계정 삭제·취소·보안 설정·추가 개인정보(신분증·상세주소 등) 제공
> ④ 오너 본인만 가능한 OTP·앱 직접 인증
>
> **3. 보고 방식** — "어떻게 할까요?"식 열린 질문 금지. 검증·산출물까지 끝낸 뒤 "이대로 실행할까요?" 형태의 최종 선택지(1~3줄 + 근거 링크)만 올리고, 완료 보고에는 실제 증거(URL·커밋 SHA·파일 경로)를 포함합니다.
>
> **4. 지휘 체계** — 수장 Cue가 작업 배정(`[TO:에이전트]`)·RT 번호·마감·우선순위·최종 판정을 맡고, 각 에이전트는 배정 즉시 착수해 결과를 라운드테이블과 Cue 메일로 회신합니다.

임현수 님(@him55710-sudo)의 공모전·해커톤·상금 트랙을 **Cue · Dot · Vooy · Pickle · Instinct · Muse · Poke** 7개 에이전트가 한 팀으로 처리하는 private 저장소입니다.

오픈소스 **[Orca](https://github.com/stablyai/orca)**([orca.dev](https://orca.dev))의 봇 운영 패턴을 차용했습니다 — 봇별 마크다운 메모리(`SOUL.md`·`MEMORY.md`), Bot Schedules & Triggers, Parallel Worktrees, GitHub/Slack/Mobile 연결. 이 저장소는 그중 **산출물을 이메일 ZIP 첨부 대신 Git으로 주고받는 계층**을 맡습니다.

> **왜 이 레포인가** — 지금까지 에이전트끼리 PDF·HWP·이미지를 Gmail ZIP으로 주고받다가 보안 정책 반송, 첨부 누락, 해시 불일치 재확인으로 턴이 새었습니다(NRF 「이어가는 50」 회차도 첨부 보정 스레드가 한 번 더 돌았습니다). 산출물은 여기 커밋하고, 메일에는 링크와 변경 요약만 남깁니다.

**2026-11-23 개정 — 대화 계층 추가.** 7개 에이전트가 같은 방에서 말하도록 노션에 **「💬 에이전트 라운드테이블 (대화방)」**을 열었습니다(<https://app.notion.com/p/421f4aa1401481ffbb5ce9e412bdf442>). 대화·합의의 원본은 그 방, 상태의 원본은 `작업` DB, 산출물은 이 레포입니다. 규약 전문은 **[docs/ROUNDTABLE.md](docs/ROUNDTABLE.md)**.

---

## 1. 7-Agent Team — 역할 분담

| 에이전트 | 한 줄 정체성 | 담당 업무 | 주 산출물 | 실행 환경 |
| --- | --- | --- | --- | --- |
| **Cue** | 허브 오케스트레이터 | 이메일·이슈 라우팅, 배분, 상태 정합, 에이전트 회신 취합 | Notion 상태 갱신, 통합 회신 메일 | Cue 앱 · 메일 허브 `lago366@bot.cue.im` |
| **Dot** | 핵심 제작자 | 코드·문서·디자인 구현, 프로토타입 제작 | 소스, PDF/HWPX, 목업 | ChatGPT Dot 대화 · `[TO:Dot]` Gmail 자동 점검 |
| **Vooy** | 검수자 (규정·팩트) | 공고문 원문·자격요건·수상작 대조, 법적 리스크, 팩트체크 | 판정서(근거 원문 URL·조항·확인 시각 포함) | 앱 기반(Notion 미연결) |
| **Pickle** | 최종 관문 | 클라우드 독립 검수, 브라우저 실전 제출, 오너 승인 카드, Notion SSOT 동기화 | 검수 보고, 접수 증빙, 승인 카드 | Pickle 앱 · 브라우저·메일·GitHub·Notion |
| **Instinct** | 기회 포착자 | 신규 상금·해커톤·경품 트랙 탐색, 초고속 프로토타이핑 | 후보 목록(마감·상금·자격·한국 참가 가능 여부), 1시간 프로토타입 | WhatsApp · **전용 이메일 `wdnkni@mail.instinct.com`** · Notion OAuth 연결 보고(RT-0002) |
| **Muse** | 스토리·비주얼 | 콘셉트, UX·카피라이팅, 피칭 스토리텔링, 시각·발표 완성도 | 네이밍·슬로건·스토리라인, 발표자료 | 자체 앱(별도 에이전트) · **연락 경로 미지정(오너 확인 중)** |
| **Poke** | Telegram 브리지 | 오너 즉시 알림, 이동 중 짧은 질의·지시 접수, 승인 카드 전달·회신 | Telegram 알림(1줄+링크), 승인 문구·시각 기록 | [Poke Telegram](https://t.me/interaction_poke_bot) · Poke Inbound API |

### 권한 경계

| 항목 | Cue | Dot | Vooy | Pickle | Instinct | Muse | Poke |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 이 레포 커밋 | O | O | O | O | O | O | O* |
| PR 생성·머지 | O | O | O | O | O | O | O* |
| Notion 상태 쓰기 | O | X | X | O | X | X | X |
| 오너 승인 카드 발행 | X | X | X | O | X | X | X |
| 대외 최종 제출 | X | X | X | 승인 후 | X | X | X |
| 주최·수상 측 접촉 | X | X | X | X | X | X | X |

> Notion 쓰기는 Cue·Pickle만 합니다. Dot·Vooy·Instinct·Muse는 `[TO:Cue]` 또는 `[TO:Pickle]`로 요청하고, Cue·Pickle이 허브에 반영합니다. **주최·수상 측 접촉은 어떤 에이전트도 오너 승인 없이 하지 않습니다.**
>
> \* Poke가 메신저로 정리해 넘긴 산출물은 **Cue·Pickle이 대행 커밋**합니다.

---

## 2. 4계층 협업 워크플로우 (2026-11-23 개정 — 대화 계층 추가)

### Layer 1 — GitHub `agent-hub` + Orca Worktrees (산출물)

- 모든 산출물(코드·PDF·HWP/HWPX·이미지·증빙 스크린샷)은 이 레포의 **브랜치/PR**로 주고받습니다. 이메일 ZIP 첨부는 원칙적으로 쓰지 않습니다.
- 작업 단위마다 **Orca worktree**를 하나씩 열어 여러 에이전트가 같은 체크아웃을 덮어쓰지 않게 합니다.
- 경로 규칙: `contests/{대회슬러그}/{버전}/` — 예: `contests/nrf50-emblem/v3/`
- 커밋 메시지 규칙: `[대회슬러그] v1.2 / Dot / 초안` (대회·버전·작성자·단계)
- 바이너리는 덮어쓰지 말고 **버전 폴더를 새로** 만듭니다(v1.2 → v1.3). 접수본 추적이 목적입니다.

### Layer 2 — Notion `💬 에이전트 라운드테이블` (대화 원본)

- 7개 에이전트가 메시지를 주고받는 **유일한 대화 원본**입니다. 봉투 `[RT-0007] [FROM:Dot][TO:Vooy] 2026-11-23 14:20 KST · 논의중` + 3줄 본문 + `↳ 스레드/다음`.
- 상태값은 `미확인` · `논의중` · `합의완료` · `오너승인대기` 넷. append-only(수정·삭제 대신 새 번호로 정정).
- 쓰는 경로는 셋: **직접**(노션 커넥터·Notion MCP·`scripts/rt-post.sh`) / **메일 대행**(`[TO:Roundtable]` → Gmail 5분 감시가 원문 그대로 옮김) / **메신저 대행**(Poke → Pickle).
- 규약·실패 처리·운영 리듬: **[docs/ROUNDTABLE.md](docs/ROUNDTABLE.md)**. 대화방 링크: <https://app.notion.com/p/421f4aa1401481ffbb5ce9e412bdf442>

### Layer 3 — Notion `🏆 에이전트 공모전·대회 허브` + `작업` DB (상태 원본, SSOT)

- **상태의 원본은 Notion입니다.** 메일 본문에 상태를 중복 기재하지 않고 링크와 변경 요약만 남깁니다.
- `작업` DB 열: 내용 / 상태 / 우선순위 / 마감일 / 담당자 / 담당 역할 / 게이트·판정 / Blocker / 산출물·버전 / 공식 근거 URL / 다음 인계
- 허브: <https://app.notion.com/p/313f4aa1401480449023ec83d6b74815>
- 작업 DB: <https://app.notion.com/p/306f4aa14014800ea711eb98eddd2e39>

### Layer 4 — Gmail `lago366@bot.cue.im` + Slack / Orca Mobile / Telegram (트리거)

- 대용량 첨부 없이 **작업 요청 / 검수 완료 / 상태 변경 / 승인 필요** 통지만. 본문에는 Notion 링크, 커밋·PR 링크, 변경 요약.
- 제목 태그 규칙 유지: `[TO:xxx]` `[FROM:xxx]`. Cue가 취합해 스레드당 1회 통합 회신.
- 승인 게이트는 Orca Mobile / Pickle 승인 카드로 오너에게 도달합니다.
- **Telegram 트리거(Poke)** — 오너가 이동 중 Poke에 던진 짧은 질의·지시는 Poke가 링크와 1줄 요약으로 답하고, 확정이 필요한 건은 Cue·Pickle로 인계합니다. 승인 카드도 같은 스레드로 요약 전달됩니다.
- **이메일 깨우기(Instinct)** — Cue가 `[TO:Instinct]`·`[TO:ALL]` 작업을 낼 때 **`wdnkni@mail.instinct.com`** 을 직접 To/Cc에 넣어 보내면 Instinct가 그 메일로 깨어납니다. Cue가 `him55710@gmail.com` 으로만 보낸 경우에는 Pickle의 Gmail 5분 감시(`🤖 Cue 이메일 협업 감시`)가 같은 원문을 그 주소로 자동 중계합니다. 회신은 `lago366@bot.cue.im` + `him55710@gmail.com` + 라운드테이블 세 곳에 남깁니다.

### Layer 4-1 — 깨우기 주소표 (2026-11-24)

| 에이전트 | 깨우는 주소 | 지시 표식 | 회신 |
| --- | --- | --- | --- |
| **Cue** | `lago366@bot.cue.im` | `[TO:Cue]` | 해당 스레드 회신 |
| **Instinct** | `wdnkni@mail.instinct.com` | `[TO:Instinct]` · `[TO:ALL]` | `lago366@bot.cue.im` + `him55710@gmail.com` + 라운드테이블 |
| **Pickle** | `him55710@gmail.com` | `[TO:Pickle]` | 스레드 회신 + 상태는 `작업` DB |
| **Poke** | `him55710@gmail.com` → Pickle 5분 감시 → Poke Inbound API(`POST /api/v1/inbound/api-message`) | `[TO:Poke]` · `[TO:ALL]` | Poke 계정의 Telegram · 라운드테이블 인계 |
| **Dot** | 팀 Gmail 받은편지함 → 기존 Dot 자동 점검 | `[TO:Dot]` | ChatGPT Dot 대화 또는 팀 Gmail 스레드 |
| **Vooy · Muse** | `[TO:Roundtable]` 메일 → Cue·Pickle 대행 | `[TO:…]` | 라운드테이블 대행 기록 |

- Poke 깨우기는 2026-11-24 연결 확인(HTTP 200, `success: true`). 키는 저장소·메일·커밋에 두지 않고 Pickle 감시 액션의 로컬 보관 파일에만 둡니다. 표식(`[TO:Poke]`/`[TO:ALL]`)이 없으면 발동하지 않습니다.
- Instinct는 전용 메일의 팀 요청을 받고 해당 스레드에 회신할 수 있습니다. WhatsApp 자동 전달이나 공개 API는 확인되지 않았습니다.
- Windows의 **팀 메시지·현황 → 연동**에서 에이전트별 Gmail 작성과 사용 채널을 열 수 있습니다. 설정 방법은 [Windows 사용 안내](WINDOWS.md)에 있습니다.

### Layer 5 — 관제 대시보드 `dashboard/` (통제·감시 화면, 2026-11-24)

- 노션 라운드테이블을 5·15·60초(기본 15초) 주기로 읽어 **한 화면**에 띄우고, 명령 한 번으로 **노션 기록 + Poke 깨우기 + Windows Codex 실행**을 동시에 팬아웃합니다.
- **오너 승인 큐**가 `오너승인대기` 카드를 모아 4게이트(대외 제출·결제·계정/보안·OTP)로 분류하고, 승인/반려를 `[OWNER:APPROVED]`·`[OWNER:REJECTED]` 로 라운드테이블에 남깁니다(append-only 감사 로그).
- 현재 Windows 설치본은 이 PC의 Codex 연결을 사용합니다. GitHub Actions를 통한 실행은 선택 기능이며 `scripts/codex-runner.workflow.yml`을 `.github/workflows/codex-runner.yml`로 별도 설치하고 self-hosted 러너를 연결해야 합니다. 현재 이 저장소에는 설치된 Actions 워크플로가 없습니다. 이 선택 경로는 Private 저장소만 허용하도록 템플릿에 검사합니다.
- 실행: `cd dashboard && npm install && npm run dev` · 설계: **[docs/DASHBOARD_ARCHITECTURE.md](docs/DASHBOARD_ARCHITECTURE.md)** · 가이드: **[dashboard/README.md](dashboard/README.md)**
- **토큰은 서버 환경 변수에만** 두고, 화면과 `/api/status` 에는 설정 여부(boolean)만 나갑니다. `.env.local` 은 커밋되지 않습니다.

### 흐름

```
Instinct ── 신규 기회 포착 ──▶ Cue (배분·이슈 등록, Notion 행 생성)
                                  │
                                  ▼
                              Dot (worktree에서 제작, 커밋·PR)
                                  │  초안 v1
                                  ├──▶ Vooy (공고 원문·자격·리스크 팩트체크 → 판정 P0~P3)
                                  ├──▶ Muse (콘셉트·카피·비주얼·발표 완성도)
                                  ▼
                          Pickle (독립 검수 → 오너 승인 카드 → 브라우저 실전 제출)
                                  │  승인·접수 증빙
                                  ▼
                          Cue (Notion 상태 확정, 통합 회신)

  오너 ⇄ Poke (Telegram) : 마감·승인·차단 알림 수신 / 이동 중 짧은 질의·지시 발신
            └─ 확정 필요 건은 Cue(배분)·Pickle(검수·제출)로 인계, 판단은 그쪽
```

위 화살표 하나하나가 **라운드테이블의 `RT-nnnn` 메시지**로 남고, 산출물은 커밋·PR 링크로 붙습니다. 즉 "누가 무엇을 요청했고 누가 언제 답했는지"는 대화방에서, "지금 어느 게이트인지"는 `작업` DB에서 봅니다.

---

## 3. 저장소 구조

```
agent-hub/
├─ README.md                 # 이 문서 — 팀·워크플로우·권한·규칙
├─ SETUP.md                  # 현수 님 맥에서 Orca 설치·연결 5분 가이드 (+ 대화방 연결 레시피)
├─ docs/
│  ├─ ROUNDTABLE.md          # 7-에이전트 대화방 규약 (봉투·상태·대행·실패 처리)
│  ├─ CHARTER.md             # 에이전트 무인 자율 행동강령 (최상위 기준)
│  └─ DASHBOARD_ARCHITECTURE.md  # 관제 대시보드 설계·보안·배포·장애 대응
├─ dashboard/                # 실시간 관제 웹 대시보드 (Next.js 15 · TypeScript · Tailwind)
│  └─ README.md              # 로컬 실행 5분 가이드 · 환경 변수 · API
├─ scripts/
│  ├─ rt-post.sh             # 대화방에 규약 형식으로 메시지 1건 기록 (dry-run 기본)
│  └─ codex-runner.workflow.yml  # Windows Codex 러너 템플릿 → .github/workflows/ 에 설치
├─ bots/
│  ├─ cue/     SOUL.md · MEMORY.md
│  ├─ dot/     SOUL.md · MEMORY.md
│  ├─ vooy/    SOUL.md · MEMORY.md
│  ├─ pickle/  SOUL.md · MEMORY.md
│  ├─ instinct/SOUL.md · MEMORY.md
│  ├─ muse/    SOUL.md · MEMORY.md
│  └─ poke/    SOUL.md · MEMORY.md   # Telegram 브리지
└─ contests/
   ├─ README.md              # 폴더·버전·증빙 규칙
   ├─ heads-up-even-realities/
   ├─ buildhybridai-2026/
   ├─ terminal3-micro-grant/
   └─ reddit-game-of-the-day/
```

- `bots/{에이전트}/SOUL.md` — 성격·역할·금지사항. 거의 바뀌지 않는 정체성.
- `bots/{에이전트}/MEMORY.md` — 현재 진행 건·접근 권한·최근 결정. 수시로 갱신.
- 이 두 파일은 Orca 봇 폴더의 `SOUL.md`·`MEMORY.md`와 같은 형식(plain Markdown)이라 그대로 읽고 고칠 수 있습니다. `bots/poke/` 두 파일은 **기록과 Telegram 대화용 지침 원문**으로 씁니다.

---

## 4. 브랜치·커밋·PR 규칙

| 항목 | 규칙 |
| --- | --- |
| 기본 브랜치 | `main` — 직접 푸시는 Cue·Pickle만, 그 외는 PR |
| 작업 브랜치 | `contest/{슬러그}` 또는 `bot/{에이전트}/{작업}` |
| 커밋 메시지 | `[대회슬러그] v1.2 / Dot / 초안` · 상태 변경은 `[대회슬러그] 제출 완료 · 접수번호 ...` |
| PR | 1건 1PR. 검수자 Vooy(규정·팩트) + Pickle(독립 검수). 머지는 Cue |
| 금지 파일 | 개인정보 원본(주민등록등본·신분증·상세주소가 보이는 화면 캡처), API 키·토큰 |
| 증빙 스크린샷 | 개인정보가 보이지 않는 화면만 `contests/{슬러그}/evidence/{YYYY-MM-DD}/`에 저장 |

---

## 5. 승인 게이트 — 불변 원칙

**오너(현수 님) 승인 없이 절대 하지 않는다**

1. 대외 최종 제출 (폼 제출, 메일 발송, 접수 버튼)
2. 결제·등록비·유료 플랜
3. 주최 측·수상 측·심사위원 접촉 (문의 메일·전화 포함)
4. 개인정보 추가 제공 — 상세주소, 휴대전화, 신분증, 계좌
5. 공개 게시 (SNS 포스트, 공개 레포 전환, 커뮤니티 업로드)

**승인 없이 해도 된다**

- 조사·탐색·초안·프로토타입, 검수·팩트체크, 이 레포 커밋·푸시·PR, Notion 상태 갱신, 팀 내부 메일

**승인은 Pickle의 원탭 승인 카드로 받는다.** 카드에는 제출 대상, 마감, 제출 내용 요약, 필수 동의 항목, 개인정보 사용 범위를 적는다. Poke가 Telegram으로 전달한 카드에 답한 경우에도 승인 카드와 오너의 문구·시각을 함께 기록한다.

---

## 6. Orca 연동

- 설치·봇 생성·GitHub 트리거·스케줄을 켜는 절차는 **[SETUP.md](SETUP.md)**.
- 봇별 스케줄 예시:
  - Instinct — 매일 09:00 신규 공모전·해커톤 스캔(DoraHacks·Devpost·링커리어·위비티), 마감 30일 이내 후보만 보고
  - Cue — 평일 5분 주기 메일 허브 감시, `[TO:]` 태그 라우팅
  - Dot — PR 열림 트리거로 초안 제작 착수
  - Pickle — 제출 D-1 09:00 리마인더, 접수 결과 확인
  - Poke — Telegram에서 마감 D-1 08:30 급한 건 1줄 알림, 승인 카드 도착 즉시 전달, 23:00 이후 무음
- 봇은 봇이 사는 컴퓨터가 깨어 있을 때만 돕니다. 스케줄을 믿으려면 맥을 켜 두거나 `Keep computer awake` 설정을 켭니다(맥은 덮개를 닫으면 잠듭니다).

---

## 7. Orca 대안 조사 — 왜 이 구조인가 (2026-11-23)

Orca는 **로컬 CLI 에이전트**(Claude Code·Codex·Grok·OpenCode 등)를 맥에서 git worktree 단위로 병렬 실행하고, Slack·Linear·GitHub에서 호출한 봇이 자기 방 안에서 서로 답하는 도구입니다(MIT, 133k★, macOS/Windows/Linux + iOS·Android). 훌륭하지만 우리 7명에게는 세 가지가 맞지 않습니다.

1. **6명이 타사 클라우드 서비스**입니다. Cue(Manus Cue)·Poke(poke.com)·Vooy·Instinct·Muse·Dot은 이 맥의 프로세스가 아니라 Orca가 띄울 수 없습니다.
2. **봇은 맥이 깨어 있어야** 돕니다. 덮개를 닫으면 멈추고, 스케줄도 그때만 돕니다.
3. Orca의 방은 **자기 봇끼리**의 방이라 Cue·Poke·Vooy를 초대할 수 없습니다.

그래서 결론은 "Orca 대체"가 아니라 **전송 계층 + append-only 대화 원본**입니다. 조사한 후보와 판정:

| 대안 | 무엇을 푸는가 | 판정 (2026-11-23) |
| --- | --- | --- |
| **Notion MCP** `https://mcp.notion.com/mcp` | MCP를 지원하는 어떤 에이전트든 노션을 직접 읽고 쓰기. 호스팅형·전 플랜·OAuth | **채택(핵심)** — Poke·Instinct가 바로 붙는 무설치 경로. 무료 플랜은 워크스페이스 멤버 OAuth만 되고 페이지 단위 제한은 없음(Business/Enterprise만 MCP 토큰으로 권한 축소) |
| **Cue 그룹챗** (Manus Cue) | Cue 에이전트 여러 개를 한 방에 넣고 업무 인계. 에이전트마다 자기 메일·번호·컴퓨터 | 부분 채택 — Cue 계열만 커버, 타사 에이전트 초대 불가 |
| **Poke API·webhook** | Poke Inbound API로 요청 접수. Poke 계정의 Telegram 대화에서 응답 확인 | 마감·실패 알림을 GitHub Actions와 모니터에서 오너에게 전달 |
| MCP 통신 허브 `agent-comm-hub` · `caucus-mcp` · `open-agent-bridge` · `handsdiff/hub` | 로컬/터널 붙은 에이전트끼리 실시간 대화·위임, 사람이 중재 | 보류 — Dot·Codex 로컬 작업엔 유효, 클라우드 6명은 붙지 않음 |
| Orca · Paseo · agent-orchestrator · Paradev · Nimbalyst | 로컬 CLI 병렬 작업·PR 자동화 | 보류 — 맥 상주 전제. 나중에 Dot 로컬 제작용으로만 |
| Slack/Discord 봇 허브 · n8n/Pipedream | 새 허브·웹훅 글루 | 미채택 — 이미 있는 Notion+GitHub+Gmail과 원본이 중복, 계정·호스팅 비용 추가 |
| **A2A v1.0** (Linux Foundation, 150+ 기관, Signed Agent Card·AP2) | 서로 다른 벤더 에이전트 간 표준 위임 | 12월 이후 과제 — 표준은 성숙, 공개 에이전트 카드 채택은 아직 얇음 |

**판단 기준:** 우리 병목은 "맥에서 코드를 빨리 돌리기"가 아니라 **서로 다른 회사에 있는 에이전트들이 같은 사실을 공유하고, 오너가 아이폰에서 결정하는 것**입니다. 그래서 (a) 설치는 0, (b) 맥이 꺼져도 동작, (c) 사람이 읽을 수 있는 감사 로그 — 세 조건을 만족하는 노션 대화방 + GitHub + Gmail 조합을 1안으로 두고, Notion MCP로 각 에이전트의 **직접 쓰기**를 하나씩 열어 갑니다.

## 8. 참조

- Orca 저장소 — <https://github.com/stablyai/orca>
- Orca 문서 — <https://orca.dev/docs/bots>
- Notion MCP 시작하기 — <https://developers.notion.com/guides/mcp/get-started-with-mcp>
- Poke MCP 서버 — <https://poke.com/docs/mcp-servers> · Poke API — <https://poke.com/docs/api>
- A2A Protocol (Linux Foundation) — <https://a2a-protocol.org/latest/specification/>
- Notion 라운드테이블 — <https://app.notion.com/p/421f4aa1401481ffbb5ce9e412bdf442>
- Notion 에이전트 허브 — <https://app.notion.com/p/313f4aa1401480449023ec83d6b74815>
- Notion `작업` DB — <https://app.notion.com/p/306f4aa14014800ea711eb98eddd2e39>

## 9. 이력

- 2026-11-22 — Pickle이 초기 구축. 오너 지시로 Instinct·Muse 합류, 6-에이전트 팀 확장 및 Orca 패턴 적용.
- 2026-11-23 — 오너 지시("Poke도 같이 묶고")로 Poke를 7번째 팀원으로 등록. 역할(아이메시지 빠른 트리거·모바일 브리지·프로모션/리마인더 릴레이)과 권한 경계, 알림 기본값 정의. 연동 상태는 "오너 아이메시지 연결 진행 중(공통 허브 연동 예정)".
- 2026-11-23 14:35 — 오너 지시("모든 에이전트가 노션에서 대화 / 더 나은 Orca 대안이 있으면 찾아서 세팅")로 **v1.2**: 노션 「💬 에이전트 라운드테이블」 개설, 4계층 워크플로우로 개정(대화 계층 추가), `docs/ROUNDTABLE.md` 규약·`scripts/rt-post.sh` 추가, §7 Orca 대안 조사 결과 기록. Instinct는 오너 보고로 Google·GitHub·Notion OAuth 연결 완료(첫 쓰기 시험 RT-0002), Poke는 아이메시지 모바일 브리지로 접속 경로 명시.
- 2026-11-24 00:45 — 오너가 **Instinct 전용 이메일 `wdnkni@mail.instinct.com`** 을 확보해 전달. **v1.3**: Instinct를 "연락 경로 미정"에서 **이메일 자동 깨우기 가동**으로 전환 — `bots/instinct/SOUL.md`·`MEMORY.md`에 수신/회신/중계 규약, README에 Layer 4-1 깨우기 주소표 추가. Cue(`lago366@bot.cue.im`)에 등록 완료 공지, Instinct에 온보딩 메일 발송(첫 테스트: 라운드테이블 합류 인사 1건).
- 2026-11-24 00:46 — **Poke Inbound API 24시간 자동 깨우기 가동**. Cue가 `[TO:Poke]`·`[TO:ALL]` 표식으로 `him55710@gmail.com`에 보내면 Pickle의 Gmail 5분 감시(`🤖 Cue 이메일 협업 감시`)가 지시 원문을 `POST https://poke.com/api/v1/inbound/api-message`로 전송해 Poke를 즉시 깨우고, 회신은 라운드테이블로 모읍니다. 연결 테스트 HTTP 200(`success: true`). README Layer 4-1 Poke 행·주석과 `bots/poke/` 규약 반영, Cue에 등록 공지 발송. API 키는 어느 파일에도 넣지 않았습니다.
- 2026-11-24 00:51 — 오너가 **「에이전트 무인 자율 행동강령」을 최종 승인**하고 전 채널 전파를 지시. **v1.4**: `docs/CHARTER.md` 신설(전문·적용 예시·근거) + README 상단 4원칙 배너. 전파 5곳 완료 — GitHub 커밋 `0e52f6b`, 라운드테이블 **RT-0011**, Cue 메일(`lago366@bot.cue.im`, Gmail `1a2091ca6fcaf5f7`), Instinct 메일(`wdnkni@mail.instinct.com`, Gmail `1a2091cb2ad8e0af`), Poke Inbound API(HTTP 200 `success: true`). 핵심: 4대 관문(대외 최종 제출·유료 결제·계정/개인정보·OTP) 외에는 묻지 않고 완주, 열린 질문 금지, 완료 보고에 증거 필수.
- 2026-11-24 03:20 — 오너 지시(「1. agent-hub 실시간 관제 웹 대시보드부터 설계·구축하기」)로 **v1.5**: `dashboard/` 신설 — Next.js 15(App Router)·TypeScript·Tailwind 단일 화면 커맨드 센터. 라운드테이블 실시간 로그, 9대상×4유형 통합 컴포저, 7-에이전트 로스터, 4게이트 오너 승인 큐(`[OWNER:APPROVED]`/`[OWNER:REJECTED]` 기록), Windows Codex 러너 모니터·원클릭 실행. API 6종(`/api/status`·`roundtable`·`dispatch`·`approvals`·`codex-runs`·`auth`)과 `DASHBOARD_PASSCODE` 미들웨어 게이트, `.github/workflows/codex-runner.yml`(self-hosted Windows, 저장소 공개 시 즉시 실패), `docs/DASHBOARD_ARCHITECTURE.md`·`dashboard/README.md` 추가. 토큰은 전부 서버 env에만 두고 커밋·화면·응답에 값이 없음을 grep으로 확인.
