import { randomUUID } from "node:crypto";
import { cueWebhookJobs, queueCueWebhook, correlatedCueReply, cueWebhookConfig } from "./cue-webhook";
import { makeHandoff, type ProjectRun, type Step } from "./project-plan";
import { quotaNotice } from "./discussion";

export function usesCueWebhookStep(run: ProjectRun, step: Step) {
  return run.mode === "connected" && step.role === "Cue" && (step.transport === "cue-webhook" || !!step.cueWebhookJobId);
}
export function cueWebhookResult(step: Step) {
  const receipt = step.cueWebhookReply, delivery = step.cueWebhookDelivery;
  if (!receipt || !delivery || !step.cueWebhookJobId || step.role !== "Cue") return;
  return correlatedCueReply({ id: step.cueWebhookJobId, state: "accepted", sentAt: delivery.sentAt, replyFrom: delivery.replyFrom }, receipt);
}
export function cueWebhookProjectStep(dir: string, run: ProjectRun, index: number): Partial<Step> {
  const step = run.stages[index], id = step.cueWebhookJobId || step.id;
  const link = { transport: "cue-webhook" as const, cueWebhookJobId: id };
  let job = cueWebhookJobs(dir).find(j => j.id === id);
  if (!job) {
    const previous=cueWebhookJobs(dir).find(j=>j.id===step.previousCueWebhookJobs?.at(-1));
    const body = [run.council ? "Kirio individual meeting contribution." : "This authenticated autoss request is for the real Lago (Cue) service. Agent Hub delivers assignments to the separate real services; write assignments here and use only the supplied actual peer replies. Do not look up peers inside Cue or contact them independently.", makeHandoff(run, index), previous?.incoming?"Cue의 이전 실제 회신:\n"+previous.incoming.body:"", step.feedback ? "오너의 추가 설명:\n" + step.feedback : "", `Return the actual result by email to the existing owner address, with subject [AUTOSS-CUE] ${id}. Exact plain-text body: first line [FROM:Cue], second line AH-DONE ${id} Cue, next line request_id: ${id}, then the actual work result, last line AH-END. Acknowledgement alone is not completion. Do not include webhook URLs, credentials or authentication headers.`].filter(Boolean).join("\n\n");
    job = queueCueWebhook(dir, id, body, { runId: run.id, stepId: step.id, title: run.title, project: run.project });
  }
  if (job.origin.runId !== run.id || job.origin.stepId !== step.id) throw Error("Cue 웹훅 요청의 프로젝트가 다릅니다.");
  if(job.state==="queued"&&cueWebhookConfig(dir)?.id!==job.connectionId)return{...link,status:"attention",detail:"Cue 연결 정보가 변경됐습니다. 이전 요청은 보존하며 새 경로로 자동 전송하지 않습니다."};
  const delivery = { sentAt: job.sentAt, acceptedAt: job.acceptedAt, responseStatus: job.responseStatus, replyFrom: job.replyFrom };
  if (job.reply) {
    const result = correlatedCueReply({ ...job, state: "accepted" }, job.reply);
    if (!result) return { ...link, status: "attention", detail: "Cue 결과 메일의 요청 번호와 발신 계정을 확인하세요." };
    if (quotaNotice(result)) return { ...link, cueWebhookDelivery: delivery, cueWebhookReply: job.reply, nativeReply: job.reply.body, quota: true, status: "attention", detail: "실제 Cue 회신에서 사용량 제한을 확인했습니다." };
    return { ...link, cueWebhookDelivery: delivery, cueWebhookReply: job.reply, result, status: "done", quota: false, started: job.sentAt || job.at, finished: job.reply.at, detail: "Cue 웹훅 요청과 같은 번호의 실제 결과 메일 확인" };
  }
  return { ...link, cueWebhookDelivery: delivery, cueWebhookIncoming:job.incoming,nativeReply:job.incoming?.body, started: job.sentAt || job.at, status: job.state === "attention" ? "attention" : "waiting", quota: job.responseStatus === 429, detail: job.detail, nextCheck: Date.now() + 4000 };
}
export function retryCueWebhook(step: Step, dir: string) {
  const job = cueWebhookJobs(dir).find(j => j.id === step.cueWebhookJobId);
  if (!job || !(job.state === "attention" && job.responseStatus && job.responseStatus >= 400 && job.responseStatus < 500) && !(job.state === "reply" && step.quota)) throw Error("Cue 접수 여부가 불확실합니다. 원문 회신을 먼저 확인하세요. 자동으로 다시 보내지 않습니다.");
  (step.previousCueWebhookJobs ??= []).push(job.id);
  step.cueWebhookJobId = randomUUID(); step.cueWebhookReply = undefined; step.cueWebhookDelivery = undefined;
}
