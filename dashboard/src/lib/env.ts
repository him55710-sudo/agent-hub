/**
 * 서버 전용 환경 변수 접근자.
 * 이 모듈은 route handler / server component 에서만 import 합니다.
 * 클라이언트 번들로 값이 새지 않도록 "use server" 대신 파일 위치로만 구분합니다.
 */

function clean(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export const DEFAULT_ROUNDTABLE_ID = "421f4aa1-4014-81ff-bb5c-e9e412bdf442";
export const DEFAULT_REPO = "him55710-sudo/agent-hub";
export const DEFAULT_CODEX_WORKFLOW = "codex-runner.yml";

export function getConfig() {
  const localDir = clean(process.env.AGENT_HUB_LOCAL_DIR);
  const portable = process.env.NEXT_PUBLIC_AUTOSS_PORTABLE === "1";
  return {
    localDir,
    notionToken: localDir ? undefined : clean(process.env.NOTION_TOKEN),
    roundtableId: clean(process.env.NOTION_ROUNDTABLE_ID) ?? (portable ? "" : DEFAULT_ROUNDTABLE_ID),
    pokeKey: clean(process.env.POKE_API_KEY),
    githubToken: localDir ? undefined : clean(process.env.GITHUB_TOKEN),
    githubRepo: clean(process.env.GITHUB_REPO) ?? (portable ? "" : DEFAULT_REPO),
    codexWorkflow: clean(process.env.GITHUB_CODEX_WORKFLOW) ?? DEFAULT_CODEX_WORKFLOW,
    passcode: localDir ? undefined : clean(process.env.DASHBOARD_PASSCODE),
  };
}

export function roundtableUrl(pageId: string): string {
  return `https://app.notion.com/p/${pageId.replace(/-/g, "")}`;
}

export function repoUrl(repo: string): string {
  return `https://github.com/${repo}`;
}

/**
 * KST 시각을 라운드테이블 규약 표기("2026-11-24 03:20")로 만듭니다.
 */
export function kstStamp(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")} ${pick("hour")}:${pick("minute")}`;
}
