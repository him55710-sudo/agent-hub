import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { codexEnvironment, findCodex } from "./local-codex";

const ALLOWED = new Set(["notion.fetch", "notion.search", "notion.notion-create-pages", "notion.notion-update-page", "gmail.read_attachment", "gmail.search_emails", "gmail.read_email_thread", "gmail.send_email", "gmail.get_profile", "google_calendar.list_calendars", "google_calendar.search_events", "github.get_repo", "github.fetch", "github.fetch_file", "github.search_issues", "github.fetch_issue", "github.create_blob", "github.create_tree", "github.create_commit", "github.create_branch", "github.update_ref", "github.create_pull_request", "github.add_comment_to_issue"]);
type ToolResult = { isError?: boolean; structuredContent?: unknown; content?: { type: string; text?: string }[] };
type Bridge = Awaited<ReturnType<typeof connect>>;
const shared = globalThis as typeof globalThis & { hubConnector?: Promise<Bridge> };

async function connect() {
  const executable = await findCodex();
  const child = spawn(executable, ["app-server", "--listen", "stdio://"], {
    windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env: codexEnvironment(),
  });
  let serial = 0;
  let idle: NodeJS.Timeout | undefined;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  const close = () => {
    if (idle) clearTimeout(idle);
    for (const req of pending.values()) { clearTimeout(req.timer); req.reject(new Error("Codex 연결이 종료되었습니다.")); }
    pending.clear();
    child.kill();
  };
  const rpc = <T>(method: string, params: object): Promise<T> => new Promise((resolve, reject) => {
    if (idle) clearTimeout(idle);
    const id = ++serial;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error("Codex 연결 응답 시간이 초과되었습니다.")); if (!pending.size) close(); }, 60_000);
    pending.set(id, { resolve: (v) => resolve(v as T), reject, timer });
    child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
  });
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.method) {
      if (msg.id !== undefined) child.stdin.write(JSON.stringify({ id: msg.id, error: { code: -32601, message: "Interactive approval requires Codex." } }) + "\n");
      return;
    }
    const req = pending.get(msg.id);
    if (!req) return;
    pending.delete(msg.id);
    clearTimeout(req.timer);
    if (msg.error) req.reject(new Error("Codex에서 연결 앱 요청을 처리하지 못했습니다."));
    else req.resolve(msg.result);
    if (!pending.size) idle = setTimeout(close, 90_000).unref();
  });
  child.once("error", close);
  child.stdin.on("error", close);
  child.once("close", () => { shared.hubConnector = undefined; lines.close(); close(); });
  try {
    await rpc("initialize", { clientInfo: { name: "agent-hub", version: "1.1.0" }, capabilities: { experimentalApi: true } });
    child.stdin.write('{"method":"initialized"}\n');
    const { thread } = await rpc<{thread:{id:string}}>("thread/start", { cwd: process.cwd(), sandbox: "read-only", approvalPolicy: "never", ephemeral: true, config: { "features.apps": true } });
    const { data } = await rpc<{ data: {name:string;tools:Record<string,unknown>}[] }>("mcpServerStatus/list", { threadId: thread.id, serverName: "codex_apps", detail: "toolsAndAuthOnly" });
    const tools = data.find(s => s.name === "codex_apps")?.tools ?? {};
    return { tools, call: (tool: string, args: object) => rpc<ToolResult>("mcpServer/tool/call", { threadId: thread.id, server: "codex_apps", tool, arguments: args }) };
  } catch (error) { close(); throw error; }
}

export async function callConnectedApp<T>(name: string, args: object): Promise<T> {
  if (process.env.AGENT_HUB_OFFLINE_PREVIEW === "1") throw new Error("미리보기에서는 외부 서비스에 연결하지 않습니다.");
  if (!ALLOWED.has(name)) throw new Error("지원하지 않는 앱 기능입니다.");
  const bridge = await (shared.hubConnector ??= connect().catch(e => { shared.hubConnector = undefined; throw e; }));
  if (!Object.hasOwn(bridge.tools, name)) throw new Error("Codex에서 해당 앱을 연결해 주세요.");
  const result = await bridge.call(name, args);
  if (result.isError) throw new Error("연결 앱에서 요청을 처리하지 못했습니다. 연결 권한을 확인하세요.");
  if (result.structuredContent != null) return result.structuredContent as T;
  const raw = result.content?.find(item => item.type === "text")?.text ?? "";
  try { return JSON.parse(raw) as T; } catch { throw new Error("연결 앱의 응답 형식을 확인할 수 없습니다."); }
}

export async function connectedAppTools() {
  if (process.env.AGENT_HUB_OFFLINE_PREVIEW === "1") return [];
  const bridge = await (shared.hubConnector ??= connect().catch(e => { shared.hubConnector = undefined; throw e; }));
  return Object.keys(bridge.tools).filter(name => ALLOWED.has(name));
}
