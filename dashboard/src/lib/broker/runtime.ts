import { readBus } from "../agent-message-bus";
import { brokerAdapters } from "./adapters";
import { agent } from "./protocol";
import { databaseUrl, getBrokerStore, type BridgeReport, type BrokerStore } from "./store";
import { startBrokerCodex } from "./codex-adapter";

export function brokerPump(dir: string, store: BrokerStore, adapters = brokerAdapters(dir)) {
  return async () => {
    await store.expire();
    const claims = await store.claimBridge();
    if (!claims.length) return;
    const snapshot = readBus(dir);
    await Promise.allSettled(claims.map(async claim => {
      let report: BridgeReport;
      try {
        const adapter = adapters.get(agent(claim.envelope.recipient_id));
        report = adapter ? adapter.observeOrStage(claim, snapshot) :
          { kind: "failed", issue: "이 에이전트에 등록된 브리지가 없습니다." };
      } catch {
        // Retrying the mirror write reuses the exact UUID. A prepared or
        // ambiguous provider send stays with its existing transport worker.
        report = { kind: "retry", issue: "기존 실행기의 요청 준비를 확인하지 못했습니다." };
      }
      return store.settleBridge(claim, report);
    }));
  };
}

const running = globalThis as typeof globalThis & { autossBrokerWorker?: NodeJS.Timeout };
export function startBrokerRuntime(dir: string) {
  if (process.env.AGENT_HUB_OFFLINE_PREVIEW === "1" || !databaseUrl() || running.autossBrokerWorker) return;
  const pump = brokerPump(dir, getBrokerStore());
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try { await pump(); } catch { /* Durable leases let the next tick resume. */ }
    finally { busy = false; }
  }
  running.autossBrokerWorker = setInterval(() => { void tick(); }, 2500).unref();
  startBrokerCodex(getBrokerStore());
  void tick();
}
