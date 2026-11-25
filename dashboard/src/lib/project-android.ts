import { androidConfig, androidJobs, androidLock, androidWireText, readAndroidReply, sendAndroidMessage, type AndroidJob } from "./android-bridge";
import { createHash } from "node:crypto";
import { completedPacket, makeHandoff, type ProjectRun, type Step } from "./project-plan";
import { quotaNotice } from "./discussion";
import { syncAndroidNotes } from "./android-notion";

export const nativeProjectRole = (role: string) => role === "Cue" || role === "Pickle" || role === "Vooy";
type Transport = {
  configured: (dir: string, role: Step["role"]) => boolean;
  find: (dir: string, id: string) => AndroidJob | undefined;
  send: typeof sendAndroidMessage;
  reply: typeof readAndroidReply;
  lock: typeof androidLock;
};
const actual: Transport = {
  configured: (dir, role) => { const app = androidConfig(dir).apps[role]; return !!(app?.input && app.send && app.response); },
  find: (dir, id) => androidJobs(dir).find(job => job.id === id),
  send: sendAndroidMessage, reply: readAndroidReply, lock: androidLock,
};
export function usesNativeProjectStep(run: ProjectRun, step: Step) {
  return run.mode === "connected" && nativeProjectRole(step.role) && !step.threadId && step.transport !== "cue-webhook" && !step.cueWebhookJobId;
}
export function nativeContextParts(id: string, body: string, maxChars = 3000) {
  if(androidWireText(id,body,true).length<=maxChars)return [];
  const parts: {id:string;body:string}[]=[];
  const digest=createHash("sha256").update(body).digest("hex");
  let offset=0;
  while(offset<body.length) {
    const hash=createHash("sha256").update(`native-context-v2:${id}:${digest}:${parts.length}`).digest("hex").slice(0,32);
    const partId=`${hash.slice(0,8)}-${hash.slice(8,12)}-${hash.slice(12,16)}-${hash.slice(16,20)}-${hash.slice(20)}`;
    const prefix=`Context part ${parts.length+1} for project request ${id}. Store as reference until the final request arrives. Do not perform tasks or contact anyone yet. Reply only AH-CONTEXT-OK followed by this message's own request_id. Reference text follows:\n`;
    let length=Math.min(2200,body.length-offset);
    while(length>0 && androidWireText(partId,prefix+body.slice(offset,offset+length),true).length>maxChars)length-=50;
    if(offset+length<body.length) {
      const newline=body.lastIndexOf("\n",offset+length-1);
      if(newline>=offset+400)length=newline+1-offset;
      else {
        const boundary=[...body.slice(offset,offset+length).matchAll(/\s/g)].at(-1)?.index;
        if(boundary===undefined)throw Error("실제 앱의 자료 경계에서 긴 단어·주소를 나눌 수 없습니다. 해당 자료를 줄여 주세요.");
        length=boundary+1;
      }
    }
    if(length>0 && /[\uD800-\uDBFF]/.test(body[offset+length-1]) && /[\uDC00-\uDFFF]/.test(body[offset+length]||""))length--;
    if(length<=0 || parts.length>=32)throw Error("실제 앱에 전달할 프로젝트 자료의 길이를 확인하세요.");
    parts.push({id:partId,body:prefix+body.slice(offset,offset+length)});offset+=length;
  }
  return parts;
}
export function nativeAwaitingReply(job: AndroidJob) {
  return job.state==="submitted" || (job.state==="uncertain" && job.detail==="입력칸은 비었지만 실제 대화의 전송 원문을 확인하지 못했습니다. 자동 재전송하지 않습니다.");
}
export async function androidProjectStep(dir: string, run: ProjectRun, index: number, transport: Transport = actual): Promise<Partial<Step>> {
  const step = run.stages[index], id = step.androidJobId || step.id;
  const link = { androidJobId: id, transport: "android" as const };
  if (!transport.configured(dir, step.role)) return { ...link, status: "attention", detail: "실제 앱의 입력·전송·답변 연결을 먼저 확인하세요. 메일로 자동 우회하지 않습니다." };
  return transport.lock(async () => {
    let job = transport.find(dir, id);
    if (!job) {
      const routing = "Agent Hub transport: Cue, Pickle, Vooy, Dot, Instinct and Poke are separate real services. Agent Hub delivers this chat to the named service and forwards the actual replies. Do not look them up in your provider's agent list or ask for canonical agent IDs. For Cue's planning phase, only WRITE the assignments in this chat; Agent Hub sends them to the peers. For synthesis, use only the peer replies supplied below. Do not contact the peers yourself.";
      const packet = `최종 회신은 첫 줄 AH-DONE ${step.id} ${step.role}, 다음 줄부터 실제 결과, 마지막 줄 AH-END 형식으로 작성하세요. request_id ${id}도 실제 결과 안에 포함하세요. 단순 수신 확인은 완료가 아닙니다.`;
      const body=[routing, makeHandoff(run, index), step.feedback ? "Owner clarification for this same project step:\n" + step.feedback : "", packet].filter(Boolean).join("\n\n");
      const origin: AndroidJob["origin"]={ runId: run.id, title: run.title, from: step.phase === "contribution" ? "Cue" : step.phase === "synthesis" ? "team" : "owner" };
      const limit=androidConfig(dir).apps[step.role]?.maxInputChars ?? (step.role==="Cue"?3000:undefined);
      const parts=limit?nativeContextParts(id,body,limit):[];
      const contextLink=parts.length?{androidContextIds:parts.map(part=>part.id)}:{};
      for(const [partIndex,part] of parts.entries()) {
        let context=transport.find(dir,part.id);
        if(!context) {
          context=await transport.send(dir,part.id,step.role,part.body,origin);
          return {...link,...contextLink,started:context.at,status:nativeAwaitingReply(context)?"waiting":"attention",detail:`원문 자료 ${partIndex+1}/${parts.length} 전달 · ${context.detail||context.state}`,nextCheck:Date.now()+12000};
        }
        if(context.role!==step.role || context.body!==part.body)throw Error("원문 자료 요청의 수신자나 내용이 다릅니다.");
        if(context.state!=="reply")context=await transport.reply(dir,part.id);
        if(context.state==="reply" && context.reply?.includes(`AH-CONTEXT-OK ${part.id}`))continue;
        return {...link,...contextLink,status:nativeAwaitingReply(context)?"waiting":"attention",detail:`원문 자료 ${partIndex+1}/${parts.length} 수신 확인 대기 · ${context.detail||context.state}`,nextCheck:Date.now()+12000};
      }
      job = await transport.send(dir, id, step.role, parts.length ? `All ${parts.length} context parts for ${id} were acknowledged in this same chat. Assemble their reference text in order and now perform that original project request. Use only the supplied actual peer replies and distinguish unverified items.\n${packet}` : body, origin);
      return { ...link,...contextLink, started: job.at, status: nativeAwaitingReply(job) ? "waiting" : "attention", detail: job.detail || "실제 앱 전송 상태 확인", nextCheck: Date.now() + 12000 };
    }
    if (job.role !== step.role) throw Error("프로젝트 요청과 실제 앱의 수신자가 다릅니다.");
    if (job.state !== "reply") job = await transport.reply(dir, id);
    if (job.state === "reply" && job.reply) {
      const result = completedPacket(job.reply, step.id, step.role);
      if (quotaNotice(job.reply)) return { ...link, nativeReply: job.reply, quota: true, status: "attention", detail: "실제 앱 답변에서 사용량 제한을 확인했습니다. 한도 복구 후 재시도할 수 있습니다." };
      if (result) {
        if (transport === actual) void syncAndroidNotes(dir).catch(() => {});
        return { ...link, status: "done", quota: false, result, finished: job.replyAt, detail: "실제 앱의 요청 ID와 완료 회신 확인" };
      }
      return { ...link, nativeReply: job.reply, status: "attention", detail: "실제 앱 회신을 받았지만 완료 형식이 없습니다. 확인 요청에 답하거나 원문을 검토하세요." };
    }
    if (!nativeAwaitingReply(job)) return { ...link, status: "attention", detail: job.detail || "앱 초안·전송 결과 확인 필요 · 자동 재전송하지 않습니다." };
    return { ...link, status: "waiting", detail: job.state==="uncertain" ? "전송 원문 확인 보류 · 자동 재전송 없이 실제 답변 대기" : "실제 앱 전송 확인 · 같은 요청 ID의 완료 답변 대기", nextCheck: Date.now() + 12000 };
  });
}
