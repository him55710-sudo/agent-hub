import type { AgentKey } from "./types";

export type ActiveRole = Exclude<AgentKey, "Muse">;
export type Assignment = { role: ActiveRole; work: string };
export type Project = {
  id: string;
  title: string;
  match: string;
  goal: string;
  stages: Assignment[];
};
const step = (role: ActiveRole, work: string): Assignment => ({ role, work });

export const PROJECTS: Project[] = [
  {
    id: "hub",
    title: "Agent Hub 운영",
    match: "",
    goal: "연결 상태와 인계 품질을 확인하고 다음 운영자가 바로 쓸 체크리스트를 만든다.",
    stages: [
      step("Cue", "요청을 완료 조건과 확인할 항목으로 나눈다."),
      step(
        "Vooy",
        "요청과 배정문에 담긴 주장의 근거와 확인되지 않은 항목을 구분한다.",
      ),
      step(
        "Pickle",
        "요청의 완료 조건을 점검하고 검수 순서와 판단 기준을 작성한다.",
      ),
    ],
  },
  {
    id: "hybrid",
    title: "BuildHybridAI",
    match: "BuildHybridAI",
    goal: "하이브리드 추론 데모와 제출 요건을 분리해 준비한다.",
    stages: [
      step(
        "Vooy",
        "공유된 원문에서 자격·서류 반환·공개 조건의 변동 여부를 대조한다.",
      ),
      step(
        "Dot",
        "확인된 범위에서 온디바이스와 클라우드 전환 데모의 설계와 시험안을 작성한다.",
      ),
      step(
        "Pickle",
        "실제 호출 증빙, 데모 재현 절차, 공개 전 잔여 조건을 검수한다.",
      ),
    ],
  },
  {
    id: "heads-up",
    title: "Heads Up · Even Realities",
    match: "Heads Up",
    goal: "웨어러블 사용 흐름과 시뮬레이터 데모의 재현성을 점검한다.",
    stages: [
      step(
        "Dot",
        "사용자가 맡긴 범위에서 디스플레이 입력과 결과 흐름을 설계한다.",
      ),
      step("Vooy", "주어진 공식 자료에서 수상·수령 조건을 대조한다."),
      step("Pickle", "시뮬레이터 검수 기준과 미확인 사항을 기록한다."),
    ],
  },
  {
    id: "reddit",
    title: "Reddit · Section Shift",
    match: "Reddit Game",
    goal: "첫 조작부터 결과까지의 플레이 경험을 검토한다.",
    stages: [
      step("Dot", "승인된 범위에서 첫 조작과 결과 문구의 초안을 작성한다."),
      step("Pickle", "처음 플레이하는 사용자가 규칙을 이해하는지 검수한다."),
      step("Cue", "수정할 문구와 다음 담당자를 요약한다."),
    ],
  },
  {
    id: "terminal",
    title: "Terminal 3 · Micro Grant",
    match: "Terminal 3",
    goal: "공식 조건이 달라질 때 새로운 근거와 데모 준비도를 확인한다.",
    stages: [
      step("Instinct", "요청에서 제시한 새로운 기회·공고 증거를 모은다."),
      step("Vooy", "신청 자격과 지급 조건을 원문 단위로 판정한다."),
      step(
        "Dot",
        "진행 가능성이 확인된 경우에 필요한 최소 데모 범위를 작성한다.",
      ),
      step("Pickle", "진행·보류 판정과 근거를 독립적으로 검토한다."),
    ],
  },
  {
    id: "instagram",
    title: "Instagram · 공모전 조사",
    match: "BDAI 인스타그램",
    goal: "새 게시물의 단서를 공식 모집 요강과 대조하고 기록한다.",
    stages: [
      step("Instinct", "제공된 게시물의 주최·일정·원문 링크를 구분한다."),
      step(
        "Vooy",
        "주최 측 원문과 대조해 마감·자격·제출물의 확인 여부를 나눈다.",
      ),
      step("Cue", "중복 후보를 묶고 근거가 바뀐 항목만 보고한다."),
    ],
  },
  {
    id: "content",
    title: "Instagram · 콘텐츠 제작",
    match: "",
    goal: "주제 선정부터 캡션 검수와 게시 전 확인까지 하나의 초안으로 정리한다.",
    stages: [
      step("Cue", "독자, 목적과 이번 콘텐츠의 완료 조건을 정한다."),
      step("Instinct", "제공한 자료에서 독자가 궁금해할 질문과 소재를 추린다."),
      step("Vooy", "쓸 수 있는 근거와 확인되지 않은 주장을 표시한다."),
      step("Dot", "확인된 자료를 사용해 짧은 한국어 캡션과 화면 구성을 작성한다."),
      step("Pickle", "캡션에 과장이나 빠진 근거가 있는지 확인하고 최종 문안을 제시한다."),
      step("Poke", "게시 전 확인 사항과 최종 문안을 전달할 경로를 정리한다."),
    ],
  },
  {
    id: "alerts",
    title: "마감·인계 알림",
    match: "",
    goal: "확인된 마감이나 결정이 필요한 변경을 한 번만 전달한다.",
    stages: [
      step("Cue", "입력 자료에서 변경된 일정과 다음 결정 사항을 추린다."),
      step("Poke", "담당자·기한·원문이 담긴 짧은 알림 문안을 만든다."),
    ],
  },
  {id:"kirio-quant",title:"Kirio · 퀀트 연구",match:"",goal:"연구, 백테스트, 검증을 운영하고 실제 거래는 오너가 승인합니다.",stages:[]},
  {id:"kirio-contest",title:"Kirio · 공모전·대회",match:"",goal:"대회 조사, 제작, 검증을 진행하고 외부 제출은 오너가 승인합니다.",stages:[]},
  {id:"kirio-sns",title:"Kirio · SNS 성장",match:"",goal:"콘텐츠 기획과 검수를 진행하고 외부 게시는 오너가 승인합니다.",stages:[]},
  {
    id: "unassigned",
    title: "미분류",
    match: "",
    goal: "요청을 수행하고, 관련 프로젝트가 확인되면 그 프로젝트에 연결한다.",
    stages: [step("Cue","요청 범위와 관련 프로젝트를 확인한다.")],
  },
];
export type Capability = {
  native: string;
  extension: string;
  observed: string;
  limit: string;
  instagram: string;
  sources: [string, string][];
};
export const CAPABILITIES: Record<ActiveRole, Capability> = {
  Cue: {
    native:
      "전용 메일·컴퓨터·연결 앱과 반복 루틴. 배정과 결과 취합에 적합합니다.",
    extension: "Hub가 로컬 ADB로 실제 Cue 앱에 요청하고 답변을 읽습니다. 전용 Gmail 경로도 유지합니다. Manus V2 API의 현재 계정 연결은 별도입니다.",
    observed:
      "설치된 Hub에서 실제 Cue 배정 → Vooy·Pickle 회신 → Cue 종합이 약 108초에 자동 완료됐습니다. 네 단계의 같은 요청 번호 회신과 Notion 기록을 확인했습니다.",
    limit:
      "계정별 잔여량·초기화 시각을 Hub에서 읽는 경로는 확인되지 않았습니다.",
    instagram:
      "조사 요청을 배분하고 근거 링크를 취합합니다. 계정 직접 연결은 미확인.",
    sources: [["Cue 제품 안내", "https://cue.im/"], ["Cue 에이전트 API", "https://open.manus.im/docs/v2/agents-overview"]],
  },
  Pickle: {
    native: "웹 작업, 전화, 일정·메일 확인, 예약 작업. 최종 검수에 적합합니다.",
    extension:
      "공식 Connections에서 Google·Microsoft·Slack·Notion 등을 연결할 수 있습니다.",
    observed:
      "실제 Pickle 앱 왕복을 확인했습니다. 웹에서 보낸 별도 요청은 15.3초 뒤 실제 답변으로 자동 수신됐고 Notion에 저장됐습니다.",
    limit:
      "플랜이 필요합니다. 주간 한도는 월요일 오전 4시 미국 태평양시간에 초기화됩니다. 잔여량은 My Pickle에서 확인합니다.",
    instagram: "허브를 통한 게시·DM이나 Pickle의 Instagram 전용 연결은 미확인.",
    sources: [
      ["기능", "https://www.pickle.com/help/start/what-is-pickle"],
      ["앱 연결", "https://www.pickle.com/help/connect/add-connection"],
      ["사용량", "https://pickle.com/help/credits/usage-credits"],
    ],
  },
  Vooy: {
    native:
      "메신저에서 검색·비교·예약을 수행합니다. 공식 근거 대조를 맡깁니다.",
    extension:
      "Recipe Studio에서 Notion MCP 연결과 비공개 레시피의 도구 선택을 확인했습니다. 해당 레시피의 읽기 시험은 실행 오류였습니다. 채팅 기록을 남긴 Notion 페이지를 연결해 읽을 수 있습니다.",
    observed:
      "실제 gogo 앱에서 VOOY_NATIVE_OK와 요청 ID가 돌아왔습니다. Recipe 실행 오류와 별개로 Android 앱 직접 요청·응답과 Notion 자동 기록이 확인됐습니다.",
    limit: "공개된 고정 초기화 주기와 계정 잔여량은 미확인입니다.",
    instagram:
      "팀의 BDAI 인스타그램 후보 조사가 기록돼 있습니다. 계정 권한이나 게시 실행을 입증하는 기록은 아닙니다.",
    sources: [
      ["Vooy", "https://vooy.com/en"],
      ["Recipe Studio", "https://app.vooy.com/en/recipes/store"],
    ],
  },
  Dot: {
    native:
      "클라우드 컴퓨터·브라우저, 백그라운드 작업, 코드와 문서 제작에 적합합니다.",
    extension:
      "기존에 로그인된 개인 Dot 웹 대화를 브라우저 확장으로 프로젝트에 연결합니다. Android 로그인이 추가로 필요하지 않습니다. 기존 팀 Gmail 경로도 유지합니다.",
    observed:
      "실제 개인 Dot 웹 대화에 직접 요청했고 약 28초 뒤 Notion에 같은 요청 번호의 DOT_WEB_OK 완료 기록이 추가됐습니다. 웹 대화의 실제 답장도 확인했습니다. 상시 자동 연결은 브라우저 확장 설치·대화 지정 후 검증합니다.",
    limit:
      "개인 Dot과 로컬 Codex의 사용량은 별도로 확인해야 합니다. Hub의 실행 전 점검은 로컬 Codex에 적용됩니다.",
    instagram:
      "캡션·콘텐츠 초안과 API 연동 코드를 만들 수 있습니다. 게시 권한은 Meta 계정에서 따로 부여합니다.",
    sources: [
      ["ChatGPT dots", "https://learn.chatgpt.com/docs/dots"],
      ["연락 채널", "https://learn.chatgpt.com/docs/dots/channels"],
    ],
  },
  Instinct: {
    native: "문자·전화와 컴퓨터로 작업합니다. 새 기회·후보 탐색에 적합합니다.",
    extension:
      "기존 실제 WhatsApp 대화를 브라우저 확장으로 연결합니다. Hub가 회신을 수신하고 Notion에 기록하므로 Instinct의 Notion 직접 접근은 필수가 아닙니다.",
    observed:
      "실제 WhatsApp 직접 요청에 약 50초 뒤 같은 요청 번호의 INSTINCT_WHATSAPP_OK 회신이 왔고 Hub 수신기에 자동 저장됐습니다. Instinct에서는 두 운영 Notion 페이지가 404로 열리지 않았습니다. 상시 자동 발신은 확장 설치 후 검증합니다.",
    limit:
      "플랜의 정확한 잔여량·초기화 시각을 외부에서 읽는 경로는 미확인입니다.",
    instagram:
      "제공된 게시물 링크의 후보 조사 담당. Instagram 원문 전체를 수집하는 계정 연결은 미확인.",
    sources: [["Instinct", "https://instinct.com/"]],
  },
  Poke: {
    native: "메시지·리마인더와 외부 이벤트 알림. 짧은 변경 통지에 적합합니다.",
    extension:
      "기존 V2 API로 직접 요청하고 새 프로젝트는 기존 Notion 라운드테이블의 실제 결과·확인 질문을 읽습니다. 이미 보낸 메일 방식 단계는 유지합니다.",
    observed:
      "실제 Poke가 Notion에 완료 기록을 남겼고, 질문 → 합성 시험 답변 → 새 요청 번호의 완료 회신도 약 31.5초에 확인했습니다. 별도 HTTP 시험 서버가 결과를 자동 수신했습니다. API 접수만으로 완료 처리하지 않습니다.",
    limit:
      "Free는 한도 소진 후 경량 모드, Pro는 순환 회복, Ultra는 크레딧 방식입니다. 개인 리셋 일자는 구독 화면에서 확인합니다.",
    instagram:
      "인가된 외부 도구를 MCP로 추가할 수 있습니다. 현 계정의 Instagram 직접 연동은 미확인.",
    sources: [
      ["Poke API", "https://poke.com/docs/api"],
      ["MCP", "https://poke.com/docs/mcp-servers"],
      ["사용량", "https://poke.com/docs/usage-and-resets"],
    ],
  },
};
