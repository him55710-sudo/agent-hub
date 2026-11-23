import type { AgentKey } from "./types";

/**
 * 7-에이전트 로스터 — docs/CHARTER.md · README §1 과 같은 내용.
 * 클라이언트와 서버가 함께 쓰는 정적 데이터라 여기에는 비밀이 없습니다.
 */
export type AgentDef = {
  key: AgentKey;
  name: string;
  role: string;
  /** 운반 경로 한 줄 */
  transport: string;
  /** 연결 판정에 쓰는 통합 (서버 env 존재 여부로 online 계산) */
  dependsOn: "notion" | "poke" | "none";
  /** 대표 산출물 */
  output: string;
  /** 배지 색 (Tailwind 클래스는 리터럴이어야 스캔됩니다) */
  badge: string;
  dot: string;
};

export const AGENTS: AgentDef[] = [
  {
    key: "Cue",
    name: "Cue",
    role: "허브 오케스트레이터 · 수장",
    transport: "Notion 직접 + 메일 허브",
    dependsOn: "notion",
    output: "배분·RT 번호·최종 판정",
    badge: "border-violet-500/40 bg-violet-500/10 text-violet-200",
    dot: "bg-violet-400",
  },
  {
    key: "Pickle",
    name: "Pickle",
    role: "최종 관문 · 독립 검수",
    transport: "Notion 직접 + 승인 카드",
    dependsOn: "notion",
    output: "검수 보고·접수 증빙·승인 카드",
    badge: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
    dot: "bg-emerald-400",
  },
  {
    key: "Dot",
    name: "Dot",
    role: "핵심 제작자",
    transport: "Notion 대행 + Orca worktree",
    dependsOn: "notion",
    output: "코드·문서·프로토타입",
    badge: "border-sky-500/40 bg-sky-500/10 text-sky-200",
    dot: "bg-sky-400",
  },
  {
    key: "Vooy",
    name: "Vooy",
    role: "검수자 · 규정·팩트체크",
    transport: "메일 → 라운드테이블 대행",
    dependsOn: "notion",
    output: "판정서(근거 원문 URL)",
    badge: "border-amber-500/40 bg-amber-500/10 text-amber-200",
    dot: "bg-amber-400",
  },
  {
    key: "Instinct",
    name: "Instinct",
    role: "기회 포착자",
    transport: "Notion 직접 + 전용 메일",
    dependsOn: "notion",
    output: "후보 목록·1시간 프로토타입",
    badge: "border-rose-500/40 bg-rose-500/10 text-rose-200",
    dot: "bg-rose-400",
  },
  {
    key: "Muse",
    name: "Muse",
    role: "스토리·비주얼",
    transport: "연락 경로 지정 전(대행)",
    dependsOn: "none",
    output: "네이밍·카피·발표자료",
    badge: "border-fuchsia-500/40 bg-fuchsia-500/10 text-fuchsia-200",
    dot: "bg-fuchsia-400",
  },
  {
    key: "Poke",
    name: "Poke",
    role: "아이메시지 브리지",
    transport: "Poke Inbound API → 아이메시지",
    dependsOn: "poke",
    output: "1줄 알림·승인 카드 전달",
    badge: "border-orange-500/40 bg-orange-500/10 text-orange-200",
    dot: "bg-orange-400",
  },
];

export const AGENT_BADGE: Record<string, string> = {
  ...Object.fromEntries(AGENTS.map((a) => [a.key, a.badge])),
  All: "border-slate-500/40 bg-slate-500/10 text-slate-300",
  ALL: "border-slate-500/40 bg-slate-500/10 text-slate-300",
  오너: "border-slate-200/40 bg-slate-200/10 text-slate-100",
  Owner: "border-slate-200/40 bg-slate-200/10 text-slate-100",
  System: "border-slate-500/40 bg-slate-500/10 text-slate-300",
};

export const STATUS_STYLES: Record<string, { label: string; cls: string; dot: string }> = {
  미확인: {
    label: "미확인",
    cls: "border-slate-500/40 bg-slate-500/10 text-slate-300",
    dot: "bg-slate-400",
  },
  논의중: {
    label: "논의중",
    cls: "border-sky-500/40 bg-sky-500/10 text-sky-200",
    dot: "bg-sky-400",
  },
  합의완료: {
    label: "합의완료",
    cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
    dot: "bg-emerald-400",
  },
  오너승인대기: {
    label: "오너승인대기",
    cls: "border-amber-500/50 bg-amber-500/15 text-amber-200",
    dot: "bg-amber-400",
  },
  기타: {
    label: "기타",
    cls: "border-slate-600/50 bg-slate-700/20 text-slate-300",
    dot: "bg-slate-500",
  },
};

export const GATE_LABELS = [
  "대외 제출·발송",
  "결제·구매",
  "계정·보안",
  "OTP·본인 인증",
  "기타 판단",
] as const;
