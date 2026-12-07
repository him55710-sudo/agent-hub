import { androidDeviceConfig, androidForegroundChanged, androidJobs, androidLock, androidWireText, readableAndroidText, readAndroidReply, releaseOversizedDraft, sendAndroidMessage, submitAndroidMessage,verifyJobDevice,contextAcknowledged, type AndroidJob } from "./android-bridge";
import { supportsAndroidUnicode } from "./android-runtime";
import { createHash, randomUUID } from "node:crypto";
import { completedPacket, makeHandoff, type ProjectRun, type Step } from "./project-plan";
import { quotaNotice } from "./discussion";
import { contextMayUseAndroid } from "./execution-context";
import { syncAndroidNotes } from "./android-notion";
import { recoverRecordedCueReply } from "./bluestacks";
import { managedAndroidReady } from "./android-runtime";
import { acceptsEvidenceReply, roundSteps, transportHeldRound } from "./kirio";

export const nativeProjectRole = (role: string) => role === "Cue" || role === "Pickle" || role === "Vooy";
type Transport = {
  configured: (dir: string, role: Step["role"]) => boolean;
  find: (dir: string, id: string) => AndroidJob | undefined;
  send: typeof sendAndroidMessage;
  submit?: typeof submitAndroidMessage;
  reply: typeof readAndroidReply;
  lock: <T>(action: () => Promise<T>, target: {dir:string;role:Step["role"]}) => Promise<T>;
};
const actual: Transport = {
  configured: (dir, role) => { const app = androidDeviceConfig(dir,role).apps[role]; return !!(app?.input && app.send && app.response); },
  find: (dir, id) => androidJobs(dir).find(job => job.id === id),
  send: sendAndroidMessage, submit: submitAndroidMessage,
  reply: (dir, id, interactivePoll) => readAndroidReply(dir, id, interactivePoll, true), lock: androidLock,
};
export function usesNativeProjectStep(run: ProjectRun, step: Step) {
  return run.mode === "connected" && nativeProjectRole(step.role) && !step.threadId && step.transport !== "cue-webhook" && step.transport !== 'native-desktop' && !step.cueWebhookJobId;
}
function nativeContextId(id: string, digest: string, part: number, version: string) {
  const hash=createHash("sha256").update(`native-context-${version}:${id}:${digest}:${part}`).digest("hex").slice(0,32);
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-${hash.slice(12,16)}-${hash.slice(16,20)}-${hash.slice(20)}`;
}
function nativeContextVersion(maxChars: number, readable: boolean, unicode: boolean, legacy: boolean) {
  if (legacy) return readable ? "v3" : "v2";
  return `v4-${maxChars}-${readable ? "readable" : unicode ? "json-unicode" : "json-ascii"}`;
}
export function nativeContextParts(id: string, body: string, maxChars = 3000, readable = false, unicode = true, legacy = false) {
  const wire = readable ? readableAndroidText : (id:string,body:string)=>androidWireText(id,body,unicode);
  if(wire(id,body).length<=maxChars)return [];
  const parts: {id:string;body:string}[]=[];
  const digest=createHash("sha256").update(body).digest("hex");
  const version=nativeContextVersion(maxChars,readable,unicode,legacy);
  let offset=0;
  while(offset<body.length) {
    const partId=nativeContextId(id,digest,parts.length,version);
    const prefix=readable ? `참고 자료 ${parts.length+1} · 업무 번호 ${id}\n앱의 글자 제한 때문에 자료를 나눠 보냅니다. 마지막 업무 요청이 올 때까지 이 자료만 보관해 주세요.\n이번에는 AH-CONTEXT-OK 다음에 아래 연결 확인 번호만 답해 주세요.\n\n` : `Context part ${parts.length+1} for project request ${id}. Store as reference until the final request arrives. Do not perform tasks or contact anyone yet. Reply only AH-CONTEXT-OK followed by this message's own request_id. Reference text follows:\n`;
    const fits = (size: number) => wire(partId,prefix+body.slice(offset,offset+size)).length<=maxChars;
    let length=0;
    if (legacy) {
      length=Math.min(maxChars<=3000 ? 2200 : maxChars-900,body.length-offset);
      while(length>0 && !fits(length))length-=50;
    } else {
      let low=1, high=Math.min(maxChars,body.length-offset);
      while(low<=high) {
        const candidate=Math.floor((low+high)/2);
        if(fits(candidate)){length=candidate;low=candidate+1;}
        else high=candidate-1;
      }
    }
    if(offset+length<body.length) {
      const newline=body.lastIndexOf("\n",offset+length-1);
      const nearEnd=legacy ? 400 : Math.max(0,length-Math.min(240,Math.floor(length/8)));
      if(newline>=offset+nearEnd)length=newline+1-offset;
      else {
        const boundary=[...body.slice(offset,offset+length).matchAll(/\s/g)].at(-1)?.index;
        if(boundary===undefined)throw Error("실제 앱의 자료 경계에서 긴 단어·주소를 나눌 수 없습니다. 해당 자료를 줄여 주세요.");
        length=boundary+1;
      }
    }
    if(length>0 && /[\uD800-\uDBFF]/.test(body[offset+length-1]) && /[\uDC00-\uDFFF]/.test(body[offset+length]||""))length--;
    if(length<=0 || parts.length>=32 || !fits(length))throw Error("실제 앱에 전달할 프로젝트 자료의 길이를 확인하세요.");
    parts.push({id:partId,body:prefix+body.slice(offset,offset+length)});offset+=length;
  }
  return parts;
}
export function nativeCanContinue(job: AndroidJob) {
  return job.state==="prepared" || job.state==="submitted" || (job.state==="uncertain" && job.detail==="입력칸은 비었지만 실제 대화의 전송 원문을 확인하지 못했습니다. 자동 재전송하지 않습니다.");
}
export function referenceDeliveredToApp(job:AndroidJob,run:ProjectRun,step:Step){
  if(job.origin?.runId!==run.id||job.origin.stepId!==step.id||job.role!==step.role||quotaNotice(job.reply||"")||job.reply?.includes("AUTOSS-ASK"))return false;
  // submitted is persisted only after the bound chat shows the full outgoing
  // original and its composer has cleared. It is delivery to the app, not an AI
  // acknowledgement or completed work. Genuine unsolicited reference replies
  // remain references; the final request still needs its own correlated reply.
  return job.state==="reply"&&!!job.reply || job.state==="submitted"&&job.wireFormat==="readable"&&!!job.device&&job.detail==="실제 앱의 입력·전송 확인 · 서비스 답변 대기";
}
export function recoverableAndroidForeground(run:ProjectRun,step:Step,jobs:AndroidJob[]) {
  if (step.status !== "attention" || step.quota || step.transport !== "android" ||
    !step.detail?.endsWith(androidForegroundChanged)) return false;
  const linked = jobs.filter(job => job.id === (step.androidJobId || step.id) || step.androidContextIds?.includes(job.id));
  // Existing portions retain their IDs. A possibly sent portion must first be
  // resolved by observing the original conversation.
  return linked.every(job => job.origin?.runId === run.id && job.origin.stepId === step.id && job.role === step.role &&
    (nativeCanContinue(job) || referenceDeliveredToApp(job,run,step)));
}
export function completedAndroidContestReply(run: ProjectRun, step: Step, job: AndroidJob): Partial<Step> | undefined {
  if (job.id !== (step.androidJobId || step.id) || job.role !== step.role ||
      job.origin?.runId !== run.id || job.origin.stepId !== step.id ||
      job.state !== "reply" || !job.reply || quotaNotice(job.reply)) return;
  const result = completedPacket(job.reply, step.id, step.role);
  if (result && acceptsEvidenceReply(run, step, result) &&
      (!step.androidEvidenceFollowUpOf || hasFollowUpNonce(result, job.id))) return { androidJobId: job.id, transport: "android", started: job.at,
    status: "done", quota: false, result, finished: job.replyAt,
    detail: "실제 앱의 요청 ID와 완료 회신 확인" };
}
function hasFollowUpNonce(result: string, id: string) {
  const nonces = result.split(/\r?\n/).map(line => line.trim()).filter(line => /^request_id\s*:/i.test(line));
  return nonces.length === 1 && nonces[0] === "request_id: " + id;
}

