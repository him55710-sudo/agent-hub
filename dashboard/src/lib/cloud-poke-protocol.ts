import { createHmac, timingSafeEqual } from "node:crypto";

export type CloudEvent = { id: string; kind: "progress" | "approval" | "final"; text: string; at: string; providerUser: string };
export type CloudJob = {
  id: string; project: string; prompt: string; created: string; updated: string;
  state: "sending" | "waiting" | "approval" | "completed" | "uncertain" | "failed";
  events: CloudEvent[]; issue?: string; parent?: string;
  originPrompt?: string;
  bus?: { sessionId: string; projectId: string };
  decision?: { id: string; text: string; at: string; child: string };
};
export const cloudId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
export function cloudText(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw Error("내용 길이를 확인해 주세요.");
  return value.trim();
}
function secret() {
  const value = process.env.AUTOSS_DEVICE_SECRET?.trim();
  if (!value || value.length < 32) throw Error("서버 인증 설정을 확인하세요.");
  return value;
}
export function cloudPrefix(email: string) {
  return "cloud-poke/" + createHmac("sha256", secret()).update(email.toLowerCase()).digest("hex") + "/";
}
export function cloudCapability(email: string, id: string) {
  return createHmac("sha256", secret()).update("poke-callback-v1:" + email.toLowerCase() + ":" + id).digest("hex");
}
export function equalSecret(a: unknown, b: string) {
  if (typeof a !== "string" || b.length < 32 || a.length !== b.length) return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
export function appendCloudEvent(job: CloudJob, event: CloudEvent): CloudJob {
  if (!cloudId(event.id) || !["progress", "approval", "final"].includes(event.kind)) throw Error("Invalid event");
  cloudText(event.text, 20000);
  const old = job.events.find(row => row.id === event.id);
  if (old) {
    if (old.kind !== event.kind || old.text !== event.text || old.providerUser !== event.providerUser) throw Error("Event ID conflict");
    return job;
  }
  if (job.state === "completed" || job.state === "approval" || job.decision) throw Error("This request is closed. Use the continuation request ID.");
  if (job.events.length >= 20) throw Error("Event limit reached; submit a new owner request.");
  return { ...job, updated: event.at, issue: undefined, events: [...job.events, event],
    state: event.kind === "final" ? "completed" : event.kind === "approval" ? "approval" : "waiting" };
}
export function decideCloudJob(job: CloudJob, text: string, id: string, child: string, at: string): CloudJob {
  if (!cloudId(id) || !cloudId(child)) throw Error("Invalid decision ID");
  text = cloudText(text, 4000);
  if (job.decision) {
    if (job.decision.id !== id || job.decision.text !== text) throw Error("이미 답한 확인 요청입니다.");
    return job;
  }
  if (job.state !== "approval") throw Error("답변할 확인 요청이 없습니다.");
  return { ...job, updated: at, decision: { id, text, child, at } };
}
export function cloudWire(email: string, job: CloudJob) {
  return ["[AUTOSS SERVER REQUEST]", "You are Poke, connected to the owner's autoss workspace.",
    "Return your actual answer using the autoss_submit_result MCP tool. Do not claim other agents have answered.",
    "Use kind=approval for any question requiring owner consent. Stop until the owner sends a continuation.",
    "Use kind=final only for the completed answer; kind=progress is optional. External sending, publishing, payment and final submission require an explicit owner decision for that action.",
    "Use a fresh UUID v4 event_id, retaining that UUID if retrying the same tool call.",
    "request_id: " + job.id, "callback_token: " + cloudCapability(email, job.id),
    "project: " + job.project, "[OWNER REQUEST]", job.prompt, "[END OWNER REQUEST]"].join("\n");
}
export function cloudContinuationPrompt(job: CloudJob) {
  const question = job.events.findLast(event => event.kind === "approval");
  if (!question || !job.decision) throw Error("Missing owner decision");
  return ["Continue the previous autoss request: " + job.id, "Original owner request:", job.originPrompt || job.prompt,
    "Your approval question:", question.text, "Owner decision (applies only to that question):", job.decision.text,
    "If the owner declined, do not execute the declined action. Report the result using this NEW request ID."].join("\n");
}
