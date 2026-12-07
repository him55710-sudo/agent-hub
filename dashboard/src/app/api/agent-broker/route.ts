import { getConfig } from "@/lib/env";
import { capabilityRegistry } from "@/lib/broker/adapters";
import { brokerError, brokerJson } from "@/lib/broker/client-api";
import { brokerLoopback } from "@/lib/broker/config";
import { databaseUrl, getBrokerStore } from "@/lib/broker/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const directory = getConfig().localDir;
  if (!directory || !brokerLoopback(request)) return brokerJson({ code: "owner_local_only", error: "오너 Hub에서 브로커를 확인하세요." }, 404);
  try {
    if (!databaseUrl()) return brokerJson({ configured: false, agents: await capabilityRegistry(directory, []), threads: [] });
    const store = getBrokerStore(), threadId = new URL(request.url).searchParams.get("thread");
    if (threadId) return brokerJson({ configured: true, ...await store.view(threadId, "owner") });
    const { threads, clients } = await store.overview();
    return brokerJson({ configured: true, threads, agents: await capabilityRegistry(directory, clients) });
  } catch (error) { return brokerError(error); }
}
