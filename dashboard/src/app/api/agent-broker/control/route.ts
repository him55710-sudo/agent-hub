import { getConfig } from "@/lib/env";
import { closeBrokerBusThread } from "@/lib/agent-message-bus";
import { brokerBody, brokerError, brokerJson } from "@/lib/broker/client-api";
import { brokerLoopback } from "@/lib/broker/config";
import { id, object } from "@/lib/broker/protocol";
import { brokerOwnerToken, getBrokerStore } from "@/lib/broker/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const directory = getConfig().localDir;
  if (!directory || !brokerLoopback(request)) return brokerJson({ code: "owner_local_only", error: "로컬 Hub에서 실행하세요." }, 404);
  if (!brokerOwnerToken(request.headers.get("authorization"))) return brokerJson({ code: "owner_token", error: "오너 관리 토큰이 필요합니다." }, 401);
  try {
    const input = object(await brokerBody(request), ["action", "data"]);
    const store = getBrokerStore();
    if (input.action === "issue-token") return brokerJson(await store.issueToken(input.data), 201);
    if (input.action === "revoke-token") {
      await store.revokeToken(id(input.data)); return brokerJson({ revoked: true });
    }
    if (input.action === "open-thread") return brokerJson(await store.open(input.data), 201);
    if (input.action === "close-thread") {
      const threadId = id(input.data);
      await store.view(threadId, "owner");
      closeBrokerBusThread(directory, threadId);
      await store.closeThread(threadId);
      return brokerJson({ closed: true });
    }
    if (input.action === "send") return brokerJson(await store.send("owner", input.data), 202);
    return brokerJson({ code: "invalid_action", error: "지원되는 브로커 관리 동작을 선택하세요." }, 400);
  } catch (error) { return brokerError(error); }
}
