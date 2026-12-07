import { createHash } from "node:crypto";
import { includesAnyLiteral } from "./literal-matcher";
import { readFileSync } from "node:fs";
import { readLocalJson } from "./local-json";
import { join } from "node:path";
import { androidJobs, isContextPart } from "./android-bridge";
import { referenceDeliveredToApp } from "./project-android";
import { browserJobs, type BrowserJob } from "./browser-bridge";
import { readRuns } from "./project-store";
import { sealed, members } from "./kirio";
import { writeTeamJson } from "./team-feed";
import { callConnectedApp } from "./codex-apps";
import { contextCheckpointSummaries } from "./context-checkpoint-store";
import { androidRecords } from "./bluestacks";
import { browserObservations } from "./conversation-observations";
import { messengerEntries } from "./messenger-replies";
import { deliveries } from "./team-inbox";
import { INSTINCT_EMAIL } from "./team-channels";
import { projectMailReply } from "./project-mail";
import {appendArchiveRecords,archiveState} from "./notion-archive";
import type { ActiveRole } from "./operating-guide";
import { projectChoices } from "./project-plan";
import { readFolders } from "./project-folders";
import { readTeamFeed } from "./team-feed";
import { createProjectClassifier } from "./project-classification";
import { activeSteps, type ProjectRun, type Step } from "./project-plan";
import { operationsReview } from "./operations-review";
import {busWireMessage,readBus} from "./agent-message-bus";

