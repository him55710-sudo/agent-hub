import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentAdapter, AdapterObservation, AgentHealth } from "./agent-registry";
import { busMaySend, busWireMessage, type BusMessage, type BusReceipt, type BusSession } from "./agent-message-bus";
import { pokeBridgeHeaders, pokeBridgePath } from "./poke-bus-http";
import type { CloudJob } from "./cloud-poke-protocol";

export function pokeBusConfig(dir:string) {
  try {
    const config=JSON.parse(readFileSync(join(dir,"remote-gateway.json"),"utf8"));
    const setting=JSON.parse(readFileSync(join(dir,"poke-bus-connection.json"),"utf8"));
    const url=new URL(config.origin);
    if(setting.enabled!==true||setting.origin!==url.origin||url.protocol!=="https:"||url.username||url.password||!(/^[a-f0-9]{64}$/.test(config.key)))return;
    return {key:config.key as string,origin:url.origin};
  }catch{return;}
}
export async function callPokeBus(dir:string,body:object) {
  const config=pokeBusConfig(dir);if(!config)throw Error("Poke 프로젝트 MCP 연결이 필요합니다.");
  const bytes=Buffer.from(JSON.stringify(body));
  const result=await fetch(config.origin+pokeBridgePath,{method:"POST",headers:pokeBridgeHeaders(config.key,bytes),body:bytes,
    redirect:"error",cache:"no-store",signal:AbortSignal.timeout((body as {action?:string}).action==='status'?8000:55000)});
  if(!result.ok)throw Error("Poke 프로젝트 MCP 연결을 확인하세요. 요청은 자동으로 다시 발송하지 않습니다.");
  return result.json();
}
export function pokeBusObservation(message:BusMessage,session:BusSession,job:CloudJob|undefined):AdapterObservation {
  if(!job)return {delivery:"uncertain",issue:"MCP 요청의 접수 기록을 확인하고 있습니다. 재발송하지 않습니다."};
  if(job.id!==message.id||job.bus?.sessionId!==session.id||job.bus.projectId!==session.projectId||job.project!==message.projectId)
    throw Error("MCP 회신의 프로젝트·대화가 다릅니다.");
  const event=job.events.find(e=>e.kind==='approval'||e.kind==='final')||job.events.at(-1);
  if(event){
    const structured:NonNullable<BusReceipt['structured']>={kind:event.kind,text:event.text,eventId:event.id,providerUser:event.providerUser};
    return {receipt:{agent:"Poke",requestId:message.id,providerMessageId:event.id,target:"poke-mcp:"+event.providerUser,
      transport:"api-mcp",at:event.at,raw:JSON.stringify(structured),structured}};
  }
  return {delivery:job.state==='failed'?'attention':job.state==='uncertain'||job.state==='sending'?'uncertain':'accepted',issue:job.issue};
}
export function withPokeBus(dir:string,legacy:AgentAdapter,call=callPokeBus):AgentAdapter {
  type HealthEntry={config:string;at:number;value?:AgentHealth;pending?:Promise<AgentHealth>};
  const shared=globalThis as typeof globalThis & {autossPokeHealth?:Map<string,HealthEntry>};
  const cache=shared.autossPokeHealth??=new Map<string,HealthEntry>();
  function healthEntry(){
    const config=pokeBusConfig(dir);if(!config)return;
    const signature=config.origin+config.key;let entry=cache.get(dir);
    if(!entry||entry.config!==signature){entry={config:signature,at:0};cache.set(dir,entry);}
    if(!entry.pending&&Date.now()-entry.at>=30000){
      const target=entry;
      target.pending=call(dir,{action:'status'}).then(status=>status.ready&&status.connected?
        {state:'ready',detail:'프로젝트 MCP 회신 연결'} as AgentHealth:
        {state:'unavailable',detail:'Poke MCP 도구 연결 확인 필요'} as AgentHealth)
        .catch(()=>({state:'unavailable',detail:'Poke 서버 연결을 확인하지 못했습니다.'} as AgentHealth))
        .then(value=>{target.value=value;target.at=Date.now();target.pending=undefined;return value;});
    }
    return entry;
  }
  const uses=(message:BusMessage)=>message.connector==='api-mcp'||(!message.attemptAt&&!message.connector&&Boolean(pokeBusConfig(dir)));
  return {...legacy,get transport(){return pokeBusConfig(dir)?'api-mcp':legacy.transport;},
    healthSnapshot(){const entry=healthEntry();if(!entry)return legacy.healthSnapshot?.();
      return entry.value&&Date.now()-entry.at<60000?entry.value:{state:'unobserved',detail:'Poke 서버 연결 확인 중 · 저장된 대화는 바로 표시'};},
    async healthCheck(){const entry=healthEntry();if(!entry)return legacy.healthCheck();return entry.pending??entry.value!;},
    async submit(message,session,progress){
      if(!uses(message))return legacy.submit(message,session,progress);
      if(!busMaySend(dir,'bus:'+session.id,message.id))throw Error("중지된 요청은 발송하지 않습니다.");
      const result=await call(dir,{action:'submit',id:message.id,sessionId:session.id,projectId:session.projectId,prompt:busWireMessage(message,session)});
      return pokeBusObservation(message,session,result.job);
    },
    async observe(message,session){
      if(!uses(message))return legacy.observe(message,session);
      const result=await call(dir,{action:'observe',id:message.id,sessionId:session.id,projectId:session.projectId});
      return pokeBusObservation(message,session,result.job);
    },
  };
}
