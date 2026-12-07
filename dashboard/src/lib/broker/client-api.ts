import { brokerClientOrigin } from "./config";
import { brokerOpenApi } from "./openapi";
import { BrokerError, id, integer, untrustedNotice, type AgentId, type Scope } from "./protocol";
import { getBrokerStore, type BrokerStore } from "./store";

export function brokerJson(data: unknown, status = 200, headers: Record<string,string> = {}) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export function brokerError(error: unknown) {
  if (!(error instanceof BrokerError)) return brokerJson({ code: "broker_unavailable", error: "브로커 저장소 상태를 확인하세요." }, 503);
  return brokerJson({ code: error.code, error: error.message }, error.status, error.status === 401
    ? { "WWW-Authenticate": 'Bearer realm="Agent Hub"' } : {});
}

export async function brokerBody(request: Request): Promise<unknown> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json"))
    throw new BrokerError("invalid_json", "application/json 요청이 필요합니다.", 415);
  const reader = request.body?.getReader();
  if (!reader) throw new BrokerError("invalid_json", "JSON 본문이 필요합니다.");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.length;
      if (bytes > 10_000) {
        void reader.cancel().catch(() => {});
        throw new BrokerError("body_too_large", "요청 본문 길이가 10KB를 넘었습니다.", 413);
      }
      chunks.push(chunk.value);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { throw new BrokerError("invalid_json", "유효한 JSON 본문이 필요합니다."); }
  } finally { reader.releaseLock(); }
}

type Context = { expected?: AgentId; prefix: string; store?: BrokerStore };
export async function handleBrokerClient(request: Request, path: string[], context: Context) {
  try {
    const origin = brokerClientOrigin(request);
    if (!origin) return brokerJson({ code: "route_unavailable", error: "허용된 브로커 주소를 확인하세요." }, 404);
    const [root, resource, action, extra] = path;
    const method = request.method;
    if (root === "openapi.json" && path.length === 1 && method === "GET")
      return brokerJson(brokerOpenApi(origin + context.prefix));
    let scope: Scope;
    if (root === "identity" && path.length === 1 && method === "GET") scope = "identity:read";
    else if (root === "inbox" && path.length === 1 && method === "GET") scope = "inbox:read";
    else if (root === "threads" && path.length === 2 && method === "GET") scope = "thread:read";
    else if (root === "messages" && path.length === 1 && method === "POST") scope = "message:send";
    else if (root === "messages" && action === "ack" && !extra && method === "POST") scope = "message:ack";
    else if (root === "tasks" && action === "status" && !extra && method === "POST") scope = "task:report";
    else return brokerJson({ code: "unknown_operation", error: "OpenAPI 명세의 경로와 메서드를 사용하세요." }, 404);

    const store = context.store ?? getBrokerStore();
    const user = await store.authenticate(request.headers.get("authorization"), scope, context.expected);
    if (scope === "identity:read") return brokerJson({ agent_id: user.agent, scopes: user.scopes });
    if (scope === "inbox:read") {
      const value = new URL(request.url).searchParams.get("limit");
      const limit = integer(value === null ? undefined : Number(value), 1, 50, 20);
      return brokerJson({ messages: await store.inbox(user.agent, limit), payload_notice: untrustedNotice });
    }
    if (scope === "thread:read") return brokerJson({ ...await store.view(id(resource), user.agent), payload_notice: untrustedNotice });
    if (scope === "message:send") return brokerJson(await store.send(user.agent, await brokerBody(request)), 202);
    if (scope === "message:ack") return brokerJson(await store.acknowledge(user.agent, id(resource)));
    return brokerJson(await store.report(user.agent, id(resource), await brokerBody(request)));
  } catch (error) { return brokerError(error); }
}
