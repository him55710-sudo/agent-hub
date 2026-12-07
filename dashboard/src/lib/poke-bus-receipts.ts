import { readBus, receiveBusReceipt } from "./agent-message-bus";
import { pokeBusObservation } from "./poke-bus-adapter";
import type { CloudJob } from "./cloud-poke-protocol";
export function syncPokeBusRecord(dir:string,value:unknown) {
  const job=value as CloudJob;
  if(!job?.bus||!Array.isArray(job.events)||!job.events.length)return false;
  const state=readBus(dir),message=state.messages.find(m=>m.id===job.id),session=state.sessions.find(s=>s.id===job.bus!.sessionId);
  if(!message||!session||message.to!=='Poke'||message.connector!=='api-mcp')return false;
  const observation=pokeBusObservation(message,session,job);
  if(!observation.receipt)return false;
  receiveBusReceipt(dir,message.id,observation.receipt);return true;
}
