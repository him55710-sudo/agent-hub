# contests/ — 대회별 산출물 폴더 규칙

대회 한 건 = 폴더 하나. 접수본을 잃지 않는 것이 이 폴더의 목적입니다.

## 폴더 규칙

```
contests/{슬러그}/
├─ README.md              # 대회 요약: 공식 URL, 마감(KST), 상금, 자격, 제출 형식, 접수번호, 발표일
├─ v1/  v2/  v3/          # 버전 폴더 — 덮어쓰지 말고 새로 만든다
│  ├─ draft.md            # 본문·기획
│  ├─ final.pdf           # 제출본 (파일명에 제출일: nrf50_A_20261121.pdf)
│  └─ assets/             # 원본 이미지·폰트·소스
├─ evidence/{YYYY-MM-DD}/ # 접수 완료 화면, 확인 메일 PDF, 접수번호 조회 캡처
└─ notes.md               # 심사 기준 해석, Vooy 판정, 오너 결정 기록
```

- **슬러그**: 소문자·하이픈. 접수처에서 쓰는 이름이 아니라 팀이 부르는 이름.
- **버전**: 내용이 바뀌면 폴더를 새로 만든다. `v2_수정` 같은 이름 대신 `v3`.
- **증빙**: 개인정보(휴대전화·이메일·상세주소)가 보이지 않는 화면만. 보이면 마스킹 후 저장.
- **금지**: 주민등록등본 원본, 신분증, 계좌번호, API 키·토큰.
- 커밋 메시지: `[슬러그] v2 / Dot / 본문 초안`, `[슬러그] 제출 완료 · 접수번호 NRF50-1121-0387`

## 지금 열려 있는 주요 트랙

| 폴더 | 대회 | 접수처 | 마감 (KST) | 상금 |
| --- | --- | --- | --- | --- |
| `heads-up-even-realities/` | Heads Up: Even Realities | DoraHacks | 11/23 17:00 개시 ~ **11/30 04:59** | $10,000 USDT + G2 최대 10대 |
| `buildhybridai-2026/` | #BuildHybridAI 2026 (Firebase) | Devpost | **12/1 07:00** | 총 $30,000 |
| `terminal3-micro-grant/` | Terminal 3 Build+Scale Agent Micro Grant | DoraHacks | **12/25 00:59** | $1,800(상위 2팀) + T3 크레딧·GCP $100k 추천 |
| `reddit-game-of-the-day/` | Reddit's Game of the Day | Devpost (Devvit) | **12/9 11:00** | 총 $35,000 (1위 $15,000) |

> 위 값은 2026-11-22 13:40~13:43 KST에 각 공식 페이지에서 확인한 값입니다(상세·근거 URL·자격은 폴더별 `README.md`). **착수 직전과 제출 직전에 한 번 더 확인**하고, 확인 시각을 갱신합니다. Reddit은 오너의 계정·진행 여부 결정 대기입니다.

## 상태는 Notion에

이 폴더는 **파일만** 둡니다. 마감·단계·차단 사유·승인 대기 여부는 Notion `작업` DB가 원본입니다 — <https://app.notion.com/p/306f4aa14014800ea711eb98eddd2e39>
