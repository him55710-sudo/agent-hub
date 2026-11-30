import {activeSteps,completedPacket,type ProjectRun,type Step} from "./project-plan";
import {contestDeadline} from "./contest-desk";
import {roundSteps,transportHeldContestRound} from "./kirio";

export function waitingPokeReceiptSteps(run:ProjectRun,now:number) {
  if (run.paused || run.suspension || contestDeadline(run.contest) <= now) return [];
  const round = run.council?.state === "active" ? run.council.rounds.at(-1) : transportHeldContestRound(run,now);
  const steps = run.council ? (round && !round.closed ? roundSteps(run,round) : []) : activeSteps(run);
  return steps.filter(step=>step.role==="Poke" && step.started && step.status==="waiting" && !step.quota);
}

export function projectMessengerReply(step:Step,replies:{id:string;at:string;body:string}[]) {
  if(!step.started || (step.role!=="Poke"&&step.role!=="Instinct"))return;
  const started=Date.parse(step.started);if(!Number.isFinite(started))return;
  for(const reply of replies) {
    const received=Date.parse(reply.at);if(!Number.isFinite(received)||received<started)continue;
    const result=completedPacket(reply.body,step.id,step.role);
    if(result&&step.role==="Poke"&&(step.pokeReplyChannel==="notion"||step.pokeReplyChannel==="telegram")&&
       !new RegExp(`\\brequest_id\\s*:\\s*${step.pokeRequestId||step.id}\\b`).test(result))continue;
    if(result)return {result,finished:reply.at,messengerReply:{...reply,channel:step.role==="Poke"?"Telegram" as const:"WhatsApp" as const}};
  }
}
