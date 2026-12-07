import { createHash } from "node:crypto";
import { checkCodex, runCodexJob } from "../local-codex";
import { brokerPrompt, brokerReply } from "./adapters";
import type { BrokerStore } from "./store";

export function startBrokerCodex(store: BrokerStore) {
  if (process.env.AGENT_HUB_BROKER_CODEX !== "1") return;
  let running = false, next = 0;
  const tick = async () => {
    if (running || Date.now() < next) return;
    running = true;
    try {
      if (!await store.codexPending()) return;
      const connection = await checkCodex();
      if (!connection.ready || !connection.executable) {
        next = Math.min(connection.retryAt ?? Date.now() + 300_000, Date.now() + 900_000);
        return;
      }
      const claim = await store.claimCodex();
      if (!claim) return;
      try {
        const answer = await runCodexJob(connection.executable, "Codex", brokerPrompt(claim.envelope, claim.thread));
        const providerReceipt = "codex-local:" + createHash("sha256").update(claim.envelope.message_id + "\n" + answer).digest("hex");
        const proof = { kind: "received" as const, providerReceipt, deliveredAt: new Date().toISOString() };
        let reply: unknown;
        try { reply = brokerReply(claim.envelope, answer); }
        catch {
          await store.settleBridge(claim, { ...proof, issue: "Codex 결과의 구조화 회신 형식을 확인하세요." });
          return;
        }
        await store.settleBridge(claim, { ...proof, reply });
      } catch {
        await store.settleBridge(claim, { kind: "failed", issue: "Codex 읽기 전용 실행에서 결과를 확인하지 못했습니다." });
      }
    } catch { /* The durable claim expires if execution was interrupted. */ }
    finally { running = false; }
  };
  setInterval(() => { void tick(); }, 10_000).unref();
  void tick();
}
