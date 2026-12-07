import { advancePlanningMeetings, expireBusTasks, busReplyWarning, busSessionMaySend, claimBusMessage, markBusDelivery, readBus, receiveBusReceipt, recoverBusDispatches, type BusMessage } from "./agent-message-bus";
import { hasTaskLedger, initializeTaskLedger } from "./task-ledger";
import type { AgentRegistry, AdapterObservation } from "./agent-registry";
import { directAgentRegistry } from "./agent-direct-adapters";

export function createMessagePump(dir: string, registry: AgentRegistry) {
  const busy = new Set<string>(), next = new Map<string,number>();
  function apply(message: BusMessage, result: AdapterObservation) {
    if (result.receipt) receiveBusReceipt(dir,message.id,result.receipt);
    else {
      const current=readBus(dir).messages.find(m=>m.id===message.id);
      if (!current || current.delivery==="received") return;
      const delivery=result.delivery||current.delivery;
      const issue=result.issue || (result.delivery ? undefined : current.issue) || busReplyWarning({...current,delivery});
      if (current.delivery!==delivery || current.issue!==issue)
        markBusDelivery(dir,message.id,delivery,issue);
    }
  }
  async function tick() {
    expireBusTasks(dir);
    const state=readBus(dir), sessions=new Map(state.sessions.filter(s=>s.active).map(s=>[s.id,s]));
    advancePlanningMeetings(dir, state);
    const tasks: Promise<void>[]=[];
    for (const message of state.messages) {
      const session=sessions.get(message.sessionId);
      if (!session || message.stopped || message.delivery === "received" || message.delivery==="attention"&&!message.attemptAt ||
        busy.has(message.to) || (next.get(message.id)||0)>Date.now()) continue;
      busy.add(message.to);
      tasks.push((async()=>{
        try {
          const adapter=registry.get(message.to);
          if (message.delivery === "queued") {
            if(!busSessionMaySend(dir,session))return;
            if(message.to==='Cue'&&session.projectStep?.transport&&adapter.transport!==session.projectStep.transport){
              markBusDelivery(dir,message.id,'attention','원래 Cue Windows 연결이 없습니다. 다른 앱으로 자동 전송하지 않습니다.');return;
            }
            const invalid=adapter.validateMessage?.(message,session);
            if (invalid) {markBusDelivery(dir,message.id,"attention",invalid);return;}
            const health=await adapter.healthCheck();
            if (["unconfigured","paused","unavailable","limited"].includes(health.state)) {
              const issue="직접 대화 연결 대기 · "+(health.detail||health.state);
              if (message.issue!==issue) markBusDelivery(dir,message.id,"queued",issue);
              return;
            }
            const claimed=claimBusMessage(dir,message.id,message.connector||adapter.transport);
            if (claimed) apply(claimed,await adapter.submit(claimed,session,state=>apply(claimed,state)));
          } else apply(message,await adapter.observe(message,session));
        } catch (error) {
          const current=readBus(dir).messages.find(m=>m.id===message.id);
          if (current && current.delivery!=="received") {
            const issue=error instanceof Error ? error.message : "전송 근거 확인 필요";
            // After claiming, an exception is not evidence that nothing was sent.
            const status=current.attemptAt ? "uncertain" : "attention";
            if (current.delivery!==status || current.issue!==issue) markBusDelivery(dir,message.id,status,issue);
          }
        } finally {
          next.set(message.id,Date.now()+1000); busy.delete(message.to);
        }
      })());
    }
    await Promise.allSettled(tasks);
  }
  return {tick,busy};
}
type Runtime = { timer: NodeJS.Timeout; pump: ReturnType<typeof createMessagePump> };
const shared=globalThis as typeof globalThis & {autossMessageRuntimes?:Map<string,Runtime>};
export function startAgentMessageRuntime(dir: string) {
  if (process.env.AGENT_HUB_OFFLINE_PREVIEW === "1") return;
  const runtimes=shared.autossMessageRuntimes??=new Map<string,Runtime>();
  if (runtimes.has(dir)) return;
  if(!hasTaskLedger(dir))initializeTaskLedger(dir,readBus(dir));
  recoverBusDispatches(dir);
  const pump=createMessagePump(dir,directAgentRegistry(dir));
  const timer=setInterval(()=>{void pump.tick().catch(()=>{});},1000); timer.unref();
  runtimes.set(dir,{timer,pump});
  void pump.tick().catch(()=>{});
}
