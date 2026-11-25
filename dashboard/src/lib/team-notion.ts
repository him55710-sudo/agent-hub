import { refreshWorkspaceNotion } from "./notion-reader";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { parseTeamMessages, parseTeamTasks, readTeamFeed, TEAM_NOTION_PAGE, TEAM_NOTION_TASKS, TEAM_TASK_QUERY, writeTeamJson } from "./team-feed";

type Credentials = {
  client?: Awaited<ReturnType<OAuthClientProvider["clientInformation"]>>;
  tokens?: Awaited<ReturnType<OAuthClientProvider["tokens"]>>;
};
type Pending = { verifier?: string; url?: string; state: string; until: number };
type Connection = { source?: "Codex" | "OAuth"; pending?: Pending; syncing?: Promise<void>; checkedAt?: number; detail?: string };
const runtime = globalThis as typeof globalThis & { agentHubNotion?: Connection };
const service = runtime.agentHubNotion ??= {};
const endpoint = new URL("https://mcp.notion.com/mcp");

function credentialsPath(directory: string) { return join(dirname(directory), "connections"); }

function readCredentials(directory: string): Credentials {
  try { return JSON.parse(readFileSync(join(credentialsPath(directory), "notion.json"), "utf8")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

function makeProvider(directory: string, pending?: Pending): OAuthClientProvider {
  const credentialDir = credentialsPath(directory);
  const port = process.env.AGENT_HUB_LOCAL_PORT ?? "39217";
  const redirectUrl = `http://127.0.0.1:${port}/api/team-feed/notion/callback`;
  const save = (data: Credentials) => writeTeamJson(credentialDir, "notion.json", data);
  return {
    redirectUrl,
    clientMetadata: {
      client_name: "Agent Hub for Windows", redirect_uris: [redirectUrl], token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
    },
    state: () => pending?.state ?? "",
    clientInformation: () => readCredentials(directory).client,
    saveClientInformation: (client) => save({ ...readCredentials(directory), client }),
    tokens: () => pending ? undefined : readCredentials(directory).tokens,
    saveTokens: (tokens) => save({ ...readCredentials(directory), tokens }),
    redirectToAuthorization: (url) => {
      if (!pending) throw new Error("다시 Notion 연결을 눌러 인증하세요.");
      if (url.protocol !== "https:" || !["mcp.notion.com", "www.notion.so", "api.notion.com"].includes(url.hostname)) {
        throw new Error("Notion 인증 주소를 확인하지 못했습니다.");
      }
      pending.url = url.href;
    },
    saveCodeVerifier: (verifier) => { if (pending) pending.verifier = verifier; },
    codeVerifier: () => {
      if (!pending?.verifier) throw new Error("Notion 연결 시간이 지났습니다.");
      return pending.verifier;
    },
  };
}

function makeClient(directory: string, pending?: Pending) {
  const transport = new StreamableHTTPClientTransport(endpoint, { authProvider: makeProvider(directory, pending) });
  const client = new Client({ name: "agent-hub-windows", version: "1.0.0" });
  return { client, transport };
}

export async function connectTeamNotion(directory: string) {
  const pending: Pending = { state: randomBytes(32).toString("hex"), until: Date.now() + 600_000 };
  service.pending = pending;
  const { client, transport } = makeClient(directory, pending);
  try {
    await client.connect(transport, { timeout: 15_000 });
  } catch (error) {
    if (pending.url) return pending.url;
    console.error("Agent Hub Notion connect:", error instanceof Error ? error.message : "unknown");
  } finally { await transport.close(); }
  if (service.pending === pending) service.pending = undefined;
  throw new Error("Notion 연결을 시작하지 못했습니다.");
}

export async function authorizeTeamNotion(directory: string, code: string, state: string) {
  const pending = service.pending;
  if (!pending || pending.until < Date.now() || state.length !== pending.state.length ||
      !timingSafeEqual(Buffer.from(state), Buffer.from(pending.state))) throw new Error("Notion 인증 요청이 만료되었습니다.");
  service.pending = undefined;
  const { transport } = makeClient(directory, pending);
  await transport.finishAuth(code);
  await service.syncing;
  await syncTeamNotion(directory, true);
  if (service.detail) throw new Error(service.detail);
}

function readToolText(result: Record<string, unknown>) {
  const raw = (Array.isArray(result.content) ? result.content : [])
    .filter((item) => item?.type === "text" && typeof item.text === "string").map((item) => item.text).join("\n");
  let data: unknown = result.structuredContent ?? raw;
  if (!result.structuredContent) {
    try { data = JSON.parse(raw) as unknown; } catch { /* Notion can also return Markdown. */ }
  }
  if (result.isError) {
    const error = data as { code?: string; status?: number; additional_data?: { tool_error_code?: string } } | null;
    if (error?.status === 404 || error?.status === 403 || error?.additional_data?.tool_error_code === "data_source_not_found") {
      throw new Error("접근 권한 없음");
    }
    throw new Error("조회 실패");
  }
  return data;
}

export function teamNotionStatus(directory: string) {
  const connected = Boolean(readCredentials(directory).tokens?.access_token);
  return { connected: service.source === "Codex" || connected, source: service.source, syncing: Boolean(service.syncing), detail: service.detail ?? null };
}

export function syncTeamNotion(directory: string, force = false) {
  if (service.syncing) return service.syncing;
  if (!force && Date.now() - (service.checkedAt ?? 0) < 30_000) return;
  service.checkedAt = Date.now();
  service.syncing = refreshWorkspaceNotion(directory).then(detail => { service.source = "Codex"; service.detail = detail; }).catch(async () => {
    if (readCredentials(directory).tokens?.access_token) { service.source = "OAuth"; await refresh(directory); }
    else { service.source = undefined; service.detail = "Codex의 Notion 연결을 확인하거나 Notion을 직접 연결하세요."; }
  }).finally(() => { service.syncing = undefined; });
  return service.syncing;
}

async function refresh(directory: string) {
  const { client, transport } = makeClient(directory);
  try {
    await client.connect(transport, { timeout: 15_000 });
    const { tools } = await client.listTools(undefined, { timeout: 15_000 });
    const fetchTool = tools.find((tool) => /^(notion[-_])?fetch$/.test(tool.name));
    const queryTool = tools.find((tool) => /^(notion[-_])?query[-_]data[-_]sources$/.test(tool.name));
    const query = { data_source_urls: [`collection://${TEAM_NOTION_TASKS}`], query: TEAM_TASK_QUERY };
    const [messages, tasks] = await Promise.allSettled([
      (async () => {
        if (!fetchTool) throw new Error("조회 기능 없음");
        const page = await client.callTool({ name: fetchTool.name, arguments: { id: TEAM_NOTION_PAGE } }, undefined, { timeout: 30_000 });
        const data = readToolText(page) as string | { text?: string } | null;
        const markdown = typeof data === "string" ? data : data?.text;
        if (!markdown) throw new Error("응답 형식 확인 필요");
        const document = { title: (typeof data === "object" && data && "title" in data ? String(data.title) : "에이전트 라운드테이블"), markdown: markdown.match(/<content>\s*([\s\S]*?)\s*<\/content>/)?.[1] ?? markdown, url: "https://app.notion.com/p/" + TEAM_NOTION_PAGE.replaceAll("-", ""), at: new Date().toISOString() };
        return { messages: parseTeamMessages(markdown), document };
      })(),
      (async () => {
        if (!queryTool) throw new Error("조회 기능 없음");
        const result = await client.callTool({ name: queryTool.name, arguments: queryTool.inputSchema.properties?.data ? { data: query } : query }, undefined, { timeout: 30_000 });
        const data = readToolText(result) as { results?: Record<string, unknown>[] } | null;
        if (!Array.isArray(data?.results)) throw new Error("응답 형식 확인 필요");
        return parseTeamTasks(data.results);
      })(),
    ]);
    const issues = [
      messages.status === "rejected" ? `라운드테이블 ${safeIssue(messages.reason)}` : "",
      tasks.status === "rejected" ? `작업 DB ${safeIssue(tasks.reason)}` : "",
    ].filter(Boolean);
    service.detail = issues.length
      ? `${issues.join(" · ")}. 두 원본이 있는 워크스페이스를 선택해 Notion을 다시 연결하세요.`
      : undefined;

    if (messages.status === "fulfilled" || tasks.status === "fulfilled") {
      const feed = readTeamFeed(directory);
      writeTeamJson(directory, "team-feed.json", {
        ...feed,
        messages: messages.status === "fulfilled" ? messages.value.messages : feed.messages,
        document: messages.status === "fulfilled" ? messages.value.document : feed.document,
        tasks: tasks.status === "fulfilled" ? tasks.value : feed.tasks,
        notionAt: issues.length ? feed.notionAt : new Date().toISOString(),
      });
    }
  } catch (error) {
    service.detail = "Notion에서 새 자료를 읽지 못했습니다. 원본 권한을 확인하고 다시 동기화하세요.";
    console.error("Agent Hub Notion sync:", error instanceof Error ? error.message : "unknown");
  } finally { await transport.close(); }
}

function safeIssue(reason: unknown) {
  const message = reason instanceof Error ? reason.message : "";
  return ["접근 권한 없음", "조회 기능 없음", "응답 형식 확인 필요"].includes(message) ? message : "조회 실패";
}
