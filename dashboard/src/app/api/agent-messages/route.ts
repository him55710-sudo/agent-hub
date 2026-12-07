import { taskArtifacts, taskLedgerEvents, hasTaskLedger, readTaskArtifact } from "@/lib/task-ledger";
import { editorialPrompt } from "@/lib/editorial-review";
import { NextResponse } from "next/server";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { stopBusTask, answerBusQuestion, busRouteMetrics, createBusSession, enqueueOwnerMessage, readBus, setBusActive, startBusCollaboration, startPlanningMeeting } from "@/lib/agent-message-bus";
import { directAgentRegistry } from "@/lib/agent-direct-adapters";
import { startProjectEngine, readRuns } from "@/lib/project-engine";
import { readFolders } from "@/lib/project-folders";
import { projectChoices } from "@/lib/project-plan";
import { readTeamFeed } from "@/lib/team-feed";
import {parkBrowserDraft,reviewBrowserDraft,restoreBrowserDraft,savedBrowserDrafts} from "@/lib/browser-draft-recovery";
import { planningAgents } from "@/lib/planning-meeting";

export const dynamic="force-dynamic";
export async function GET(request: Request) {
  const dir=getConfig().localDir;
  if (!dir) return jsonError("local","연결된 실행기에서 확인하세요.",404);
  try {
  const state=readBus(dir), query=new URL(request.url).searchParams;
  const id=query.get("session"), project=query.get("project");
  const sessions=state.sessions.filter(s=>(id?s.id===id:!s.broker)&&(!project||s.projectId===project));
  const ids=new Set(sessions.map(s=>s.id));
  const messages=state.messages.filter(m=>ids.has(m.sessionId));
  if (id && query.get('view') === 'receipt')
    return NextResponse.json({sessions:sessions.slice(-100),messages},{headers:{'Cache-Control':'no-store'}});
  startProjectEngine(dir);
  const registry=directAgentRegistry(dir);
  const metrics=busRouteMetrics({...state,messages},registry.ids()).map(row=>({...row,evidence:row.evidence.map(e=>({
    messageId:e.messageId,providerMessageId:e.receipt.providerMessageId,transport:e.receipt.transport,at:e.receipt.at,target:e.receipt.target,
  }))}));
  return NextResponse.json({sessions:sessions.slice(-100),...(id?{messages,artifacts:taskArtifacts(dir,id),events:hasTaskLedger(dir)&&sessions[0]?taskLedgerEvents(dir,sessions[0].projectId):[],drafts:savedBrowserDrafts(dir).filter(row=>row.sessionId===id)}:{}),agents:await registry.status(),metrics,
    counts:{messages:messages.length,waiting:messages.filter(m=>m.work==="waiting").length,
      attention:messages.filter(m=>m.issue).length}}, {headers:{"Cache-Control":"no-store"}});
  }catch{return jsonError("read","직접 대화 기록을 읽지 못했습니다. 실행기의 저장소 상태를 확인하세요.",500);}
}
export async function POST(request: Request) {
  const dir=getConfig().localDir;
  if (!dir) return jsonError("local","연결된 실행기에서 실행하세요.",404);
  if (request.headers.get("origin")!==`http://127.0.0.1:${process.env.AGENT_HUB_LOCAL_PORT||39217}` &&
    request.headers.get("origin")!==new URL(request.url).origin) return jsonError("origin","autoss 화면에서 실행하세요.",403);
  const input=await request.json().catch(()=>null);
  if (!input || typeof input!=="object") return jsonError("input","대화 요청을 확인하세요.",400);
  try {
    const registry=directAgentRegistry(dir);
    if(input.action==='editorial-review'){
      const artifact=readTaskArtifact(dir,input.artifactId);
      if(!artifact)throw Error('편집할 원문 기록을 찾지 못했습니다.');
      const session=readBus(dir).sessions.find(s=>s.id===artifact.session_id&&s.projectId===artifact.project_id);
      if(!session?.active||!registry.has(input.to)||!session.participants.includes(input.to))throw Error('같은 프로젝트의 활성 대화와 참여자를 확인하세요.');
      const message=enqueueOwnerMessage(dir,session.id,input.to,editorialPrompt(artifact.text,artifact.id),input.id);
      startProjectEngine(dir);
      return NextResponse.json({message},{status:202});
    }
    if(input.action==="draft-review")return NextResponse.json({draft:await reviewBrowserDraft(dir,input.messageId,input.id)});
    if(input.action==="draft-park")return NextResponse.json({draft:await parkBrowserDraft(dir,input.id)});
    if(input.action==="draft-restore")return NextResponse.json({draft:await restoreBrowserDraft(dir,input.id)});
    if (input.action === "create" || input.action === "collaborate" || input.action === "plan") {
      const participants = input.action === "plan" ? planningAgents : input.participants;
      if (!Array.isArray(participants) || !participants.every((id:unknown)=>typeof id==="string"&&registry.has(id)))
        throw Error("연결할 실제 에이전트를 선택하세요.");
      const known=projectChoices(readTeamFeed(dir).tasks,readFolders(dir)).some(p=>p.id===input.projectId)||
        readRuns(dir).some(r=>r.project===input.projectId);
      if (!known) throw Error("기존 프로젝트를 먼저 선택하세요.");
      if (input.action === "plan") {
        const session = startPlanningMeeting(dir, {id: input.id, projectId: input.projectId, title: input.title,
          brief: input.body, responseTimeoutMs: input.responseTimeoutMs});
        startProjectEngine(dir);
        return NextResponse.json({session}, {status: 202});
      }
      if(input.action==="collaborate"){
        if(!["team","discussion"].includes(input.mode))throw Error("분담 또는 토론 방식을 선택하세요.");
        const result=startBusCollaboration(dir,{id:input.id,messageId:input.messageId,projectId:input.projectId,title:input.title,
          participants:input.participants,responseTimeoutMs:input.responseTimeoutMs,coordination:{coordinator:"Cue",mode:input.mode,flow:'gather'},body:input.body});
        startProjectEngine(dir);
        return NextResponse.json(result,{status:202});
      }
      const session=createBusSession(dir,{id:input.id,projectId:input.projectId,title:input.title,participants:input.participants,responseTimeoutMs:input.responseTimeoutMs});
      startProjectEngine(dir);
      return NextResponse.json({session},{status:201});
    }
    if (input.action === "message") {
      const message=enqueueOwnerMessage(dir,input.sessionId,input.to,input.body,input.id);
      startProjectEngine(dir);
      return NextResponse.json({message},{status:202});
    }
    if (input.action === "answer") {
      const message=answerBusQuestion(dir,input.sourceId,input.body,input.id);
      startProjectEngine(dir);
      return NextResponse.json({message},{status:202});
    }
    if(input.action === "stop-task")return NextResponse.json({task:stopBusTask(dir,input.messageId)});
    if (input.action === "active" && typeof input.active==="boolean")
      return NextResponse.json({session:setBusActive(dir,input.sessionId,input.active)});
    return jsonError("action","지원하는 대화 동작을 확인하세요.",400);
  } catch (error) {return jsonError("agent-message",error instanceof Error?error.message:"대화 처리 상태를 확인하세요.",409);}
}
