# 여섯 외부 에이전트의 개발 기반과 Hub 연동 분석

2026년 12월 1일 한국 시간 기준

Agent Hub의 실서비스 팀은 **Cue, Pickle, Vooy, ChatGPT Dot, Instinct, Poke**다. 같은 역할을 지시해도 제품의 실행 방식, 사용할 수 있는 자료, 연결 권한, 회신 증거가 서로 다르다. 그룹 회의에서는 이 차이로 역할을 배정한다. 예를 들어 공고 조항을 가져오는 담당과 시안을 실제로 열어 테스트하는 담당이 함께 있어야 서로 다른 근거가 들어온다.

공식 서비스 기능, 개발사가 공개한 기술, 우리 Hub의 실서비스 연동, 팀 역할 추천을 각각 확인했다. 운영 증거는 저장소에 남은 시연과 최근 복구 기록을 기준으로 했다. 관련 회의 규칙은 [방향이 다른 안을 다루는 Agent Hub 기획 회의](human-like-agent-deliberation-2026-12-01.md)에 있다.

## 1. 비교 요약

| 서비스 | 공개된 개발 기반 | Hub가 사용하는 연결 | 공모전 회의에서 우선 맡길 판단 |
| --- | --- | --- | --- |
| **Cue** | Manus의 개인 에이전트 제품. 에이전트별 연락 수단과 컴퓨터, 작업·메모리·스킬·자동화 설정. | Windows의 지정 대화 또는 Android. 인증 웹훅은 완결 증거가 없는 경로. | 회의 진행, 안건 분리, 실제 입장 변화와 선택 이유의 종합. |
| **Pickle** | 개인 기억과 3D·음성 캐릭터, 백그라운드 작업·자체 브라우저. 자격증명 전용 AWS Nitro Enclave 코드 공개. | BlueStacks의 `com.pickle.client` 대화. | 시안과 제출물의 체크리스트, 실제 파일·화면·기준의 대조. |
| **Vooy** | 모델·도구·기억·실행 상태를 잇는 하네스, OpenRouter 연동, 한국·아시아 실행 도구와 다국어 도구 검색. | BlueStacks의 `com.vooy.mobile` 대화. | 한국어 공고 원문과 첨부 세칙의 근거 확인, 예외·의존성 정리. |
| **ChatGPT Dot** | 공식 공개 모델군 GPT-6 Astra와 GPT-6.1 Terra. 자체 클라우드 컴퓨터·브라우저·기억, Work·Codex 위임. | 로그인된 개인 Dot 웹 대화. Hub 내부 Codex 작업실은 별도 실행 주체. | 시안·데모·구현 계획을 만들고 검증 가능한 산출물을 남기는 후보. |
| **Instinct** | Spear Street Technology의 메시지·통화 중심 개인 에이전트. 연결 서비스와 브라우저를 사용하는 구조를 공개. | 로그인된 1:1 WhatsApp 웹 대화. | 경쟁 방향 발굴, 사용자 접근을 바꾸는 다른 시안, 새로운 가설. |
| **Poke** | The Interaction Company의 메시지 에이전트. Cognition 합류, 공식 Inbound API·MCP·Recipes 공개. | V2 키로 Inbound API 요청. Telegram 수집 또는 등록된 회신용 MCP. | 인계·마감·승인 흐름, 진행을 막는 선행 조건과 실행 증거. |

