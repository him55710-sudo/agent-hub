/**
 * 대시보드 ↔ API 사이에서만 오가는 공용 타입.
 * 서버 전용 값(토큰)은 여기에 절대 넣지 않습니다.
 */

export type RtStatusKey = "미확인" | "논의중" | "합의완료" | "오너승인대기";

export type RtLink = { label: string; url: string };

export type RtMessage = {
  /** "RT-0013" */
  rtId: string;
  /** 메시지 번호만 ("0013") */
  number: string;
  blockId: string;
  from: string;
  to: string[];
  /** "2026-11-24 01:04 KST" — 라운드테이블 원문 표기 그대로 */
  at: string;
  /** 원문 상태 표기 ("합의완료 (오너 확정)" 포함 가능) */
  status: string;
  statusKey: RtStatusKey | "기타";
  /** "[relayed by Cue]" 대행 표기 */
  relayedBy: string | null;
  body: string;
  thread: string | null;
  next: string | null;
  links: RtLink[];
  projectId?: string;
  ownerDecision?: Pick<ApprovalDecision, "rtId" | "decision">;
};

export type ApprovalGate =
  | "대외 제출·발송"
  | "결제·구매"
  | "계정·보안"
  | "OTP·본인 인증"
  | "기타 판단";

export type ApprovalItem = {
  rtId: string;
  from: string;
  to: string[];
  at: string;
  status: string;
  title: string;
  body: string;
  gates: ApprovalGate[];
  links: RtLink[];
  reason: string;
};

export type ApprovalDecision = {
  decision: "APPROVED" | "REJECTED";
  rtId: string;
  at: string;
  byRtId: string;
};

export type CodexRun = {
  id: number;
  runNumber: number;
  title: string;
  status: string;
  conclusion: string | null;
  createdAt: string;
  updatedAt: string;
  url: string;
  branch: string;
  event: string;
  actor: string | null;
};

export type AgentKey = "Cue" | "Pickle" | "Dot" | "Vooy" | "Instinct" | "Muse" | "Poke";

export type LocalJob = {
  id: string;
  role: AgentKey;
  requestRtId: string;
  status: "queued" | "running" | "completed" | "failed" | "blocked" | "interrupted";
  createdAt: string;
  updatedAt: string;
  chatId?: string;
  topic?: string;
  projectStep?: boolean;
  recoveries?: number;
  resultRtId?: string;
  detail?: string;
};

export type LocalJobsResponse = {
  ok: true;
  connection: { ready: boolean; detail: string };
  jobs: LocalJob[];
};

export type TeamTask = { url: string; title: string; state: string; role: string; next: string; mailStage: string; deadline: string };
export type TeamMail = { role?: AgentKey; threadId?: string; inboxAgent?: AgentKey; dotInbox?: boolean; sent?: boolean; id: string; subject: string; from: string; snippet: string; at: string; url: string };
export type TeamFeed = {
  document?: { fields?: string[][]; title: string; markdown: string; at: string; url: string };
  notionAt: string | null;
  mailAt: string | null;
  messages: RtMessage[];
  tasks: TeamTask[];
  mail: TeamMail[];
};

export type AgentStatus = {
  key: AgentKey;
  online: boolean;
  /** 사람이 읽는 연결 근거 — 값이 아니라 "설정됨/없음"만 노출 */
  detail: string;
};

export type IntegrationFlag = {
  configured: boolean;
  /** 토큰 값은 절대 포함하지 않음. 대상 식별자만. */
  target: string | null;
  hint: string;
};

export type StatusResponse = {
  ok: true;
  localMode?: boolean;
  checkedAt: string;
  notion: IntegrationFlag & { roundtableId: string; roundtableUrl: string };
  poke: IntegrationFlag;
  github: IntegrationFlag & { repo: string; workflow: string; repoUrl: string; runsUrl: string };
  passcode: { enabled: boolean };
  agents: AgentStatus[];
  codexRunner: { label: string; note: string };
};

export type RoundtableResponse = {
  ok: true;
  fetchedAt: string;
  messages: RtMessage[];
  total: number;
  maxRt: string | null;
  truncated: boolean;
  approvals: {
    pending: ApprovalItem[];
    decisions: Record<string, ApprovalDecision>;
  };
};

export type CodexRunsResponse = {
  ok: true;
  fetchedAt: string;
  configured: boolean;
  runs: CodexRun[];
  workflowUrl: string;
  message?: string;
};

export type ApiError = {
  ok: false;
  code: string;
  error: string;
  detail?: string;
};

export type DispatchTarget =
  | "ALL"
  | "Cue"
  | "Pickle"
  | "Dot"
  | "Vooy"
  | "Instinct"
  | "Muse"
  | "Poke"
  | "Codex";
export type DispatchType = "지시" | "토론" | "승인" | "Codex 실행";

export type ChannelResult =
  | { channel: "local"; status: "ok"; rtId: string }
  | { channel: "notion"; status: "ok"; rtId: string; url: string }
  | { channel: "notion"; status: "skipped"; reason: string }
  | { channel: "notion"; status: "error"; reason: string }
  | { channel: "poke"; status: "ok" }
  | { channel: "poke"; status: "skipped"; reason: string }
  | { channel: "poke"; status: "error"; reason: string }
  | { channel: "codex"; status: "ok"; runUrl: string | null; runId: number | null }
  | { channel: "codex"; status: "skipped"; reason: string }
  | { channel: "codex"; status: "error"; reason: string };

export type DispatchResponse = {
  ok: boolean;
  rtId: string | null;
  results: ChannelResult[];
  message: string;
};
