# AUTOSS 운영 기록과 개선

로컬 Hub의 **Kirio → 활동·발송**에서 최근 28일의 요청과 회신을 한국 시간대별로 확인할 수 있습니다. **확인할 작업**은 연결이나 회신에 문제가 있는 단계로 이동합니다. 실제 서비스가 오래 걸리는 시간과 회신이 빠른 시간은 업무마다 달라지므로, 이 표에는 사용량이나 모델 토큰을 추정해서 넣지 않습니다.

**완료 회차 인계 분석**에는 실제 업무 요청을 시작한 시각부터 완료 회신까지 걸린 시간을 표시합니다. 당시 확정한 선행 작업 기록과 실제 시각을 대조할 수 있으면 선행 회신 이후 다음 업무를 시작할 때까지 기다린 시간도 보여 줍니다. 같은 에이전트와 연결 경로에서 90초 이상의 인계 대기가 두 회차 이상 관측되면 따로 표시합니다. 일시정지나 복귀가 포함된 인계 구간은 대기 시간 비교에서 제외합니다.

## 개선 적용 조건

- 완료 단계와 실제 수신 기록을 프로젝트·업무·에이전트로 대조합니다. 참고 자료 접수 확인과 수동 완료는 비교 표본에서 제외합니다. 확인할 수 있는 일시정지나 복귀가 있었던 구간도 제외합니다.
- 같은 에이전트의 오래된 표본으로 후보 대기 시간을 만들고, 이후 표본으로 현재 기준과 비교합니다. 첫 비교에는 표본 12건이 필요하고, 이후 비교에는 앞선 평가에서 사용하지 않은 회신이 4건 이상 필요합니다. 후보 점수가 개선되면 대기 표시를 바꿉니다. 기준은 3~30분 범위입니다.
- 후보를 적용한 시각을 저장하고 그 이후에 시작한 업무의 실제 회신을 8건 이상 모읍니다. 같은 새 표본에서 후보의 지연 점수가 이전 기준보다 1점 이상 나쁘면 이전 기준으로 복원합니다. 비교가 끝날 때까지 다른 후보를 적용하지 않습니다. 적용 시각이 기록되지 않은 이전 기준은 이 기능을 켠 뒤 시작한 업무부터 확인합니다.
- 요청을 시작한 시각을 한국 시간 기준 6시간 단위로 나눕니다. 각 구간에 대조한 완료 회신이 8건 이상 있을 때만 그 구간의 90% 회신 시간을 표시합니다.
- 발송이 확인된 미회신 건은 완료 표본과 별도로 시간대별로 집계합니다. 진행 중인 대기가 더 짧은 후보 기준을 이미 넘었다면 그 후보의 적용이나 유지 확정을 보류합니다. 장치를 연결하면 이 건수와 공통 기준 단축 보류 여부를 Vercel에서도 확인할 수 있습니다.
- 같은 시간대에서 과거 표본을 나눠 비교했을 때 공통 기준보다 나은 후보만 등록합니다. 후보 등록 후 같은 시간대에 시작한 새 업무의 실제 회신 8건이 개선을 확인하면 그 시간대에 적용합니다. 이후에도 새 업무 8건씩 재검증해 악화되면 공통 기준으로 돌아갑니다. 시간대는 업무 시작 시각으로 정하며, 공통 기준이 바뀌면 해당 시간대 후보도 다시 검증합니다.
- 실험과 적용 여부는 로컬 Hub의 `operations-review.json`에 보관합니다. 달라진 기준은 Inbox에 반영됩니다. 실제 발송, 승인, 표결 원문 및 프로그램 소스에 대한 권한은 기존 정책으로 관리합니다.

공동 증거를 준비하는 중 응답 시간이 만료되면 Hub가 그 회차의 Notion 원문을 다시 조회합니다. 접수된 원문 여섯 건이 일치한 뒤에만 같은 회차와 요청 번호를 재개하고, 투표 응답 시간을 다시 부여합니다. 수동 일시정지, 위험 검증 보류, 이미 발송을 시작한 회차는 이 절차의 대상에서 제외합니다.

Cue가 근거 검토 중이면 Hub가 현재 발송 요청을 보관한 Notion 페이지를 조회합니다. 발송 원문과 요청 번호가 일치하고 같은 번호의 보조 검토 기록에 확인 내용과 산출물이 있으면 회차 상세에 원문 링크를 표시합니다. 회차 집계와 공동 증거 확정은 같은 요청의 실제 완료 회신을 확인한 뒤 진행합니다.

Hub가 기존 Poke 개인 Telegram 대화를 확인한 경우, Poke는 다른 서비스와 함께 독립 투표를 시작할 수 있습니다. 개인 대화를 확인할 수 없으면 기존 공유 Notion 경로에서 다른 다섯 서비스의 회신을 기다립니다. 발송한 요청은 같은 응답 경로와 요청 번호로 확인합니다. Telegram이 응답을 여러 말풍선으로 보냈으면 Hub가 동일 대화의 연속 메시지와 종료 표지를 확인해 원문을 연결합니다. Hub는 일치한 회신을 회차가 끝난 다음 보관합니다.

