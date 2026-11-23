export const MAX_ITEMS = {
  /** 라운드테이블에서 한 번에 읽어 화면에 보여줄 최대 메시지 수 */
  roundtable: 200,
  /** 명령 컴포저 본문 최대 길이 */
  dispatchMessage: 2500,
  /** Codex 작업 지시 최대 길이 */
  codexPrompt: 4000,
} as const;

export const POLL_CHOICES = [
  { ms: 5000, label: "5초" },
  { ms: 15000, label: "15초" },
  { ms: 60000, label: "60초" },
] as const;

export const DEFAULT_POLL_MS = 15000;
export const POLL_STORAGE_KEY = "agent-hub:poll-ms";
