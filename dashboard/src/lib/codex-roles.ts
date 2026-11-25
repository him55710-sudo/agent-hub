import type { ActiveRole } from "./operating-guide";

// Keep stored routing IDs compatible; present internal sessions by their Codex job.
export const CODEX_ROLES: Record<ActiveRole, string> = {
  Cue: "조율 담당",
  Pickle: "검수 담당",
  Dot: "개발 담당",
  Vooy: "근거 확인 담당",
  Instinct: "조사 담당",
  Poke: "문서 정리 담당",
};
export function codexRoleLabel(role: string): string {
  if (Object.hasOwn(CODEX_ROLES, role)) return "Codex · " + CODEX_ROLES[role as ActiveRole];
  return role === "ALL" ? "Codex 팀 전체" : role;
}
