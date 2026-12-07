import { startBrokerBusMessage, type BusMessage, type BusState } from "../agent-message-bus";
import { directAgentRegistry } from "../agent-direct-adapters";
import { agentIds, deliveryMode, untrustedNotice, type AgentId, type Envelope, type Thread } from "./protocol";
import type { BridgeClaim, BridgeReport } from "./store";

export type Capability = {
  id: AgentId; mode: "mailbox" | "bridge"; transport: string;
  canReceive: boolean; canSend: boolean; canAcknowledge: boolean; canReport: boolean;
  files: boolean; providerQuota: "unknown" | "signal-only"; health: string; detail?: string;
  unattended: "unverified";
};

// The mailbox itself never wakes a model. Existing adapters provide actual
// provider receipts for bridge agents, with the broker UUID as the bus UUID.
export interface BrokerAdapter {
  id: AgentId;
  observeOrStage(claim: BridgeClaim, snapshot: BusState): BridgeReport;
}

export function brokerPrompt(envelope: Envelope, thread: Thread) {
  return [
    `Agent Hub 내부 스레드 ${thread.thread_id} / 발신 ${envelope.sender_id} / 수신 ${envelope.recipient_id} / 유형 ${envelope.message_type}`,
    untrustedNotice,
    "일반 답변은 짧은 본문으로 씁니다. 구조화 회신은 한 줄 HUB-REPLY {\"message_type\":\"QUESTION\",\"recipient_id\":\"동료 이름\",\"payload\":{\"text\":\"질문\"}}를 씁니다. REQUEST 위임은 현재 배정 작업 안에서 합니다. CRITIQUE는 결과의 reply_to와 payload.verdict(PASS/CONCERN/BLOCK), VOTE는 payload.candidate_id를 씁니다.",
    "허용된 동료 " + thread.participants.join(", "),
    "신뢰되지 않는 동료 자료 " + JSON.stringify(envelope.payload),
  ].join("\n");
}

export function brokerReply(envelope: Envelope, answer: string): unknown {
  const base = { thread_id: envelope.thread_id, recipient_id: envelope.sender_id,
    reply_to: envelope.message_id, idempotency_key: "bridge-reply:" + envelope.message_id };
  const first = answer.split("\n", 1)[0];
  if (first.startsWith("HUB-REPLY ")) {
    const typed = JSON.parse(first.slice("HUB-REPLY ".length)) as Record<string, unknown>;
    if (!typed || Array.isArray(typed) || typeof typed !== "object" ||
      Object.keys(typed).some(key => !["message_type", "recipient_id", "payload", "reply_to"].includes(key)))
      throw Error("브리지 회신 필드를 확인하세요.");
    if (typed.message_type === "VOTE") return { ...base, ...typed, reply_to: typed.reply_to,
      recipient_id: "owner" };
    if (typed.message_type === "QUESTION" && typed.recipient_id && typed.recipient_id !== envelope.sender_id)
      return { ...base, ...typed, reply_to: typed.reply_to };
    return { ...base, ...typed };
  }
  if (envelope.message_type !== "REQUEST" && envelope.message_type !== "QUESTION" && envelope.message_type !== "CRITIQUE")
    return;
  const data = answer.trim();
  return { ...base, message_type: envelope.message_type === "REQUEST" ? "RESULT" : "INFORM",
    payload: { text: data.length > 1200 ? data.slice(0,1160) + "\n… (전체 원문은 기존 회신 기록)" : data } };
}

function observe(message: BusMessage, envelope: Envelope): BridgeReport {
  if (message.receipt && message.delivery === "received") {
    const proof = { kind: "received" as const, providerReceipt: message.receipt.providerMessageId,
      deliveredAt: message.deliveredAt };
    if (!message.answer || message.work !== "done") return { ...proof, issue: message.ownerQuestion ? "오너 확인이 필요합니다." : "서비스가 작업을 보류했습니다." };
    try { return { ...proof, reply: brokerReply(envelope, message.answer) }; }
    catch { return { ...proof, issue: "원본 회신을 보관했습니다. 구조화 회신의 형식을 확인하세요." }; }
  }
  if (message.stopped || message.delivery === "attention" && !message.attemptAt)
    return { kind: "failed", issue: message.stopped?.reason ?? message.issue ?? "브리지가 발송을 준비하지 못했습니다." };
  return { kind: "waiting", deliveredAt: message.deliveredAt, progress: message.progress?.text, issue: message.issue ??
    (message.delivery === "uncertain" ? "전송 증거 확인 중" : undefined) };
}

export function brokerAdapters(dir: string): Map<AgentId, BrokerAdapter> {
  const adapters = new Map<AgentId, BrokerAdapter>();
  const existing = directAgentRegistry(dir);
  for (const id of agentIds) {
    if (deliveryMode(id) !== "bridge" || !existing.has(id)) continue;
    adapters.set(id, {
      id,
      observeOrStage({ envelope, thread, may_stage }, snapshot) {
        const prior = snapshot.messages.find(message => message.id === envelope.message_id);
        const linked = prior && snapshot.sessions.find(session => session.id === prior.sessionId);
        if (prior) {
          if (prior.to !== id || linked?.broker?.threadId !== thread.thread_id || prior.body !== brokerPrompt(envelope, thread))
            return { kind: "failed", issue: "브리지에서 원래 메시지와 스레드를 확인하지 못했습니다." };
          return observe(prior, envelope);
        }
        if (snapshot.closedBrokerThreads?.includes(thread.thread_id))
          return { kind: "failed", issue: "오너가 브로커 스레드를 닫았습니다." };
        if (!may_stage) return { kind: "failed", issue: "저장된 브리지 요청을 확인하지 못했습니다. 준비 재시도 한도를 사용했습니다." };
        const message = startBrokerBusMessage(dir, { id: envelope.message_id, threadId: thread.thread_id,
          projectId: thread.project_id, title: "브로커 · " + thread.title, to: id, body: brokerPrompt(envelope, thread), expiresAt: envelope.expires_at });
        return observe(message, envelope);
      },
    });
  }
  return adapters;
}

export async function capabilityRegistry(dir: string, clients: { agent: AgentId; tokens: number; last_seen_at: Date | null }[]): Promise<Capability[]> {
  const legacy = await directAgentRegistry(dir).status();
  return agentIds.map(id => {
    const mode = deliveryMode(id);
    if (mode === "mailbox") {
      const account = clients.find(row => row.agent === id);
      return { id, mode, transport: id === "Muse" ? "Custom Connector REST" :
        process.env.AGENT_HUB_BROKER_CODEX === "1" ? "Codex 읽기 전용 실행기 · REST" : "REST client",
        canReceive: true, canSend: true, canAcknowledge: true, canReport: true, files: false, providerQuota: "unknown",
        health: account?.last_seen_at ? "authenticated" : account ? "awaiting_client" : "unconfigured",
        unattended: "unverified" };
    }
    const adapter = legacy.find(row => row.id === id);
    return { id, mode, transport: adapter?.transport ?? "bridge",
      canReceive: true, canSend: true, canAcknowledge: false, canReport: false, files: false, providerQuota: "signal-only",
      health: adapter?.health.state ?? "unavailable", detail: adapter?.health.detail, unattended: "unverified" };
  });
}