## 도입한 패턴과 도입할 범위

| 원본 | AUTOSS 적용 |
| --- | --- |
| [Threads 원문](https://www.threads.com/@uhd_kr/post/DgOVUihDxPA), [Flightdeck](https://github.com/hwanyong/claude-flightdeck) | 역할별 실제 출처와 활동 시각을 기존 실행 화면에 표시합니다. 제공사가 공개하지 않는 토큰·모델 정보는 미확인으로 봅니다. |
| [Inbox](https://github.com/hwanyong/inbox) | 확인할 작업을 기존 발송·회신 기록과 연결합니다. |
| [skill-kanban](https://github.com/hwanyong/skill-kanban) | 작업·회의의 흐름은 Kirio에 표시합니다. 저장소에서 재배포 라이선스를 확인할 수 없어 새 코드는 Hub에 맞게 작성합니다. |
| [VMQ](https://github.com/hwanyong/vmq) | 이미 같은 Android 기기의 조작을 직렬화합니다. 추가 VM에는 기기별로 단일 조작자와 소유권 만료 시간을 두고, 이 규칙을 사용해 여러 작업을 병렬 처리할 수 있습니다. |
| [XState](https://github.com/statelyai/xstate) | 설치된 MIT 라이브러리로 표본 확인, 평가, 적용 기록을 실행합니다. |
| [LangGraph](https://docs.langchain.com/oss/javascript/langgraph/persistence), [Agent Lightning](https://www.microsoft.com/en-us/research/project/agent-lightning/) | 체크포인트와 실행 이력을 분리하는 패턴을 참고합니다. 외부 앱 에이전트의 내부 모델을 훈련하려면 공급사 지원, 평가 자료, 별도 실행 환경이 필요합니다. |

## 로컬, Vercel, VM

| 환경 | 용도와 검증 |
| --- | --- |
| Windows + ego(lite) | 기존 계정으로 Android 앱과 실제 웹 대화를 실행합니다. 친구는 각자 자기 장치에서 로그인합니다. 앱의 세션과 인증 정보는 장치에 남습니다. [ego(lite) 공식 Windows 안내](https://www.egolite.ai/document/en/docs/windows/product-introduce) |
| Vercel Hobby + Private Blob | 허용된 Google 계정별로 장치의 숫자 요약을 읽습니다. 장치 연결 코드는 해당 계정의 요약 쓰기에만 쓰이고 30일 후 만료됩니다. 배포에는 로컬 서비스 어댑터와 기록을 포함하지 않습니다. [Vercel Hobby](https://vercel.com/docs/plans/hobby) · [Private Blob](https://vercel.com/docs/vercel-blob/private-storage) |
| OCI Always Free | 독립 실행 작업자와 Android 실험 환경 후보입니다. ARM A1의 무료 한도, 홈 리전 용량 및 유휴 회수 여부를 먼저 확인합니다. ReDroid의 ADB는 VM 내부에 바인딩하고 SSH 터널로만 연결합니다. Google 로그인과 앱별 실제 왕복은 스스로 설치한 VM에서 검증해야 합니다. [Oracle 공식 한도](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) · [ReDroid 연결 절차](ORACLE_REDROID.md) |

## 비공개 배포

1. `node scripts/prepare-hosted.mjs`가 배포용 소스만 별도 임시 폴더에 작성합니다.
2. Vercel 환경에 `AUTOSS_HOSTED=1`, `NEXTAUTH_URL`, `AUTH_ALLOWED_EMAILS`, `NEXTAUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `AUTOSS_DEVICE_SECRET`을 설정합니다. Google 앱의 승인된 리디렉션 URI는 `<NEXTAUTH_URL>/api/auth/callback/google`입니다.
3. 같은 프로젝트에 Private Blob을 연결합니다. 초대할 때 Google 테스트 사용자 목록과 Vercel의 `AUTH_ALLOWED_EMAILS`에 해당 계정을 등록합니다.
4. Vercel에 Google로 로그인해 **이 계정에 장치 연결**에서 정보를 받습니다. 자신의 로컬 Hub의 **클라우드에 활동 요약 연결**에 붙여넣으면 이후 주기에 숫자 요약이 전송됩니다. Hub 연결을 끄면 후속 전송이 중지됩니다.

새 Windows 설치는 각 장치의 설정을 사용합니다. 안드로이드 앱과 웹 대화는 **AI 팀 → 연결 설정**에서 자신의 실제 서비스를 연결하세요. Gmail 전달을 함께 쓸 경우 자신의 팀 이메일과 해당 에이전트 주소를 설치 매개변수 `-TeamEmail`, `-CueEmail`, `-InstinctEmail`로 전달합니다. Poke의 Notion 회신을 쓸 경우 자신의 운영 기록 페이지를 연결합니다. 기존 설치를 사용 중인 사람도 `-Portable`을 지정해 새 개인 설정을 사용할 수 있습니다.
