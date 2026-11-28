import {createHash} from "node:crypto";
import {browserConfigured,browserJobs,queueBrowserJob,browserTarget,type BrowserJob,type BrowserRole} from "./browser-bridge";
import {completedPacket,makeHandoff,type ProjectRun,type Step} from "./project-plan";
import {quotaNotice} from "./discussion";
import {sharedReports,type AgentQuestion} from "./agent-questions";
import {deliveries} from "./team-inbox";
export function usesBrowserProjectStep(dir:string,run:ProjectRun,step:Step){return run.mode==="connected"&&(step.role==="Dot"||step.role==="Instinct")&&!step.instinctMailFallback&&!step.threadId&&!!(step.browserJobId||(!step.started&&!deliveries(dir).some(delivery=>delivery.id===step.id)));}
export function browserResult(step:Step){const r=step.browserReply,id=step.browserJobId;if(!r||!id||r.role!==step.role||r.direction!=="received"||!browserTarget(r.role,r.url)||!r.messageId||!step.started||!Number.isFinite(Date.parse(r.at))||Date.parse(r.at)<Date.parse(step.started)||!new RegExp(`\\brequest_id\\s*:\\s*${id}\\b`).test(r.body))return;return completedPacket(r.body,step.id,step.role);}
export function browserReplyPatch(run: ProjectRun, step: Step, job: BrowserJob): Partial<Step> | undefined {
  if (job.id !== (step.browserJobId || step.id) || job.role !== step.role ||
      job.origin.runId !== run.id || job.origin.stepId !== step.id || job.state !== "reply" || !job.reply) return;
  const proof = { browserJobId: job.id, browserSentAt: job.outgoing?.at, transport: "browser" as const,
    started: job.at, browserReply: job.reply };
  if (quotaNotice(job.reply.body)) return { ...proof, nativeReply: job.reply.body, status: "attention",
    quota: true, detail: "실제 브라우저 회신에서 사용량 제한을 확인했습니다." };
  const result = browserResult({ ...step, ...proof });
  if (result) return { ...proof, result, status: "done", quota: false, finished: job.reply.at,
    detail: `실제 ${step.role === "Dot" ? "Dot 웹" : "Instinct WhatsApp"}의 요청 번호와 완료 회신 확인` };
  return { ...proof, nativeReply: job.reply.body, status: "attention",
    detail: "실제 서비스의 확인 질문 또는 완료 형식 확인 필요" };
}
export function browserProjectStep(dir:string,run:ProjectRun,index:number):Partial<Step>{
 const step=run.stages[index],id=step.browserJobId||step.id;
 const link:Pick<Step,"browserJobId"|"browserSentAt"|"transport">={browserJobId:id,browserSentAt:undefined,transport:"browser"};
 let job=browserJobs(dir).find(j=>j.id===id);
 if(!job&&!browserConfigured(dir,step.role))return{...link,status:"attention",detail:"Dot 웹 · Instinct WhatsApp 연결에서 실제 대화를 먼저 지정하세요. 메일로 자동 우회하지 않습니다."};
 if(!job){const body=[`request_id: ${id}`,step.messageVersion===2 ? "AUTOSS Hub가 기존 "+step.role+" 대화에 전달하는 요청입니다." : "Agent Hub delivers this request to your actual existing conversation. Other named services are separate providers; Hub forwards actual replies between them. Do not look them up as agents inside your own provider or contact them independently.",makeHandoff(run,index),step.feedback?"같은 업무의 추가 설명\n"+step.feedback:"",`이 대화에 결과를 남겨 주세요. 질문과 결과에는 request_id: ${id}를 붙여 주세요. 사용자 확인이 필요하면 AUTOSS-ASK | ${step.id}-1 | ${run.project} | (질문)을 적어 주세요. 실제 결과를 완료했을 때의 연결 표지는 아래와 같습니다.\n[FROM:${step.role}]\nAH-DONE ${step.id} ${step.role}\nrequest_id: ${id}\n(실제 결과와 확인 근거)\nAH-END`].filter(Boolean).join("\n\n");job=queueBrowserJob(dir,{id,role:step.role as BrowserRole,body,origin:{runId:run.id,stepId:step.id,title:run.title}});}
 if(job.role!==step.role||job.origin.runId!==run.id||job.origin.stepId!==step.id)throw Error("실제 브라우저 대화의 프로젝트·수신자가 다릅니다.");
 if(job.outgoing)link.browserSentAt=job.outgoing.at;
 const started=job.at;
 const reply = browserReplyPatch(run,step,job);
 if(reply)return reply;
 if(job.providerPending)return{...link,started,status:"waiting",nextCheck:Date.now()+3000,detail:"WhatsApp 전송 대기 · 동일 요청의 전송 확인 중"};
 if(job.state==="attention")return{...link,started,status:"attention",detail:job.detail};
 return{...link,started,status:"waiting",nextCheck:Date.now()+3000,detail:job.outgoing?"실제 웹 대화 발신 원문 확인 · 같은 요청 번호 회신 대기":job.state==="queued"?"브라우저 연결 수신 대기":job.state==="uncertain"?"전송 여부 확인 중 · 자동 재전송하지 않음":"실제 브라우저 대화로 전달 중"};
}
export function browserProjectQuestions(runs:ProjectRun[],jobs:ReturnType<typeof browserJobs>){const output:AgentQuestion[]=[];for(const job of jobs){if(!job.reply||job.state!=="reply")continue;const run=runs.find(r=>r.id===job.origin.runId),step=run?.stages.find(s=>s.id===job.origin.stepId);if(!run||!step||!(step.browserJobId===job.id||step.previousBrowserJobs?.includes(job.id)))continue;const reports=sharedReports(job.reply.body).filter(r=>(r.key===step.id||r.key.startsWith(step.id+"-"))&&(!r.project||r.project===run.project));const closed=new Set(reports.filter(r=>r.closed).map(r=>r.key));for(const report of reports){if(!report.question)continue;output.push({id:createHash("sha256").update(JSON.stringify(["browser-question",run.id,step.id,job.id,report.key])).digest("hex").slice(0,32),role:job.role,source:"브라우저",question:report.question,at:job.reply.at,url:`#room/${run.id}/${step.id}`,topic:run.title,project:run.project,runId:run.id,stepId:step.id,reportId:report.key,closed:closed.has(report.key)||step.status==="done"||step.browserJobId!==job.id,via:job.role==="Dot"?"개인 Dot 웹 대화":"실제 WhatsApp"});}}return output;}