export type ActivityEntry = {
  project?: string;
  directSessionId?: string;
  id: string;
  role: ActiveRole;
  runId?: string;
  stepId?: string;
  at: string;
  direction: "outgoing" | "incoming" | "event";
  actor: string;
  channel: string;
  scope: "personal" | "project";
  title: string;
  body: string;
  reference: boolean;
  jobId?: string;
  browserDelivery?: BrowserJob["state"];
};
function read<T>(dir: string, file: string, fallback: T): T {
  try {
    return readLocalJson<T>(join(dir,file),fallback);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}
const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const activityJournal = (dir: string) =>
  read<ActivityEntry[]>(dir, "activity-journal.json", []);
export const activityNotes = (dir: string) =>
  read<
    Record<
      string,
      { state: "saved" | "retry"; at: string; detail?: string; version?: 2; pageId?:string }
    >
  >(dir, "activity-notion.json", {});
export function activityStepNotes(dir:string){
  const notes=activityNotes(dir),mapped:Record<string,{state:"saved"|"retry";pageId:string;at:string;marker:string}>={};
  for(const row of activityJournal(dir)){
    const note=notes[row.id];
    if(row.direction!=="incoming"||row.reference||!row.stepId||!note?.pageId)continue;
    const value={state:note.state,pageId:note.pageId,at:note.at,marker:"AUTOSS-ACTIVITY-V2 "+row.id};
    mapped[row.stepId]=value;if(row.jobId)mapped[row.jobId]=value;
  }
  return mapped;
}
function entry(value: Omit<ActivityEntry, "id">): ActivityEntry {
  return {
    ...value,
    id: digest([
      value.role,
      value.runId,
      value.jobId,
      value.direction,
      value.body,
      value.at,
    ]).slice(0, 32),
  };
}
export function collectActivity(dir: string) {
  const runs = readRuns(dir),
    saved = activityJournal(dir),
    initialCount = saved.length,
    indexed = new Map(saved.map((row) => [row.id, row])),
    android = androidJobs(dir),
    browser = browserJobs(dir);
  const bus=readBus(dir),sessions=new Map(bus.sessions.map(session=>[session.id,session]));
  const direct=new Map<string,{message:typeof bus.messages[number];session:typeof bus.sessions[number];outgoing?:string}>();
  const byId=new Map(bus.messages.map(message=>[message.id,message]));
  for(const job of [...android,...browser]){
    const message=byId.get(job.id),session=message&&sessions.get(message.sessionId);
    if(message&&session&&message.projectId===session.projectId&&session.participants.includes(message.to)&&
      message.to===job.role&&job.origin?.runId==="bus:"+session.id&&job.origin.stepId===message.id&&job.body===busWireMessage(message,session))
      direct.set(job.id,{message,session,outgoing:job.body});
  }
  for(const message of bus.messages){
    const session=sessions.get(message.sessionId),receipt=message.receipt;
    if(message.to!=="Poke"||!session||session.projectId!==message.projectId||!session.participants.includes("Poke"))continue;
    if(receipt?.agent==="Poke"&&receipt.transport==="api-telegram")direct.set(receipt.providerMessageId,{message,session});
  }
  const pending: ActivityEntry[] = [];
  for(const message of bus.messages){
    const session=sessions.get(message.sessionId),receipt=message.receipt;
    if(message.to!=="Cue"||!receipt||!["native-desktop","native-observed"].includes(receipt.transport)||
      receipt.agent!==message.to||receipt.requestId!==message.id||!message.attemptAt||
      !session||session.projectId!==message.projectId||!session.participants.includes(message.to))continue;
    const common={role:"Cue" as const,project:session.projectId,directSessionId:session.id,stepId:message.id,jobId:message.id,
      scope:"project" as const,title:session.title,channel:receipt.transport==="native-desktop"?"Cue Windows · 자동":"Cue Windows · 화면 확인",reference:false};
    pending.push(entry({...common,at:message.attemptAt,direction:"outgoing",actor:"Hub 직접 전달 · "+message.from+" → Cue",body:busWireMessage(message,session)}));
    pending.push(entry({...common,at:receipt.at,direction:"incoming",actor:"Cue 실제 서비스",body:receipt.raw}));
  }
  for(const message of bus.messages){
    const session=sessions.get(message.sessionId);
    if(message.to!=="Poke"||!session||session.projectId!==message.projectId||!session.participants.includes("Poke")||
      !message.attemptAt||!["accepted","delivered","received"].includes(message.delivery))continue;
    pending.push(entry({role:"Poke",project:session.projectId,directSessionId:session.id,stepId:message.id,jobId:message.id,
      at:message.attemptAt,scope:"project",direction:"outgoing",actor:"Hub 직접 전달 · "+message.from+" → Poke",
      title:session.title,channel:"Poke API · Telegram 회신",body:busWireMessage(message,session),reference:false}));
  }
  let classificationChanged=false;
  const attach = (role: ActiveRole, run?: ProjectRun, step?: Step) => ({
    role,
    runId: run?.id,
    stepId: step?.id,
    scope:
      run?.contextKind ||
      (run && run.turns?.[0]?.roles.length === 1
        ? ("personal" as const)
        : ("project" as const)),
    title: run?.brief || "실제 앱 1:1 대화",
  });
  for (const job of android) {
    const run = runs.find((run) => run.id === job.origin?.runId);
    const step = run?.stages.find(
      (step) =>
        step.androidJobId === job.id ||
        step.id === job.id ||
        step.androidContextIds?.includes(job.id) ||
        step.previousAndroidJobs?.includes(job.id),
    );
    if (run && step && sealed(run, step)) continue;
    const common = {
      ...attach(job.role, run, step),
      channel: "로컬 ADB · 실제 " + job.role + " 앱",
      jobId: job.id,
      reference: isContextPart(job.body),
    };
    pending.push(
      entry({
        ...common,
        at: job.at,
        direction: "outgoing",
        actor: job.origin
          ? "Hub 자동 실행기 · 사용자 요청"
          : "사용자 · Hub 1:1 입력",
        body: job.body,
      }),
    );
    if (job.reply && job.replyAt)
      pending.push(
        entry({
          ...common,
          at: job.replyAt,
          direction: "incoming",
          actor: job.role + " 실제 서비스",
          body: job.reply,
          reference: isContextPart(job.body) && !(job.origin?.stepId && job.reply.startsWith(`AH-DONE ${job.origin.stepId} ${job.role}\n`) && /\nAH-END\s*$/.test(job.reply)),
        }),
      );
  }
  for (const job of browser) {
    const run = runs.find((run) => run.id === job.origin.runId),
      step = run?.stages.find((step) => step.id === job.origin.stepId);
    if (run && step && sealed(run, step)) continue;
    const common = {
      ...attach(job.role, run, step),
      channel:
        job.role === "Dot" ? "ego · 개인 Dot 웹" : "ego · Instinct WhatsApp",
      jobId: job.id,
      reference: false,
    };
    const browserDelivery = job.outgoing ? "sent" : job.reply ? "reply" :
      job.providerPending || job.state === "sent" || job.state === "reply" ? "uncertain" : job.state;
    const request = entry({
      ...common,
      at: job.at,
      direction: "outgoing",
      actor: "Hub 자동 실행기 · 사용자 요청",
      body: job.body,
      browserDelivery,
    });
    if (!job.providerPending || indexed.has(request.id)) pending.push(request);
    if (job.reply && !(step?.instinctMailFallback && step.status === "done" && !step.browserReply))
      pending.push(
        entry({
          ...common,
          at: job.reply.at,
          direction: "incoming",
          actor: job.role + " 실제 서비스",
          body: job.reply.body,
        }),
      );
  }
  for (const run of runs.filter((run) => run.mode === "connected")) {
    for (const step of run.stages) {
      if (sealed(run, step)) continue;
      const common = {
        ...attach(step.role, run, step),
        channel:
          step.role === "Poke" ? "Poke API · " + (step.messengerReply?.channel || "Notion") + " 회신" : "연결 서비스",
        reference: false,
      };
      if (step.instinctMailFallback && step.threadId) {
        const delivery = deliveries(dir).find(item => item.id === step.id && item.state === "sent" &&
          item.role === "Instinct" && item.threadId === step.threadId && item.recipient === INSTINCT_EMAIL);
        if (delivery) {
          const mail = { ...common, channel: "Instinct 전용 Gmail", jobId: step.id };
          pending.push(entry({ ...mail, at: delivery.at, direction: "outgoing", actor: "Hub 자동 실행기 · 사용자 요청", body: delivery.body }));
          if (step.status === "done" && !step.browserReply && !step.messengerReply) {
            const messages = (step.replies ?? []).map(reply => ({ ...reply, bodyAvailable: true }));
            const receipt = projectMailReply(messages, step, INSTINCT_EMAIL, delivery.messageId);
            const original = messages.find(message => message.id === receipt.messageId);
            if (receipt.result && receipt.result === step.result && original) {
              pending.push(entry({ ...mail, at:original.at, direction:"incoming", actor:"Instinct 실제 서비스", body:original.body }));
            }
          }
        }
      }
      if (!step.androidJobId && !step.browserJobId && step.started) {
        pending.push(
          entry({
            ...common,
            at: step.started,
            direction: "outgoing",
            actor: "Hub 자동 실행기 · 사용자 요청",
            body:
              step.requestBody ||
              run.turns?.find((t) => t.id === step.turnId)?.brief ||
              run.brief,
            jobId: step.pokeRequestId || step.cueWebhookJobId || step.id,
          }),
        );
        const body =
          step.notionReply?.body ||
          step.cueWebhookReply?.body ||
          step.messengerReply?.body ||
          step.result ||
          step.nativeReply;
        const at =
          step.notionReply?.at || step.cueWebhookReply?.at || step.finished;
        if (body && at)
          pending.push(
            entry({
              ...common,
              at,
              direction: "incoming",
              actor: step.role + " 실제 서비스",
              body,
              jobId: step.pokeRequestId || step.cueWebhookJobId || step.id,
            }),
          );
      }
    }
    for (const event of run.events || []) {
      if (!/중지|복귀|시작|요청 등록|일시정지|재개/.test(event.text)) continue;
      for (const role of event.role
        ? [event.role]
        : [...new Set(run.stages.map((step) => step.role))])
        pending.push(
          entry({
            ...attach(role, run),
            at: event.at,
            direction: "event",
            actor: "Hub 실행 기록",
            channel: "작업 제어",
            body: event.text,
            reference: false,
          }),
        );
    }
  }
  for (const screen of androidRecords(dir)) {
    if (
      runs.some((run) =>
        run.stages.some(
          (step) => step.role === screen.role && sealed(run, step),
        ),
      )
    )
      continue;
    pending.push(
      entry({
        role: screen.role,
        scope: "personal",
        direction: "event",
        actor: "열린 실제 앱 대화 수집",
        channel: "로컬 ADB 화면",
        title: screen.title,
        at: screen.at,
        body: screen.body,
        reference: true,
        jobId: screen.id,
      }),
    );
  }
  const knownIds = [
    ...android.map((job) => job.id),
    ...browser.map((job) => job.id),
  ];
  const hasKnownJob = includesAnyLiteral(knownIds);
  const hasKnownStep = includesAnyLiteral([...knownIds, ...runs.flatMap(run => run.stages.map(step => step.id))]);
  for (const row of browserObservations(dir)) {
    if (hasKnownJob(row.body)) continue;
    pending.push(
      entry({
        role: row.role,
        scope: "personal",
        direction: row.direction === "self" ? "outgoing" : "incoming",
        actor:
          row.direction === "self"
            ? "사용자 · 실제 앱 대화"
            : row.role + " 실제 서비스",
        channel: "실제 웹 대화의 보이는 원문",
        title: row.role + " 1:1 대화",
        at: row.at,
        body: row.body,
        reference: false,
        jobId: row.id,
      }),
    );
  }
  for (const role of ["Poke", "Instinct"] as const) {
    if (
      runs.some((run) =>
        run.stages.some((step) => step.role === role && sealed(run, step)),
      )
    )
      continue;
    for (const message of messengerEntries(dir, role)) {
      if (hasKnownStep(message.body))
        continue;
      pending.push(
        entry({
          role,
          scope: "personal",
          direction: "incoming",
          actor: role + " 실제 서비스",
          channel:
            role === "Poke" ? "Telegram 실제 회신" : "WhatsApp 실제 회신",
          title: message.title,
          at: message.at,
          body: message.body,
          reference: false,
          jobId: message.id,
        }),
      );
    }
  }
  for (const row of pending) {
    const prior = indexed.get(row.id);
    if (!prior) {
      saved.push(row);
      indexed.set(row.id, row);
      continue;
    }
    if (prior.reference && row.direction === "incoming" && !row.reference) {
      prior.reference = false;
      classificationChanged = true;
    }
    if (row.browserDelivery && prior.browserDelivery !== row.browserDelivery) {
      prior.browserDelivery = row.browserDelivery;
      classificationChanged = true;
    }
  }
  // Repair metadata in place: legacy row IDs and original text remain stable.
  for(const row of saved){
    const linked=direct.get(row.jobId||"");
    if(!linked||row.role!==linked.message.to||
      !(row.direction==="outgoing"&&row.body===linked.outgoing||row.direction==="incoming"&&row.body===linked.message.receipt?.raw))continue;
    const fields={project:linked.session.projectId,directSessionId:linked.session.id,title:linked.session.title,scope:"project" as const,
      stepId:linked.message.id,...(row.direction==="outgoing"?{actor:"Hub 직접 전달 · "+linked.message.from+" → "+linked.message.to}:{})};
    if(Object.entries(fields).some(([key,value])=>row[key as keyof ActivityEntry]!==value)){
      Object.assign(row,fields);classificationChanged=true;
    }
  }
  // Earlier observations survive subsequent corrections and restarts.
  if (saved.length !== initialCount || classificationChanged)
    writeTeamJson(dir, "activity-journal.json", saved);
  return saved;
}
// Collection writes synchronously. Notion has a separate single writer and retry ledger.
export function activitySnapshot(dir: string) {
  const records = collectActivity(dir),
    runs = readRuns(dir),
    jobs = androidJobs(dir),
    browser = browserJobs(dir),
    projects = projectChoices(readTeamFeed(dir).tasks,readFolders(dir));
  const classify=createProjectClassifier(projects);
  const bus=readBus(dir),directSessions=new Map(bus.sessions.map(session=>[session.id,session]));
  const activeDirect=bus.messages.filter(message=>directSessions.get(message.sessionId)?.active&&message.work!=="done");
  const agents = members.map((role) => {
    const rows = records.filter((row) => row.role === role),
      replies = rows.filter(
        (row) => row.direction === "incoming" && !row.reference,
      );
    const latest = replies
      .map((row) => row.at)
      .concat(runs.flatMap(run=>run.stages.filter(step=>step.role===role&&sealed(run,step)&&step.status==="done"&&step.finished).map(step=>step.finished!)))
      .sort()
      .at(-1);
    const assigned = runs
      .filter(
        (run) =>
          run.mode === "connected" &&
          !run.paused &&
          !run.suspension &&
          (!run.council || run.council.state === "active"),
      )
      .flatMap((run) =>
        run.stages
          .filter((s) => s.role === role && (s.status !== "done" || sealed(run,s)))
          .map((step) => ({
            runId: run.id,
            title: run.brief,
            stepId: step.id,
            status: step.status==="done"?"waiting":step.status,
            detail: step.status==="done"?"독립 투표 제출 · 개표 대기":step.detail,
          })),
      ).concat(activeDirect.filter(message=>message.to===role).map(message=>({
        runId:"bus:"+message.sessionId,title:directSessions.get(message.sessionId)!.title,stepId:message.id,
        status:message.work==="blocked"||message.delivery==="attention"?"attention":message.delivery==="queued"?"pending":
          message.delivery==="dispatching"?"working":"waiting",detail:message.issue||"프로젝트 동료와 직접 협업 중",
      })));
    return {
      role,
      requests: new Set(
        rows
          .filter((row) => row.direction === "outgoing" && !row.reference)
          .map((row) => row.jobId || row.id),
      ).size,
      replies: new Set(replies.map((row) => row.jobId || row.id)).size,
      references: new Set(
        rows
          .filter((row) => row.reference && row.direction === "outgoing")
          .map((row) => row.jobId || row.id),
      ).size,
      completedTasks: runs
        .flatMap((run) => run.stages)
        .filter((s) => s.role === role && s.status === "done").length+
          bus.messages.filter(message=>message.to===role&&message.id===message.taskId&&message.work==="done"&&message.receipt).length,
      lastReplyAt: latest,
      idleMinutes: latest
        ? Math.floor((Date.now() - Date.parse(latest)) / 60000)
        : null,
      assigned,
    };
  });
  const active = runs.flatMap(run => activeSteps(run).map(step => ({run, step})));
  const knownAndroidJobs = new Set(jobs.map(job => job.id));
  const running = [
    ...activeDirect.filter(message=>message.attemptAt&&!["queued","received","attention"].includes(message.delivery)).map(message=>({
      role:message.to,runId:"bus:"+message.sessionId,requestId:message.id,state:message.delivery,
      channel:"에이전트 직접 협업",body:message.body,at:message.attemptAt!,
    })),
    ...jobs
      .filter((j) =>
        ["sending", "prepared", "submitted", "uncertain"].includes(j.state),
      )
      .filter(
        (j) =>
          j.origin &&
          active.some(({run,step}) => {
            if (run.id !== j.origin!.runId || step.id !== j.origin!.stepId) return false;
            if (step.androidJobId && knownAndroidJobs.has(step.androidJobId)) return step.androidJobId === j.id;
            if (!step.androidContextIds?.includes(j.id)) return false;
            return step.androidContextIds.at(-1) === j.id || !referenceDeliveredToApp(j,run,step);
          }),
      )
      .map((j) => ({
        role: j.role,
        runId: j.origin!.runId,
        requestId: j.id,
        state: j.state,
        channel: "로컬 ADB",
        body: j.body,
        at: j.at,
      })),
    ...browser
      .filter((j) => !["reply", "attention"].includes(j.state))
      .filter((j) =>
        active.some(({run,step}) => run.id === j.origin.runId && step.browserJobId === j.id),
      )
      .map((j) => ({
        role: j.role,
        runId: j.origin.runId,
        requestId: j.id,
        state: j.state,
        channel: "ego 웹 연결",
        body: j.body,
        at: j.at,
      })),
    ...active.flatMap(({run,step}) => {
      if (step.role !== "Poke" || !step.started || !step.requestBody ||
          !step.pokeDelivery || step.pokeDelivery === "rejected") return [];
      return [{
        role: step.role,
        runId: run.id,
        requestId: step.pokeRequestId || step.id,
        state: step.pokeDelivery,
        channel: step.pokeReplyChannel === "telegram" ? "Poke API · 개인 Telegram" :
          step.pokeReplyChannel === "notion" ? "Poke API · Notion 또는 Telegram" : "Poke API · Telegram 또는 메일",
        body: step.requestBody,
        at: step.started,
      }];
    }),
  ];
  return {
    at: new Date().toISOString(),
    executor: {
      name: "이 PC의 Hub 자동 실행기",
      pid: process.pid,
      intervalSeconds: 1,
    },
    agents,
    review: operationsReview(dir, records, runs),
    running,
    projects: projects.map(({id,title})=>({id,title})),
    directSessions:bus.sessions.map(({id,title,projectId})=>({id,title,projectId})),
    records: records.map(row=>({...row,project:row.directSessionId?row.project:runs.find(run=>run.id===row.runId)?.project ||
      classify(row.title+"\n"+row.body.slice(0,4000))}))
      .sort((a,b)=>b.at.localeCompare(a.at)),
    notes: activityNotes(dir),
    checkpoints: contextCheckpointSummaries(dir),
    contexts: runs
      .filter((r) => r.mode === "connected")
      .map((r) => ({
        id: r.id,
        title: r.brief,
        kind: r.contextKind || "project",
        paused: r.paused,
        suspension: r.suspension,
        state:
          r.council?.state ||
          (r.stages.every((s) => s.status === "done") ? "complete" : "active"),
      })),
  };
}
let syncing = false;
export function activityArchiveContent(row:ActivityEntry){
  const longest=Math.max(2,...[...row.body.matchAll(/`+/g)].map(m=>m[0].length)),fence="`".repeat(longest+1);
  return ["","## AUTOSS 대화 기록",row.role+" · "+({incoming:"실제 회신",outgoing:"요청",event:"작업 전환"}[row.direction]),
    "발신 주체 · "+row.actor,"경로 · "+row.channel,"구분 · "+(row.scope==="personal"?"개인 1:1":"프로젝트"),
    "프로젝트 · "+row.title,"시각 · "+row.at,"연결 번호 · "+(row.jobId||row.stepId||row.runId||row.id),
    row.reference?"분할 참고 자료 · 업무 건수에서 제외":"","원문 시작 AUTOSS-BODY-V2 "+row.id,
    fence+"text\n"+row.body+"\n"+fence,"AUTOSS-ACTIVITY-V2 "+row.id].filter(Boolean).join("\n\n");
}
export function activityRecordMatches(page: string, row: ActivityEntry) {
  const marker = "AUTOSS-ACTIVITY-V2 " + row.id,
    startMarker = "원문 시작 AUTOSS-BODY-V2 " + row.id;
  const lines = page.split(/\r?\n/);
  let start = -1, end = -1, fence = "";
  for (const [index, line] of lines.entries()) {
    if (fence) {
      if (line === fence) fence = "";
      continue;
    }
    if (line.startsWith("```")) {
      fence = /^(`{3,})[^`]*$/.exec(line)?.[1] || "";
    } else if (line === startMarker) {
      if (start !== -1) return false;
      start = index;
    } else if (line === marker) {
      if (end !== -1) return false;
      end = index;
    }
  }
  if (start < 0 || end <= start) return false;
  const raw = lines.slice(start + 1, end).join("\n").trim();
  const fenced = raw.match(/^(`{3,})[^\n]*\n([\s\S]*?)\n\1$/);
  return !!fenced && fenced[2].trim() === row.body.replace(/\r\n/g, "\n").trim();
}
export function pendingActivityEntries(records:ActivityEntry[],notes:ReturnType<typeof activityNotes>,targets:Record<string,string>,now=Date.now()){
  const pending:ActivityEntry[]=[];
  for(const row of records.slice().sort((a,b)=>b.at.localeCompare(a.at))){
    const note=notes[row.id];
    if(note?.state==="saved"&&note.version===2&&!!note.pageId&&note.pageId===targets["AUTOSS-ACTIVITY-V2 "+row.id])continue;
    if(note?.state==="retry"&&now-Date.parse(note.at)<60000)continue;
    pending.push(row);if(pending.length===20)break;
  }
  return pending;
}
export async function syncActivityNotes(dir: string) {
  if (syncing) return;
  syncing = true;
  try {
    const { pageId } = read<{ pageId?: string }>(
      dir,
      "service-control.json",
      {},
    );
    if (!pageId) return;
    const notes = activityNotes(dir);
    const archive=archiveState(dir);
    if(archive?.rootPageId){
      const pending=pendingActivityEntries(collectActivity(dir),notes,archive.targets);
      if(!pending.length)return;
      const pages=await appendArchiveRecords(dir,pending.map(row=>({key:"AUTOSS-ACTIVITY-V2 "+row.id,content:activityArchiveContent(row)})));
      for(const row of pending){const page=pages.get("AUTOSS-ACTIVITY-V2 "+row.id)!,matched=activityRecordMatches(page.text,row);
        notes[row.id]={version:2,pageId:page.pageId,state:matched?"saved":"retry",at:new Date().toISOString(),...(!matched?{detail:"Notion 원문 본문 대조 재시도"}:{})};}
      writeTeamJson(dir,"activity-notion.json",notes);return;
    }
    const pending = collectActivity(dir)
      .sort((a,b)=>b.at.localeCompare(a.at))
      .filter(
        (row) =>
          !notes[row.id] ||
          (notes[row.id].version !== 2 && notes[row.id].state === "saved") ||
          (notes[row.id].state === "retry" &&
            Date.now() - Date.parse(notes[row.id].at) > 60000),
      )
      .slice(0, 20);
    if (!pending.length) return;
    const page = await callConnectedApp<{ text: string }>("notion.fetch", {
      id: pageId,
    });
    const missing = pending.filter(
      (row) => !page.text.split("\n").includes("AUTOSS-ACTIVITY-V2 " + row.id),
    );
    if (missing.length) {
      const content = missing
        .map((row) => {
          const longest = Math.max(
            2,
            ...[...row.body.matchAll(/`+/g)].map((match) => match[0].length),
          );
          const fence = "`".repeat(longest + 1);
          return [
            "",
            "## AUTOSS 대화 기록",
            row.role +
              " · " +
              (row.direction === "incoming"
                ? "실제 회신"
                : row.direction === "outgoing"
                  ? "요청"
                  : "작업 전환"),
            "발신 주체 · " + row.actor,
            "경로 · " + row.channel,
            "구분 · " + (row.scope === "personal" ? "개인 1:1" : "프로젝트"),
            "프로젝트 · " + row.title,
            "시각 · " + row.at,
            "연결 번호 · " + (row.jobId || row.stepId || row.runId || row.id),
            row.reference ? "분할 참고 자료 · 업무 건수에서 제외" : "",
            "원문 시작 AUTOSS-BODY-V2 " + row.id,
            fence + "text\n" + row.body + "\n" + fence,
            "AUTOSS-ACTIVITY-V2 " + row.id,
          ]
            .filter(Boolean)
            .join("\n\n");
        })
        .join("\n\n");
      await callConnectedApp("notion.notion-update-page", {
        page_id: pageId,
        command: "insert_content",
        position: { type: "end" },
        content,
      });
    }
    const readback = await callConnectedApp<{ text: string }>("notion.fetch", {
      id: pageId,
    });
    for (const row of pending) {
      const matched = activityRecordMatches(readback.text, row);
      notes[row.id] = {
        version: 2,
        state: matched ? "saved" : "retry",
        at: new Date().toISOString(),
        ...(!matched ? { detail: "Notion 원문 본문 대조 재시도" } : {}),
      };
    }
    writeTeamJson(dir, "activity-notion.json", notes);
  } catch (error) {
    const notes = activityNotes(dir);
    for (const row of collectActivity(dir)
      .filter((row) => !notes[row.id] || notes[row.id].version !== 2)
      .slice(0, 20))
      notes[row.id] = {
        version: 2,
        state: "retry",
        at: new Date().toISOString(),
        detail: (error as Error).message.slice(0, 200),
      };
    writeTeamJson(dir, "activity-notion.json", notes);
  } finally {
    syncing = false;
  }
}