function activeEvidenceRound(run: ProjectRun, step: Step, now = Date.now()) {
  const council = run.council, round = council?.rounds.at(-1);
  return !run.paused && !run.suspension && council?.state === "active" && round?.id === step.roundId &&
    round?.agenda === "evidence" && !round.closed && now < round.deadline;
}

function evidenceFollowUp(run: ProjectRun, step: Step, job: AndroidJob): Partial<Step> {
  if (!step.androidEvidenceFollowUpOf && !step.feedback && activeEvidenceRound(run, step) && job.device &&
      job.origin?.runId === run.id && job.origin.stepId === step.id) {
    return { androidEvidenceFollowUpOf: job.id, androidJobId:randomUUID(),
      previousAndroidJobs:[...new Set([...(step.previousAndroidJobs || []), ...(step.androidContextIds || []), job.id])],
      androidContextIds:undefined, status:"pending", result:undefined, started:undefined, finished:undefined,
      nativeReply:undefined, nextCheck:0, quota:false,
      detail:"실제 앱 회신에 안건의 검증 항목이 없어 같은 대화에서 한 번 더 확인합니다." };
  }
  return { nativeReply:job.reply, status:"attention", detail:"실제 회신에서 이번 안건의 검증 근거를 확인해야 합니다." };
}
export function canReadHeldAndroidReceipt(run: ProjectRun, step: Step, job: AndroidJob, now: number) {
  const round = transportHeldRound(run, now);
  return !!round && step.roundId === round.id && usesNativeProjectStep(run, step) &&
    step.status === "waiting" && !!step.started && !step.quota && job.state === "submitted" &&
    job.id === (step.androidJobId || step.id) && job.role === step.role &&
    job.origin?.runId === run.id && job.origin.stepId === step.id;
}
export function heldAndroidReceipts(runs: ProjectRun[], jobs: AndroidJob[], checked: ReadonlyMap<string, number>, now: number) {
  const byId = new Map(jobs.map(job => [job.id, job]));
  const lastChecked = (job: AndroidJob) => checked.get(job.id) ?? 0;
  return runs.flatMap(run => {
    const round = transportHeldRound(run, now);
    if (!round) return [];
    return roundSteps(run, round).flatMap(step => {
      const job = byId.get(step.androidJobId || step.id);
      return job && canReadHeldAndroidReceipt(run, step, job, now) && now - lastChecked(job) >= 5 * 60_000
        ? [{ run, step, job }] : [];
    });
  }).sort((left, right) => lastChecked(left.job) - lastChecked(right.job));
}