위의 판단 배정은 우리 팀의 업무 가설이다. 공모전 전문성이나 교차 도메인 정확도는 과제로 측정한다. 여섯 브랜드가 나뉘어 있어도 같은 모델 계열·자료·Windows 실행기를 공유할 가능성이 있다. 각 회신의 실제 근거, 어떤 도구를 썼는지, 어떤 일이 실패했는지를 보아야 독립 판단으로 활용할 수 있다. [Studio의 공급자 링크](../dashboard/src/lib/studio-providers.ts#L3) · [실제 서비스 레지스트리](../dashboard/src/lib/agent-direct-adapters.ts#L118)

## 2. Cue · 연락 수단과 의사결정 조율

- **제품과 실행.** 공식 제품은 Cue by Manus이며, 에이전트가 자기 전화·이메일·컴퓨터·지갑을 갖는 구조를 내세운다. 사용자가 허용한 앱과 연락 경로에서 작업하고, 같은 에이전트를 여러 메신저에 연결할 수 있다. 플랫폼 설정에서 역할별 연락 수단을 정할 수 있는 점이 다른 공급자들과 비교할 때 두드러진다. 번호와 추가 클라우드 자원의 과금은 계정 조건에 따로 나온다. [Cue 공식 제품](https://cue.im/) · [공식 Android 앱](https://play.google.com/store/apps/details?id=ai.manus.agents&hl=en_US) · [여러 메신저 연결](https://help.manus.im/en/articles/14178640-can-i-connect-multiple-messaging-agents-at-once-in-cue) · [계획과 자원 안내](https://help.cue.im/en/articles/18457506-what-are-cue-s-plans-and-prices-and-how-can-i-change-my-plan)
- **기억과 개발 기반.** Cue Help Center는 에이전트·기억·스킬·자동화 설정을 안내한다. Manus 2.0의 제품 구성에 Cue가 포함되고, 공식 도움말은 스킬 설정이 Manus와 Cue에서 각각 관리된다고 설명한다. 이번 공개 자료에는 우리 Cue 요청에 배정된 LLM이나 모델별 라우팅 기록이 없다. [Cue 도움말](https://help.cue.im/en/) · [Manus 2.0 구성](https://help.manus.im/en/articles/17190150-what-is-new-in-manus-2-0) · [스킬 설정 차이](https://help.manus.im/en/articles/14753565-how-to-share-and-use-skills-in-manus)
- **우리 연결과 증거.** Android 패키지는 `ai.manus.agents`다. 별도 Cue Windows 연결은 등록한 대화를 확인하고, 요청 원문과 정확한 회신을 원장에 남긴다. 11월 30일에는 Cue↔Instinct 자동 왕복과 승인 후 실제 최종 회신이 있었다. 가장 최근 복구 기록은 Windows 입력 영역 안의 보내기 컨트롤만 고르는 수정 뒤 새 왕복을 별도 검증 대상으로 남겼다. 인증 웹훅은 현재 확인된 실제 결과 경로와 구분한다. [Android 앱 식별](../dashboard/src/lib/android-bridge.ts#L19) · [Cue Windows 처리](../dashboard/src/lib/cue-desktop.ts#L64) · [자동 왕복 증거](../docs/AGENT_COMMUNICATION_PLAN.md#L102) · [최신 복구 기록](../docs/AGENT_CONNECTION_RECOVERY_2026-12-01.md#L13) · [웹훅 안내](../WINDOWS.md#L35)
- **맡길 판단.** 초반 의견을 모으고, 두 안이 사실 때문에 갈리는지 가치 때문에 갈리는지 짚고, 빠진 책임자·완료 조건을 확인하는 역할이 맞는다. 먼저 자기 취향을 강하게 단정하면 팀의 첫 안이 좁아질 수 있으므로 첫 입장 접수 뒤 의장 요약을 보낸다. 확인 방법은 독립안 두 개와 이견 하나를 주고, 양쪽 근거를 보존하는 안건 및 결정 기록을 받는 것이다.

## 3. Pickle · 기억이 있는 검수자와 실제 브라우저 확인

- **제품과 실행.** Pickle, Inc.의 앱은 캐릭터와 지속 대화, 음성, 기억, 작업 위임을 결합한다. 공식 도움말에는 Google·Microsoft·Slack·Notion 등 연결 앱, 자체 브라우저와 사용자의 브라우저 인계가 나온다. 친구의 Pickle과 상호작용하는 자체 기능도 안내한다. 공개된 제품·플랫폼별 기능과 Hub의 Android에서 실제로 쓸 수 있는 기능은 연결별로 확인해야 한다. [Pickle 소개](https://pickle.com/help/start/what-is-pickle) · [작업 위임](https://pickle.com/help/tasks/delegate) · [브라우저 인계](https://pickle.com/help/tasks/take-over-browser) · [한국 Android 앱](https://play.google.com/store/apps/details?id=com.pickle.client&hl=ko)
- **기억과 개발 기반.** 개발사는 대화에서 일기형 기억과 선호·주제 메모를 만들고, 사용자가 Bubbles에서 수정·삭제할 수 있다고 설명한다. 자격증명을 처리하는 구성요소의 소스는 공개돼 있고, AWS Nitro Enclave로 자격증명 취급을 분리한다. 공개 소스의 범위는 자격증명과 기기 측 프로토콜이다. Google Play에 공개된 Blender Critter 기반 캐릭터 구성도 3D 자산에 관한 정보다. 현재 답변을 만드는 모델군과 기억 검색 구현에 대한 공개 근거는 제한적이다. [Pickle의 기억 및 데이터 설명](https://pickle.com/privacy-policy) · [Credential Enclave 공개 코드](https://github.com/pickle-com/credential-enclave) · [Android 앱 자산 고지](https://play.google.com/store/apps/details?id=com.pickle.client&hl=ko)
- **우리 연결과 증거.** Hub는 BlueStacks의 지정 채팅에서 전송·수신 원문을 대조하고 여러 문단으로 나뉜 답변을 확인한다. 11월 27일 팀 시험에서 Pickle의 검수 회신이 도착했다. 12월 1일 복구 기록에서 최근 시험은 Android 앱 시작 단계에서 기한을 넘겼으며, 시작 수정 이후 같은 요청·실제 회신의 새 검증 항목이 남았다. [Android 회신 판독](../dashboard/src/lib/android-bridge.ts#L775) · [팀 검증](../docs/TELEGRAM-GROUP-2026-11-27.md#L18) · [복구 및 남은 확인](../docs/AGENT_CONNECTION_RECOVERY_2026-12-01.md#L33)
- **맡길 판단.** Vooy가 공고 원문을 읽었다면 Pickle은 실제 시안·파일·브라우저를 사용해 결과가 조건을 통과하는지 본다. 시안에 잘못된 링크 하나나 기준을 누락한 화면 하나를 넣고, 정확한 위치와 재현 결과를 남기는지 시험하면 의견과 실검수를 구분할 수 있다.

## 4. Vooy · 한국어 자료 검증과 도구 최적화

- **제품과 실행.** Vooy Korea의 한국어 일상 에이전트다. 개발사 문서는 검색·예약·일정·문서 등 외부 서비스 연결, API·브라우저·사용자에게 넘기는 실행 경로, 실패 복구를 설명한다. Android 앱은 사람들과 같이 보는 그룹 대화도 소개한다. 연구 직무 문서는 다자 대화에서 누구 요청을 따르고 언제 발언할지, 사람마다 다른 선호를 어떻게 조율할지를 연구 과제로 명시한다. [공식 사이트](https://vooy.com/ko) · [Android 앱](https://play.google.com/store/apps/details?id=com.vooy.mobile&hl=ko) · [에이전트 실행 구조](https://recruit.vooy.com/roles/engineering) · [다자 대화 연구 과제](https://recruit.vooy.com/roles/research)
- **모델과 도구 기반.** 11월 11일 수탁자 문서는 OpenRouter를 통해 Claude·GPT·Gemini·Solar 등을 사용할 수 있는 모델 목록을 공개한다. 개별 Hub 답변에 적용된 모델은 그 목록으로 특정할 수 없다. Vooy 기술 블로그는 고정 도구와 검색된 도구를 분리하고, 한·영·일 어휘 매칭과 다국어 의미 검색을 결합한 실행 구조를 설명한다. 개발사의 Sonnet 합성 벤치마크에서 도구 선택 정확도는 0.83에서 0.98, 턴당 입력 토큰은 약 15만에서 1.9만으로 바뀌었다. 운영 재생에서는 모델별 정확도 개선 폭이 달랐다고 썼다. [모델 경로와 외부 서비스](https://vooy.com/ko/docs/processors/2026-11-11) · [도구 검색 개발기](https://blog.vooy.com/ko/blog/tool-search)
- **기억과 팀 사용 사례.** 이용자 동의 아래 연결된 메일·일정에서 기억을 만들 수 있다고 정책에 명시돼 있다. 별도로 회사 내부 협업기는 Hermes·OpenClaw·Grok Bot 등의 에이전트가 같은 작업·코드·기획 기록을 활용하고, 코드는 다른 사람의 에이전트에게 리뷰받으며, 사람은 여러 구현을 실행해 비교한다고 설명한다. 이 내부 사례는 Vooy 제품의 개인 에이전트 자체에 다른 제품들을 내장했다는 근거와 구별한다. [Vooy 기억 정책](https://vooy.com/ko/docs/privacy/2026-11-11) · [팀의 에이전트 협업 운영기](https://blog.vooy.com/ko/blog/working-as-an-agent-native-team)
- **우리 연결과 증거.** `com.vooy.mobile`의 Android 채팅에서 표와 긴 회신을 읽는다. 11월 27일 시연에서는 실제 시간표 검토와 16:30 점검 제안을 확인했다. 최근에는 Pickle과 같은 앱 시작 단계에서 실패해 후속 실제 왕복 증거를 기다린다. 여러 링크 중 하나만 골라 인용하라는 검증 과제를 주고, 정확한 조항·범위·예외·문서 날짜를 대조하는 방식이 적합하다. [Android 회신 판독](../dashboard/src/lib/android-bridge.ts#L775) · [실제 팀 기록](../docs/TELEGRAM-GROUP-E2E-2026-11-27.json) · [복구 기록](../docs/AGENT_CONNECTION_RECOVERY_2026-12-01.md#L13)

## 5. ChatGPT Dot · 기획을 읽을 수 있는 시안과 실행물로 전환

- **모델과 실행.** OpenAI는 GPT-6 Astra로 Dot을 발표했고, 11월 3일 GPT-6.1 Terra를 Dot에 쓰이는 모델군에 추가했다고 밝혔다. 작업의 여러 부분에 다른 모델을 활용할 수 있다고 설명한다. Dot에는 클라우드 컴퓨터·브라우저가 있고, 허용된 앱을 연결하거나 별도 권한으로 컴퓨터를 연결할 수 있다. Work 또는 Codex에 일부 작업을 위임할 수 있다. [OpenAI 공식 발표](https://openai.com/index/introducing-dots/) · [클라우드와 기기 연결 가이드](https://learn.chatgpt.com/docs/dots)
- **기억과 자율성.** 관련 ChatGPT 메모리, 현재 대화와 Dot이 저장한 선호·결정·진행 메모를 이용한다. 진행 중인 일을 추적하고 후속 작업을 재개하며, 연결한 정보를 조사해 다음 행동을 제안할 수 있다. 계정·지역·워크스페이스에 따라 사용 가능 여부가 다르다. Hub에서 채팅을 보낸 것만으로 클라우드 파일이나 노트북 작업 경로 접근이 생기지는 않는다. [Dot 기억·진행 가이드](https://learn.chatgpt.com/docs/dots) · [사용 가능 조건과 권한](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot)
- **우리 연결과 증거.** 로그인된 개인 Dot 웹 대화의 요청과 응답을 브라우저 연결에서 상관 검증한다. 11월 27일 시연에서 실제 슬로건과 시연 시간표 제안이 있었다. 12월 1일 복구 기록에는 연결 탭 시간 초과와 기존 초안 보존이 남아 있다. Hub 내부 Codex 팀은 별도 세션이므로 화면에서 실제 발신자·실행 장소를 구분한다. [Dot 웹 연결](../WINDOWS.md#L75) · [Codex 작업실의 역할](../WINDOWS.md#L91) · [최근 Dot 연결 상태](../docs/AGENT_CONNECTION_RECOVERY_2026-12-01.md#L13)
- **맡길 판단.** 후보를 사용자 여정, 화면, 동작하는 데모로 바꾸는 역할이다. 텍스트로 받은 제작 제안, 링크가 실제로 열리는 결과, 실행에 성공한 파일을 따로 센다. 같은 브리프에서 30초 안에 핵심 차이가 보이는지 실행한 결과를 사용한다.

## 6. Instinct · 다른 방향 발굴과 메신저 기반 실행

- **제품과 실행.** Spear Street Technology의 공식 제품은 문자와 통화가 입구이며, 사용자가 허용한 서비스와 브라우저를 써서 일을 수행한다. 회사는 연결 자료와 사용자의 작업 맥락을 다룬다고 설명하고, 그룹 대화에 초대되는 경우도 약관에 명시한다. 같은 약관에는 그룹 참여가 가능한 범위에서 별도 권한이 필요하다는 설명이 있다. 우리 Hub의 검증 대상은 지정된 1:1 WhatsApp 대화다. [Instinct 제품](https://instinct.com/) · [서비스와 그룹 설명](https://instinct.com/terms) · [연결 데이터 안내](https://instinct.com/privacy-policy)
- **개발 기반과 기억.** 공식 문서는 연결 서비스·브라우저 작업과 외부 모델 처리자 사용 가능성을 설명한다. 요청별 모델명, 영속 기억의 저장·검색 구현, 제3자가 호출할 일반 에이전트 API는 조사한 공식 자료에서 확인되지 않았다. Hub에서는 에이전트 자체 기억을 가정할 필요 없이 필요한 프로젝트 근거를 버전으로 전달하고, 회신에 붙은 원문을 보존한다. [공식 개인정보 처리 설명](https://instinct.com/privacy-policy) · [Hub의 실제 웹 연결](../WINDOWS.md#L75)
- **우리 연결과 증거.** 로그인된 WhatsApp 대화에서 수신자·요청 번호·실제 메시지 ID를 대조한다. 11월 30일 자동 Cue↔Instinct 왕복과 12월 1일 시각 기준의 Instinct 단독 회신·산출물 다운로드 해시 검증 기록이 있다. 앱이 접수했는지 알 수 없을 때는 기존 메시지와 상태를 먼저 대조한다. [Cue↔Instinct 기록](../docs/AGENT_COMMUNICATION_PLAN.md#L102) · [단독 회신과 산출물 검증](../docs/AGENT_CONNECTION_RECOVERY_2026-12-01.md#L3)
- **맡길 판단.** 이전 시연에서 초기 배포 슬로건과 짧은 시제품 릴레이를 제안했다. 동료의 의견을 듣고 문구는 철회했지만 활동 방식은 최종안에 반영됐다. 다시 시험할 때는 기존 안과 다른 사용 대상·행동·데모 방식 중 최소 하나가 바뀌는 대안을 요구하고, 그 대안을 유지할 증거를 함께 받는다. [실제 시연 기록](../docs/TELEGRAM-GROUP-E2E-2026-11-27.json)

## 7. Poke · 공식 자동화 표면과 승인 인계

- **제품과 개발 기반.** The Interaction Company가 만든 Poke는 Apple Messages·Telegram·WhatsApp·RCS에서 대화하고, 메일·캘린더·리마인더·웹 검색 등 연결 작업을 한다. 공식 Inbound API, MCP 커넥터 설정, Kitchen의 Recipes가 공개돼 있다. 7월 23일 Cognition은 개발팀 합류를 발표했다. 11월 릴리스 노트의 Devin Bots는 개발 작업을 별도 클라우드 실행으로 병렬 조율하는 기능이다. Poke 일반 채팅의 개별 추론 모델·기억 저장 방식은 이번에 확인한 공개 문서로 특정할 수 없다. [Poke 제품 문서](https://poke.com/docs) · [Recipes](https://poke.com/docs/creating-recipes) · [Cognition 발표](https://cognition.com/blog/interaction) · [Poke 릴리스 노트](https://poke.com/docs/release-notes)
- **우리 연결과 증거.** API의 성공은 메시지가 Poke에 도착했다는 의미다. Hub는 기존 Telegram의 실제 회신을 읽거나, 설정된 회신용 MCP의 진행·승인·최종 이벤트를 받아 같은 프로젝트와 요청에 연결한다. 11월 30일 MCP 경로에서 실제 승인 질문과 최종 회신, 문안 다운로드 증거가 확인됐다. 이는 Poke가 외부 행위까지 끝냈거나 모든 기존 Poke 경로가 동일하게 동작한다는 증거와 구별한다. [공식 API 응답 의미](https://poke.com/docs/api) · [공식 MCP 기능](https://poke.com/docs/mcp-servers) · [Hub의 MCP 회신 연결](../dashboard/src/lib/poke-bus-adapter.ts#L25) · [실제 승인과 최종 회신](../docs/RUNTIME_UNIFICATION_2026-11-30.md#L47)
- **맡길 판단.** 팀 안의 단계를 실제 실행으로 옮길 수 있는지 확인하고, 누가 무엇을 기다리는지·언제 승인받아야 하는지 기록한다. 절차 시험에는 사용자 승인 전에 중요한 조치가 보류되고, 승인 후 같은 요청으로 받은 결과의 버전이 보존되는지를 포함한다. 기획 회의에서는 이견 때문에 필요한 새 검증 과제와 이미 통과한 과제를 구분한다.

## 8. 여섯을 하나의 팀으로 묶을 때의 실제 한계와 검증

- **독립적인 판단과 독립적인 장애는 구분한다.** Cue·Pickle·Vooy의 앱 경로 일부는 같은 Android 실행 환경과 자원 잠금을 쓴다. Dot과 Instinct는 브라우저 연결 환경의 영향을 함께 받을 수 있다. Poke에는 별도 API·MCP 경로가 있다. 프로젝트 방의 참가 여부를 결정할 때 앱이 등록됐는지, 발송을 확인했는지, 실제 답을 받았는지, 실파일을 처리할 수 있는지를 따로 표시한다. [Android 실행 환경](../WINDOWS.md#L53) · [연결 상태 코드](../dashboard/src/lib/agent-transports.ts#L17) · [실제 서비스 어댑터](../dashboard/src/lib/agent-direct-adapters.ts#L21)
- **공식 제품의 능력을 Hub의 직접 연동 범위와 구분한다.** 현재 직접 대화 어댑터의 기본 기능 표시는 메시지이며 실파일과 사용량 조회 플래그는 꺼져 있다. 제품 안에서 만든 실파일이 Hub로 들어오는지는 파일과 해시를 별도로 확인한다. 각자가 다섯 명의 요약을 그대로 재사용하면 응답 수는 늘어도 검증 근거는 늘지 않으므로, 결정에는 원문 또는 해당 도구 결과를 연결한다. [어댑터 기능 선언](../dashboard/src/lib/agent-direct-adapters.ts#L77) · [AI 심사자 오류 상관 연구](https://arxiv.org/abs/2609.22512)
- **평가는 연결, 기능, 기획 기여를 따로 한다.** 먼저 동일 요청 번호의 실제 발송·회신을 확인한다. 다음으로 역할마다 조항 찾기, 화면 오류 발견, 다른 사용자 경험 제안, 실행 가능한 시안, 안건 조율, 승인 왕복을 맡겨 각자의 증거로 측정한다. 마지막으로 같은 과제에서 다른 참가자의 초안을 수정하거나 결정을 바꾼 근거가 무엇인지 기록한다. 한 번의 텍스트 시험이나 공식 제품 홍보 문구는 일반 성능 순위를 만들 근거가 부족하다. [동일 팀의 실제 시연](../docs/TELEGRAM-GROUP-2026-11-27.md#L18) · [실서비스 복구 기록](../docs/AGENT_CONNECTION_RECOVERY_2026-12-01.md#L13)

Exa에서 검색 17개로 결과 122건, URL 기준 고유 후보 107건을 얻었다. 기관·개발사·논문 저자의 원문과 로컬 코드·기존 서비스 증거를 열어 대조했다. 이번 조사로 운영 설정을 변경하거나 외부 에이전트에게 새 요청을 발송하지 않았다.
