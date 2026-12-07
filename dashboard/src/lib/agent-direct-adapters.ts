import { withPokeBus } from "./poke-bus-adapter";
import { createHash } from "node:crypto";
import { androidDeviceConfig, androidJobs, androidLock, androidWireText, readableAndroidText, readAndroidReply, sendAndroidMessage, submitAndroidMessage, verifyJobDevice } from "./android-bridge";
import { browserJobs, queueBrowserJob, startBrowserBridge } from "./browser-bridge";
import { startEgoBridge } from "./ego-bridge";
import { agentTransports, androidTransportStatus } from "./agent-transports";
import { supportsAndroidUnicode } from "./android-runtime";
import { messengerEntries, enablePokeWebReceipts, pokeTelegramWeb } from "./messenger-replies";
import { sendPokeMessage } from "./poke";
import { busMaySend, busWireMessage, replyPacket, type BusMessage, type BusReceipt, type BusSession } from "./agent-message-bus";
import { AgentRegistry, type AgentAdapter, type AdapterObservation } from "./agent-registry";
import type { ActiveRole } from "./operating-guide";
import {cueDesktopEnabled,cueDesktopHealth,cueDesktopStep} from './cue-desktop';

function origin(message: BusMessage, session: BusSession) {
  return {runId:"bus:"+session.id,stepId:message.id,title:session.title};
}
function validate(message: BusMessage, session: BusSession, role: string) {
  if (message.to !== role || message.sessionId !== session.id || message.projectId !== session.projectId)
    throw Error("어댑터의 실제 수신자와 프로젝트가 다릅니다.");
}
function actualAdapter(dir: string, role: ActiveRole, routes=()=>agentTransports(dir)): AgentAdapter {
  if(role==='Cue'&&cueDesktopEnabled(dir))return {
    id:role,transport:'native-desktop',
    async healthCheck(){return cueDesktopHealth(dir)!;},
    getCapabilities:()=>({messages:true,files:false,usage:false}),
    async getUsage(){return {limited:false,remaining:null};},
    validateMessage(message,session){validate(message,session,role);return busWireMessage(message,session).length>12000?'Cue 원문을 12000자 안으로 줄여 주세요.':undefined;},
    submit:(message,session)=>cueDesktopStep(dir,message,session,true),
    observe:(message,session)=>cueDesktopStep(dir,message,session),
  };
  const transport = role === "Poke" ? "api-telegram" : ["Dot","Instinct"].includes(role) ? "browser" : "android";
  const receipt = (message: BusMessage, raw: string, id: string, target: string, at: string): BusReceipt | undefined =>
    replyPacket(raw,message.id,role) ? {agent:role,requestId:message.id,providerMessageId:id,target,transport,at,raw} : undefined;
  async function observe(message: BusMessage, session: BusSession): Promise<AdapterObservation> {
    validate(message,session,role);
    if (transport === "browser") {
      const job = browserJobs(dir).find(j=>j.id===message.id);
      if (!job) return {delivery:"uncertain",issue:"기존 브라우저 요청의 전송 증거를 확인해야 합니다."};
      if (job.role !== role || job.body !== busWireMessage(message,session) || job.origin.runId !== "bus:"+session.id || job.origin.stepId !== message.id)
        throw Error("브라우저 요청의 실제 수신자·원문·세션이 다릅니다.");
      if (job.reply) {
        if (job.reply.role!==role || job.reply.direction!=="received" || job.reply.url!==job.target)
          throw Error("실제 브라우저 회신의 발신자와 대화 주소가 다릅니다.");
        const proof = receipt(message,job.reply.body,job.reply.messageId,job.reply.url,job.reply.at);
        return proof ? {receipt:proof} : {delivery:"attention",issue:"실제 답변은 도착했으나 요청 번호·완료 봉투 확인이 필요합니다."};
      }
      if (job.state === "attention") return {delivery:"attention",issue:job.detail};
      return {delivery:job.outgoing ? "delivered" : job.state === "uncertain" ? "uncertain" : "accepted",
        issue:job.state === "uncertain" ? job.detail||"실제 브라우저 전송 여부 확인 중 · 재발송하지 않음" : undefined};
    }
    if (transport === "android") {
      let job = androidJobs(dir).find(j=>j.id===message.id);
      if (!job) return {delivery:"uncertain",issue:message.delivery==="uncertain"&&message.issue
        ? message.issue : "기존 Android 전송 근거 확인이 필요합니다."};
      if (job.role !== role || job.body !== busWireMessage(message,session) || job.origin?.runId !== "bus:"+session.id || job.origin.stepId !== message.id)
        throw Error("Android 요청의 실제 수신자·원문·세션이 다릅니다.");
      verifyJobDevice(job,androidDeviceConfig(dir,role));
      if (job.state !== "reply") job = await androidLock(async()=>{
        if (job!.state === "prepared") await submitAndroidMessage(dir,message.id);
        return readAndroidReply(dir,message.id,false,true);
      },{dir,role});
      if (job.reply && job.replyAt) {
        const target = job.device!.runtime+":"+job.device!.serial+":"+job.device!.package;
        const proof = receipt(message,job.reply,"android:"+createHash("sha256").update(target+"\n"+job.reply).digest("hex"),target,job.replyAt);
        return proof ? {receipt:proof} : {delivery:"attention",issue:"실제 앱 답변의 요청 번호·완료 봉투 확인이 필요합니다."};
      }
      return {delivery:job.state === "submitted" ? "delivered" : job.state === "uncertain" ? "uncertain" : "accepted",issue:job.detail};
    }
    for (const row of messengerEntries(dir,"Poke")) {
      if (Date.parse(row.at) < Date.parse(message.attemptAt || message.at) - 5000) continue;
      const proof = receipt(message,row.body,row.id,pokeTelegramWeb,row.at);
      if (proof) return {receipt:proof};
    }
    return {};
  }
  return {
    id:role,transport,
    async healthCheck() {
      const route = role === "Cue" ? androidTransportStatus(dir, role) : routes()[role];
      return { state: route.state, detail: route.reason };
    },
    getCapabilities:()=>({messages:true,files:false,usage:false}),
    async getUsage() {return {limited:routes()[role].state==="limited",remaining:null};},
    validateMessage(message,session) {
      validate(message,session,role);
      if(transport!=="android")return;
      const config=androidDeviceConfig(dir,role), limit=config.apps[role]?.maxInputChars ?? (role==="Cue"?3000:undefined);
      const wire=busWireMessage(message,session);
      const actual=supportsAndroidUnicode(config.runtime)?readableAndroidText(message.id,wire):androidWireText(message.id,wire,false);
      return limit&&actual.length>limit ? `이 앱의 ${limit}자 제한을 넘습니다. 원문을 줄이거나 다른 에이전트에게 맡겨 주세요. 자동으로 자르지 않습니다.` : undefined;
    },
    observe,
    async submit(message,session,progress) {
      validate(message,session,role);
      const body=busWireMessage(message,session), bound=origin(message,session);
      if (!busMaySend(dir,bound.runId,message.id,{role,body})) throw Error("이 대화의 발송 권한이 보류되었습니다.");
      if (transport === "browser") {
        queueBrowserJob(dir,{id:message.id,role:role as "Dot"|"Instinct",body,origin:bound});
        startBrowserBridge(dir); startEgoBridge(dir);
        return {delivery:"accepted"};
      }
      if (transport === "android") {
        progress?.({delivery:"dispatching",issue:"Android 기기 사용 대기"});
        const job=await androidLock(async()=>{
          progress?.({delivery:"dispatching",issue:"실제 앱 대화·입력칸 확인 중"});
          const prepared=await sendAndroidMessage(dir,message.id,role,body,{...bound,from:"team"},true);
          return prepared.state === "prepared" ? submitAndroidMessage(dir,message.id) : prepared;
        },{dir,role});
        // Publish the send result before a potentially long, separately locked
        // reply scan. A missing outgoing acknowledgement must be visible now.
        if(job.state==="reply")return observe(message,session);
        return {delivery:job.state==="submitted"?"delivered":job.state==="uncertain"?"uncertain":"accepted",issue:job.detail};
      }
      enablePokeWebReceipts(dir); startBrowserBridge(dir); startEgoBridge(dir);
      const result=await sendPokeMessage(body,()=>busMaySend(dir,bound.runId,message.id));
      if (result.ok) return {delivery:"accepted"};
      return {delivery:result.status===0 || result.status>=500 || result.status<400 ? "uncertain" : "attention",issue:result.message};
    },
  };
}
export function directAgentRegistry(dir: string) {
  const registry = new AgentRegistry();
  let last=0,snapshot:ReturnType<typeof agentTransports>|undefined;
  // One observation per status batch; send permissions and receipts remain fresh.
  const routes=()=>{const now=Date.now();if(!snapshot||now-last>=500){snapshot=agentTransports(dir);last=now;}return snapshot;};
  for (const role of ["Cue","Vooy","Pickle","Instinct","Dot","Poke"] as ActiveRole[]) registry.register(role==='Poke'?withPokeBus(dir,actualAdapter(dir,role,routes)):actualAdapter(dir,role,routes));
  return registry;
}