export async function androidProjectStep(dir: string, run: ProjectRun, index: number, transport: Transport = actual): Promise<Partial<Step>> {
  const step = run.stages[index], id = step.androidJobId || step.id;
  const link = { androidJobId: id, transport: "android" as const };
  if (!transport.configured(dir, step.role)) return { ...link, status: "attention", detail: "실제 앱의 입력·전송·답변 연결을 먼저 확인하세요. 메일로 자동 우회하지 않습니다." };
  return transport.lock(async () => {
    if (transport === actual && !contextMayUseAndroid(dir,run.id,step.id)) return { ...link, status:"waiting", detail:"다른 대화 종료 후 저장한 위치에서 복귀합니다.", nextCheck:Date.now()+3000 };
    let job = transport.find(dir, id);
    if (job && transport === actual && run.council) job = recoverRecordedCueReply(dir, job);
    if (job?.state !== "reply" && transport === actual) {
      const config = androidDeviceConfig(dir, step.role);
      if (!managedAndroidReady(config.serial, config.runtime ?? "app-player"))
        return { ...link, status: step.started ? "waiting" : "pending", detail: "VM의 Android 부팅과 로컬 ADB 연결을 기다리는 중", nextCheck: Date.now() + 5000 };
    }
    if(job?.state==="prepared" && transport.submit)job=await transport.submit(dir,id);
    if (job && transport===actual && await releaseOversizedDraft(dir,job))
      return {previousAndroidJobs:[...(step.previousAndroidJobs||[]),id],androidJobId:randomUUID(),status:"pending",nextCheck:0,detail:"전송 전 입력 제한 확인 · 같은 업무의 원문을 분할 전달합니다."};
    if (!job) {
      const routing = "Agent Hub transport: Cue, Pickle, Vooy, Dot, Instinct and Poke are separate real services. Agent Hub delivers this chat to the named service and forwards the actual replies. Do not look them up in your provider's agent list or ask for canonical agent IDs. For Cue's planning phase, only WRITE the assignments in this chat; Agent Hub sends them to the peers. For synthesis, use only the peer replies supplied below. Do not contact the peers yourself.";
      const packet = `최종 회신은 첫 줄 AH-DONE ${step.id} ${step.role}, 다음 줄부터 실제 결과, 마지막 줄 AH-END 형식으로 작성하세요. request_id ${id}도 실제 결과 안에 포함하세요. 단순 수신 확인은 완료가 아닙니다.`;
      const config=androidDeviceConfig(dir,step.role);
      const unicode=transport!==actual || supportsAndroidUnicode(config.runtime);
      const readable=step.messageVersion===2 && unicode;
      let handoff = makeHandoff(run, index);
      if (step.androidEvidenceFollowUpOf) {
        const prior = transport.find(dir, step.androidEvidenceFollowUpOf);
        if (!activeEvidenceRound(run, step) || prior?.state !== "reply" || prior.role !== step.role ||
            prior.origin?.runId !== run.id || prior.origin.stepId !== step.id || !prior.device)
          return { ...link, status:"attention", detail:"보충 검토를 보내기 전에 원래 회차와 앱 회신을 확인하세요." };
        if (transport === actual) verifyJobDevice(prior,config);
        handoff = `같은 업무 ${step.id}의 근거 검토 · ${run.title.slice(0,160)}\n앞서 이 대화에 전달한 공동 근거를 다시 확인하세요. 이번 안건에서 확인한 내용은 VERIFIED: 뒤에, 남아 있는 구체적인 위험이나 장애는 RISK: 또는 BLOCK: 뒤에 답해 주세요. 이 대화에서 회신하고 실제 접수나 외부 연락은 진행하지 마세요.`;
      }
      const body=[readable ? "AUTOSS Hub가 "+step.role+"에게 전달하는 요청입니다." : run.council ? "Kirio forwards this private request directly to you." : routing, handoff, step.feedback ? "같은 업무의 추가 설명\n" + step.feedback : "", packet].filter(Boolean).join("\n\n");
      const origin: AndroidJob["origin"]={ runId: run.id, stepId:step.id, title: run.title, from: run.council ? "team" : step.phase === "contribution" ? "Cue" : step.phase === "synthesis" ? "team" : "owner" };
      const limit=config.apps[step.role]?.maxInputChars ?? (step.role==="Cue"?3000:8000);
      let parts: ReturnType<typeof nativeContextParts> = [];
      const bodyLength=(readable ? readableAndroidText(id,body) : androidWireText(id,body,unicode)).length;
      if (step.androidEvidenceFollowUpOf && bodyLength > limit)
        return { ...link, status:"attention", detail:"앱 입력 한도를 넘는 보충 요청을 확인하세요." };
      if(step.androidContextIds?.length || bodyLength>limit) {
        const digest=createHash("sha256").update(body).digest("hex");
        const legacyFirst=nativeContextId(id,digest,0,nativeContextVersion(limit,readable,unicode,true));
        const packedFirst=nativeContextId(id,digest,0,nativeContextVersion(limit,readable,unicode,false));
        const recordedFirst=step.androidContextIds?.[0];
        if(recordedFirst && (bodyLength<=limit || recordedFirst!==legacyFirst && recordedFirst!==packedFirst))
          throw Error("현재 자료가 이전 앱 요청의 원문과 다릅니다. 기존 원문을 확인하세요.");
        // Recover the original layout even if the first send was recorded before the project step was saved.
        const legacy=recordedFirst===legacyFirst || (!recordedFirst && transport.find(dir,legacyFirst)?.id===legacyFirst);
        parts=nativeContextParts(id,body,limit,readable,unicode,legacy);
      }
      const contextLink=parts.length?{androidContextIds:parts.map(part=>part.id)}:{};
      for(const [partIndex,part] of parts.entries()) {
        let context=transport.find(dir,part.id);
        if(!context) {
          context=await transport.send(dir,part.id,step.role,part.body,origin,readable);
          return {...link,...contextLink,started:context.at,status:nativeCanContinue(context)?"waiting":"attention",detail:`원문 자료 ${partIndex+1}/${parts.length} 전달 · ${context.detail||context.state}`,nextCheck:Date.now()+12000};
        }
        if(context.role!==step.role || context.body!==part.body)throw Error("원문 자료 요청의 수신자나 내용이 다릅니다.");
        if(transport===actual)verifyJobDevice(context,androidDeviceConfig(dir,step.role));
        if(context.state==="prepared" && transport.submit) {
          context=await transport.submit(dir,part.id);
          return {...link,...contextLink,status:nativeCanContinue(context)?"waiting":"attention",detail:`원문 자료 ${partIndex+1}/${parts.length} · ${context.detail||context.state}`,nextCheck:Date.now()+12000};
        }
        if(partIndex<parts.length-1&&referenceDeliveredToApp(context,run,step))continue;
        if(context.state!=="reply")context=await transport.reply(dir,part.id,!!run.contest);
        if(quotaNotice(context.reply||""))return {...link,...contextLink,nativeReply:context.reply,quota:true,status:"attention",detail:"실제 앱의 참고자료 회신에서 사용량 제한을 확인했습니다."};
        const earlyResult=partIndex===parts.length-1 && context.origin?.runId===run.id && context.origin.stepId===step.id && context.reply && completedPacket(context.reply,step.id,step.role);
        if(context.state==="reply" && earlyResult){
          if(acceptsEvidenceReply(run,step,earlyResult))return {...link,...contextLink,androidJobId:context.id,status:"done",quota:false,result:earlyResult,finished:context.replyAt,detail:"마지막 자료에 대한 실제 완료 회신 확인 · 업무를 다시 전송하지 않았습니다."};
          continue;
        }
        if(context.state==="reply" && contextAcknowledged(context.reply||"",part.id))continue;
        // An app can hide a reference acknowledgement as its conversation scrolls.
        // Once full delivery is verified, send the separate start request once if
        // no completed result was found. The reference alone never completes work.
        if(context.state==="submitted" && !context.reply && referenceDeliveredToApp(context,run,step) &&
           Date.now()-Date.parse(context.at)>=5*60_000)continue;
        return {...link,...contextLink,status:nativeCanContinue(context)?"waiting":"attention",detail:`원문 자료 ${partIndex+1}/${parts.length} 수신 확인 대기 · ${context.detail||context.state}`,nextCheck:Date.now()+12000};
      }
      const assembled = readable ? `업무 시작 · ${step.role}\n위 참고 자료 ${parts.length}개를 이 대화에 전달했습니다. 업무 번호 ${id}의 자료를 순서대로 이어서 원래 요청을 수행해 주세요.\n${packet}` : `All ${parts.length} context parts for ${id} were delivered in this same chat. Assemble their reference text in order and now perform that original project request. Use only the supplied actual peer replies and distinguish unverified items.\n${packet}`;
      job = await transport.send(dir, id, step.role, parts.length ? assembled : body, origin,readable);
      return { ...link,...contextLink, started: job.at, status: nativeCanContinue(job) ? "waiting" : "attention", detail: job.detail || "실제 앱 전송 상태 확인", nextCheck: Date.now() + 3000 };
    }
    if (job.role !== step.role) throw Error("프로젝트 요청과 실제 앱의 수신자가 다릅니다.");
    if (job.state !== "reply") job = await transport.reply(dir, id, !!run.contest);
    if (job.state === "reply" && job.reply) {
      let result = completedPacket(job.reply, step.id, step.role);
      if (!result && !run.council && step.phase === "plan" && step.role === "Cue" && job.origin?.runId === run.id && job.reply.endsWith("request_id: " + id)) {
        const assignments = job.reply.split("\n").slice(0,-1);
        const peers = run.stages.filter(s=>s.turnId===step.turnId && s.phase==="contribution").map(s=>s.role);
        const addressed = assignments.map(line=>line.match(/^\[TO:(\w+)\]\s+\S.{8,}$/)?.[1]);
        if (peers.length && addressed.length===peers.length && peers.every(role=>addressed.includes(role))) result=job.reply;
      }
      if (quotaNotice(job.reply)) return { ...link, nativeReply: job.reply, quota: true, status: "attention", detail: "실제 앱 답변에서 사용량 제한을 확인했습니다. 한도 복구 후 재시도할 수 있습니다." };
      if (result) {
        if (transport === actual) void syncAndroidNotes(dir).catch(() => {});
        if (!acceptsEvidenceReply(run,step,result) || (step.androidEvidenceFollowUpOf && !hasFollowUpNonce(result,job.id)))
          return { ...link, ...evidenceFollowUp(run,step,job) };
        return { ...link, status: "done", quota: false, result, finished: job.replyAt, detail: "실제 앱의 요청 ID와 완료 회신 확인" };
      }
      return { ...link, nativeReply: job.reply, status: "attention", detail: "실제 앱 회신을 받았지만 완료 형식이 없습니다. 확인 요청에 답하거나 원문을 검토하세요." };
    }
    if (!nativeCanContinue(job)) return { ...link, status: "attention", detail: job.detail || "앱 초안·전송 결과 확인 필요 · 자동 재전송하지 않습니다." };
    const now=Date.now(), age=now-Date.parse(job.at);
    const delay=age<120000 ? 3000 : run.contest && job.state==="submitted" && age>=10*60_000 ? 30_000 : 10_000;
    return { ...link, status: "waiting", detail: job.state==="uncertain" ? "전송 원문 확인 보류 · 자동 재전송 없이 실제 답변 대기" : "실제 앱 전송 확인 · 같은 요청 ID의 완료 답변 대기", nextCheck: now + delay };
  }, {dir,role:step.role});
}
