import { readFolders } from "./project-folders";
import { randomUUID } from "node:crypto";

import { readTeamFeed, writeTeamJson } from "./team-feed";
import { queueLocalJobs, readLocalRoundtable } from "./local-roundtable";
import { startLocalWorker } from "./local-worker";
import {
  deliver,
  deliveries,
  findPokeReply,
  readMailThread,
  syncMailbox,
} from "./team-inbox";
import { discussionPlan, selectParticipants, quotaNotice } from "./discussion";
import type { ActiveRole } from "./operating-guide";
import { emailAddress, teamMailRoute, TEAM_GMAIL } from "./team-channels";
import { pokeReady, sendPokeMessage } from "./poke";
import { projectMailReply } from "./project-mail";
import {
  activeSteps,
  makeHandoff,
  projectChoices,
  type ProjectRun,
  type Step,
} from "./project-plan";

import { readRuns, runsFile as file } from "./project-store";
import { androidProjectStep, usesNativeProjectStep, nativeAwaitingReply } from "./project-android";
import { androidJobs } from "./android-bridge";
import { syncProjectServiceNotes } from "./project-notion";
import { messengerEntries,startMessengerSync } from "./messenger-replies";
import { projectMessengerReply } from "./project-messenger";
import {getConfig} from "./env";
import {pokeReplyChannel,readPokeNotionReply,pokeNotionInstructions,pokeClarification} from "./poke-notion";
import {startBrowserBridge,browserJobs} from "./browser-bridge";
import {usesBrowserProjectStep,browserProjectStep} from "./project-browser";
import {startEgoBridge} from "./ego-bridge";
import {cueWebhookSelected,startCueWebhookBridge,cueWebhookJobs} from "./cue-webhook";
import {usesCueWebhookStep,cueWebhookProjectStep,retryCueWebhook} from "./project-cue";
export { readRuns } from "./project-store";
function change(dir: string, id: string, edit: (run: ProjectRun) => void) {
  const all = readRuns(dir),
    run = all.find((r) => r.id === id);
  if (!run) throw new Error("프로젝트 실행을 찾지 못했습니다.");
  edit(run);
  writeTeamJson(dir, file, all);
}
function updateStep(
  dir: string,
  runId: string,
  stepId: string,
  patch: Partial<Step>,
) {
  change(dir, runId, (r) => {
    const s = r.stages.find((s) => s.id === stepId);
    if (!s || s.status === "done") return;
    if (
      patch.status &&
      (s.status !== patch.status || (patch.detail && patch.detail !== s.detail))
    ) {
      (r.events ??= []).push({
        at: new Date().toISOString(),
        stepId: s.id,
        role: s.role,
        text:
          patch.detail ||
          {
            pending: "배정 대기",
            working: "작업 시작",
            waiting: "회신 대기",
            done: "결과 저장",
            attention: "확인 필요",
          }[patch.status],
      });
    }
    Object.assign(s, patch);
  });
  if(patch.status==="done")void syncProjectServiceNotes(dir).catch(()=>{});
}
export function createRun(
  dir: string,
  id: string,
  projectId: string,
  brief: string,
  mode: ProjectRun["mode"],
  roles?: ActiveRole[],
) {
  const all = readRuns(dir);
  const prior = all.find((r) => r.id === id);
  if (prior) {
    if (
      prior.project !== projectId ||
      prior.brief !== brief ||
      prior.mode !== mode ||
      JSON.stringify(prior.turns?.find((t) => t.id === prior.id)?.roles) !==
        JSON.stringify(roles)
    )
      throw new Error("다른 실행 식별자를 사용하세요.");
    return prior;
  }
  if (
    all.filter((r) => !r.paused && r.stages.some((s) => s.status !== "done"))
      .length >= 8
  )
    throw new Error("현재 실행 중인 프로젝트를 완료하거나 일시정지해 주세요.");
  const tasks = readTeamFeed(dir).tasks,
    project = projectChoices(tasks, readFolders(dir)).find(
      (p) => p.id === projectId,
    );
  if (mode === "connected" && !roles)
    throw new Error("대화 참가자를 선택하세요.");
  if (mode === "connected" && roles?.includes("Poke") && !pokeReady())
    throw new Error("연동 화면에서 Poke V2 키를 확인하세요.");
  if (!project) throw new Error("목록에서 프로젝트를 선택하세요.");
  const task = project.match
    ? tasks.find((t) => t.title.includes(project.match))
    : undefined;
  const context = task
    ? [
        "원본 " + task.url,
        "상태 " + task.state,
        "기존 담당 " + task.role,
        "다음 인계 " + task.next,
      ]
        .join("\n")
        .slice(0, 1800)
    : project.goal;
  const run: ProjectRun = {
    id,
    project: project.id,
    title: project.title,
    brief,
    context,
    mode,
    at: new Date().toISOString(),
    paused: false,
    turns: roles
      ? [{ id, brief, roles, at: new Date().toISOString() }]
      : undefined,
    events: [{ at: new Date().toISOString(), text: "프로젝트 대화 시작" }],
    stages: discussionPlan(
      roles ?? project.stages.map((s) => s.role),
      roles?.length === 1 ? [] : project.stages,
      mode === "codex" ? "codex" : "service",
    ).map((s) => ({
      turnId: id,
      ...s,
      id: randomUUID(),
      status: "pending",
      ...(mode === "connected" && s.role === "Cue" ? { transport: cueWebhookSelected(dir) ? "cue-webhook" as const : "android" as const } : {}),
    })),
  };
  all.push(run);
  writeTeamJson(dir, file, all);
  startProjectEngine(dir);
  return run;
}
export function addTurn(
  dir: string,
  runId: string,
  turnId: string,
  brief: string,
  input: unknown,
) {
  const roles = selectParticipants(input);
  change(dir, runId, (run) => {
    const prior = run.turns?.find((t) => t.id === turnId);
    if (prior) {
      if (
        prior.brief !== brief ||
        JSON.stringify(prior.roles) !== JSON.stringify(roles)
      )
        throw new Error("다른 요청에 사용된 식별자입니다.");
      return;
    }
    if (
      !run.paused &&
      run.stages.every((s) => s.status === "done") &&
      readRuns(dir).filter(
        (r) => !r.paused && r.stages.some((s) => s.status !== "done"),
      ).length >= 8
    )
      throw Error("진행 중인 프로젝트가 8개입니다. 완료 후 다시 요청하세요.");
    if (run.mode === "connected" && roles.includes("Poke") && !pokeReady())
      throw new Error("연동 화면에서 Poke V2 키를 확인하세요.");
    const at = new Date().toISOString();
    (run.turns ??= []).push({ id: turnId, brief, roles, at });
    const assignments =
      roles.length === 1
        ? []
        : projectChoices(readTeamFeed(dir).tasks, readFolders(dir)).find(
            (p) => p.id === run.project,
          )?.stages;
    run.stages.push(
      ...discussionPlan(roles, assignments, run.mode === "codex" ? "codex" : "service").map((s) => ({
        ...s,
        id: randomUUID(),
        turnId,
        status: "pending" as const,
        ...(run.mode === "connected" && s.role === "Cue" ? { transport: cueWebhookSelected(dir) ? "cue-webhook" as const : "android" as const } : {}),
      })),
    );
    (run.events ??= []).push({
      at,
      text: "후속 요청 등록 · " + roles.join(", "),
    });
  });
  startProjectEngine(dir);
}
export function controlRun(
  dir: string,
  id: string,
  action: string,
  stepId?: string,
  answer?: string,
) {
  change(dir, id, (r) => {
    if (action === "pause") {
      if (!r.paused)
        (r.events ??= []).push({
          at: new Date().toISOString(),
          text: "오너가 일시정지",
        });
      r.paused = true;
      return;
    }
    if (action === "resume") {
      if (r.paused)
        (r.events ??= []).push({
          at: new Date().toISOString(),
          text: "오너가 재개",
        });
      r.paused = false;
      return;
    }
    const s = activeSteps(r).find((s) => s.id === stepId);
    if (!s) throw new Error("현재 단계를 다시 확인하세요.");
    if(action==="clarify"&&r.mode==="connected"&&s.status==="attention"&&s.cueWebhookJobId&&answer?.trim()){
      const job=cueWebhookJobs(dir).find(j=>j.id===s.cueWebhookJobId);
      if(job?.state!=="attention"||!job.incoming)throw Error("실제 Cue의 확인 질문을 받은 뒤 설명을 보낼 수 있습니다.");
      (s.previousCueWebhookJobs??=[]).push(job.id);s.cueWebhookJobId=randomUUID();
      Object.assign(s,{feedback:answer.trim().slice(0,4000),status:"pending",nextCheck:0,quota:false,nativeReply:undefined,cueWebhookReply:undefined,cueWebhookIncoming:undefined,cueWebhookDelivery:undefined,started:undefined,detail:undefined});
      (r.events??=[]).push({at:new Date().toISOString(),stepId:s.id,role:s.role,text:"실제 Cue 웹훅 회신의 확인 질문에 설명 전달"});return;
    }
    if(action==="clarify"&&r.mode==="connected"&&s.status==="attention"&&s.browserJobId&&answer?.trim()){
      if(browserJobs(dir).find(j=>j.id===s.browserJobId)?.state!=="reply")throw Error("실제 브라우저 회신을 받은 뒤 답할 수 있습니다.");
      (s.previousBrowserJobs??=[]).push(s.browserJobId);s.browserJobId=randomUUID();
      Object.assign(s,{feedback:answer.trim().slice(0,4000),status:"pending",nextCheck:0,quota:false,nativeReply:undefined,browserReply:undefined,started:undefined,detail:undefined});
      (r.events??=[]).push({at:new Date().toISOString(),stepId:s.id,role:s.role,text:"실제 웹 대화의 확인 요청에 답변 전달"});return;
    }
    if(action==="clarify"&&r.mode==="connected"&&s.role==="Poke"&&s.pokeReplyChannel==="notion"&&answer?.trim()) {
      Object.assign(s,pokeClarification(s,answer,r.project));
      (r.events??=[]).push({at:new Date().toISOString(),stepId:s.id,role:s.role,text:"실제 Poke의 Notion 확인 요청에 답변 전달"});return;
    }
    if (action === "clarify" && r.mode === "connected" && s.status === "attention" && s.androidJobId && answer?.trim()) {
      const job = androidJobs(dir).find(j => j.id === s.androidJobId);
      if (job?.state !== "reply") throw Error("실제 앱의 회신을 받은 뒤 설명을 보낼 수 있습니다.");
      (s.previousAndroidJobs ??= []).push(s.androidJobId);
      s.androidJobId = randomUUID();
      s.feedback = answer.trim().slice(0, 4000);
      Object.assign(s, { status: "pending", nextCheck: 0, quota: false, nativeReply: undefined, detail: undefined });
      (r.events ??= []).push({at:new Date().toISOString(),stepId:s.id,role:s.role,text:"실제 앱의 확인 요청에 설명 전달"});
      return;
    }
    if (
      action === "accept" &&
      r.mode !== "codex" &&
      ["waiting", "attention"].includes(s.status) &&
      (s.threadId ||
        (s.androidJobId && androidJobs(dir).some(j => j.id === s.androidJobId && j.state === "reply")) ||
        (r.mode === "connected" &&
          s.role === "Poke" &&
          s.pokeDelivery &&
          s.pokeDelivery !== "rejected")) &&
      answer?.trim()
    ) {
      (r.events ??= []).push({
        at: new Date().toISOString(),
        stepId: s.id,
        role: s.role,
        text: "오너가 인계 결과를 확인",
      });
      Object.assign(s, {
        quota: false,
        status: "done",
        finished: new Date().toISOString(),
        result: "오너가 확인한 인계문\n" + answer.trim().slice(0, 4000),
        detail: undefined,
      });
      return;
    }
    if (action === "retry" && s.status === "attention") {
      if (s.cueWebhookJobId) retryCueWebhook(s, dir);
      if(s.browserJobId){const job=browserJobs(dir).find(j=>j.id===s.browserJobId);if(job?.state==="reply"&&s.quota){(s.previousBrowserJobs??=[]).push(s.browserJobId);s.browserJobId=randomUUID();s.browserReply=undefined;s.nativeReply=undefined;}else if(job)throw Error("실제 웹 회신에는 답변을 보내세요. 전송 중단은 원본 초안·대화를 확인한 뒤 새 요청으로 이어가세요.");}
      if(s.role==="Poke"&&s.pokeReplyChannel==="notion"&&s.notionReply&&!s.quota)throw Error("실제 Poke 확인 요청의 답변을 입력하고 계속해 주세요.");
      (r.events ??= []).push({
        at: new Date().toISOString(),
        stepId: s.id,
        role: s.role,
        text: "오너가 다시 시도",
      });
      if (r.mode === "codex") {
        (s.previousAttempts ??= []).push(s.id);
        s.id = randomUUID();
      }
      if (s.androidJobId && s.quota && androidJobs(dir).some(j => j.id === s.androidJobId && j.state === "reply")) {
        (s.previousAndroidJobs ??= []).push(s.androidJobId);
        s.androidJobId = randomUUID();
      }
      if(s.role==="Poke"&&s.pokeReplyChannel==="notion"&&s.notionReply&&s.quota){s.pokeRequestId=randomUUID();s.notionReply=undefined;s.nativeReply=undefined;}
      Object.assign(s, {
        status: "pending",
        nextCheck: 0,
        quota: false,
        pokeDelivery: undefined,
        detail: undefined,
      });
      return;
    }
    throw new Error("이 단계에서는 해당 작업을 할 수 없습니다.");
  });
  startProjectEngine(dir);
}
const runtime = globalThis as typeof globalThis & {
  hubProjectEngine?: { timer: NodeJS.Timeout; busy: Set<string> };
};
function localStep(dir: string, run: ProjectRun, i: number) {
  const s = run.stages[i],
    log = readLocalRoundtable(dir);
  const j = log.jobs?.find((j) => j.projectStep && j.chatId === s.id);
  const worker = startLocalWorker(dir);
  if (!j) {
    queueLocalJobs(
      dir,
      [s.role],
      makeHandoff(run, i),
      s.id,
      run.title + " · " + s.role,
      true,
    );
    updateStep(dir, run.id, s.id, {
      status: "working",
      started: new Date().toISOString(),
      detail: "포함 사용량 확인 후 실행",
    });
    return;
  }
  if (j.status === "completed") {
    const message = log.messages.find((m) => m.rtId === j.resultRtId);
    if (!message?.body) throw new Error("저장된 결과를 찾지 못했습니다.");
    updateStep(dir, run.id, s.id, {
      status: "done",
      result: message.body,
      finished: j.updatedAt,
      detail: undefined,
    });
    return;
  }
  if (["interrupted", "failed", "blocked"].includes(j.status)) {
    updateStep(dir, run.id, s.id, {
      status: "attention",
      detail: j.detail || "실행 결과를 확인해 주세요.",
    });
    return;
  }
  const detail =
    j.status === "queued" && !worker.connection.ready
      ? worker.connection.detail
      : j.status === "queued"
        ? "대기열에 저장됨"
        : "Codex 작성 중";
  if (detail !== s.detail)
    updateStep(dir, run.id, s.id, { status: "working", detail });
}
async function pokeStep(dir: string, run: ProjectRun, index: number) {
  const step = run.stages[index];
  const subject = "[autoss][FROM:Poke] " + step.id;
  const replyChannel=pokeReplyChannel(step),pageId=step.pokeNotionPageId||getConfig().roundtableId;
  if (!step.pokeDelivery) {
    const started = new Date().toISOString();
    // Persist the attempt first. A lost acknowledgement must not repeat the external action.
    updateStep(dir, run.id, step.id, {
      status: "working",
      started,
      pokeDelivery: "sending",
      pokeReplyChannel:replyChannel,
      ...(replyChannel==="notion"?{pokeNotionPageId:pageId}:{}),
      ...(replyChannel==="notion"?{pokeRequestId:step.pokeRequestId||step.id}:{}),
      detail: "Poke API 전송 중",
    });
    const instructions = [
      "autoss 팀 대화의 Poke 발언 요청입니다.",
      makeHandoff(run, index),
      step.feedback?"Owner explanation for this same project step:\n"+step.feedback:"",
      ...(replyChannel==="notion" ? pokeNotionInstructions(step,run.project,pageId) : ["결과를 Telegram에 남겨 주세요. 연결된 팀 Gmail을 사용할 수 있으면 같은 결과를 팀 계정 " +
        TEAM_GMAIL +
        "에서 그 계정 자신에게 아래 제목과 본문 형식으로도 보내 주세요.",
      "제목 " + subject,
      "[FROM:Poke]\nAH-DONE " + step.id + " Poke\n(실제 발언과 근거)\nAH-END"]),
    ];
    const response = await sendPokeMessage(instructions.join("\n\n"));
    if (response.ok) {
      updateStep(dir, run.id, step.id, {
        status: "waiting",
        pokeDelivery: "accepted",
        detail: replyChannel==="notion"?"Poke API 접수 · Notion 결과 또는 Telegram 완료 회신 대기":"Poke API 접수 · Telegram 또는 팀 메일 답장 대기",
        nextCheck: Date.now() + (replyChannel==="notion"?10000:30000),
      });
    } else {
      const uncertain =
        response.status === 0 ||
        response.status >= 500 ||
        response.status < 400;
      updateStep(dir, run.id, step.id, {
        status: uncertain ? "waiting" : "attention",
        pokeDelivery: uncertain ? "uncertain" : "rejected",
        quota: response.status === 429,
        detail: uncertain
          ? "접수 여부 확인 중 · Telegram에서 확인할 수 있습니다."
          : response.message,
        nextCheck: Date.now() + 30000,
      });
    }
    return;
  }
  const native=projectMessengerReply(step,messengerEntries(dir,"Poke"));
  if(native){updateStep(dir,run.id,step.id,{...native,status:"done",quota:false,detail:"실제 Telegram의 같은 요청 ID 완료 회신 확인"});return;}
  if(replyChannel==="notion") {
    try {
      const reply=await readPokeNotionReply(pageId,step.id,step.started!,step.pokeRequestId||step.id,run.project);
      if(reply&&"question" in reply){updateStep(dir,run.id,step.id,{status:"attention",notionReply:reply.notionReply,nativeReply:reply.notionReply.body,detail:"실제 Poke 확인 요청 · "+reply.question.slice(0,180)});return;}
      if(reply&&"result" in reply){
        if(quotaNotice(reply.result)){updateStep(dir,run.id,step.id,{status:"attention",quota:true,notionReply:reply.notionReply,nativeReply:reply.notionReply.body,detail:"실제 Poke Notion 회신에서 사용량 제한을 확인했습니다."});return;}
        updateStep(dir,run.id,step.id,{...reply,status:"done",quota:false,finished:reply.notionReply.at,detail:"Poke API 요청과 일치하는 Notion 완료 기록 확인"});return;
      }
      updateStep(dir,run.id,step.id,{status:"waiting",detail:"Poke API 접수 · 같은 요청 ID의 Notion 완료 기록 대기",nextCheck:Date.now()+10000});
    }catch(error){updateStep(dir,run.id,step.id,{status:"waiting",detail:"Notion 결과 확인 재시도 · "+(error as Error).message.slice(0,180),nextCheck:Date.now()+30000});}
    return;
  }
  syncMailbox(dir);
  const candidate =
    readTeamFeed(dir).mail.find(
      (m) =>
        m.subject === subject &&
        emailAddress(m.from) === TEAM_GMAIL &&
        m.sent &&
        m.threadId,
    ) ?? (await findPokeReply(dir, step.id));
  if (candidate?.threadId) {
    const messages = await readMailThread(dir, candidate.threadId);
    const packet = projectMailReply(messages, step, TEAM_GMAIL);
    const replies = messages
      .filter((m) => m.bodyAvailable)
      .map(({ id, at, from, sent, body }) => ({ id, at, from, sent, body }));
    if (packet.result) {
      updateStep(dir, run.id, step.id, {
        status: "done",
        threadId: candidate.threadId,
        result: packet.result,
        replies,
        quota: false,
        finished: packet.at,
        detail: "Poke 팀 메일 답장 확인",
      });
      return;
    }
    updateStep(dir, run.id, step.id, { threadId: candidate.threadId, replies });
  }
  updateStep(dir, run.id, step.id, {
    status: "waiting",
    detail:
      step.pokeDelivery === "accepted"
        ? "Poke API 접수 · Telegram 또는 팀 메일 답장 대기"
        : "접수 여부 확인 중 · Telegram에서 확인할 수 있습니다.",
    nextCheck: Date.now() + 90000,
  });
}
async function mailStep(dir: string, run: ProjectRun, i: number) {
  const s = run.stages[i];
  const delivery = deliveries(dir).find((d) => d.id === s.id);
  if(s.role==="Instinct" && delivery?.state==="sent") {
    const native=projectMessengerReply(s,messengerEntries(dir,"Instinct"));
    if(native){updateStep(dir,run.id,s.id,{...native,status:"done",quota:false,detail:"실제 WhatsApp의 같은 요청 ID 완료 회신 확인"});return;}
  }
  if (!s.threadId) {
    const instruction = [
      "다음 담당자와 공유할 결과만 아래 형식으로 이 메일에 회신해 주세요.",
      "팀 공용 계정에서 중계 회신할 때는 첫 줄에 [FROM:" +
        s.role +
        "]을 추가해 주세요.",
      "수신 확인만으로는 인계되지 않습니다.",
      "AH-DONE " + s.id + " " + s.role,
      "(검토한 결과와 근거)",
      "AH-END",
    ].join("\n");
    const body = delivery?.body ?? makeHandoff(run, i) + "\n\n" + instruction;
    const sent = await deliver(
      dir,
      s.id,
      s.role,
      body,
      run.title + " · " + s.role + " 인계",
    );
    if (sent.state === "sent" && sent.threadId) {
      updateStep(dir, run.id, s.id, {
        threadId: sent.threadId,
        status: "waiting",
        started: sent.at,
        detail: "같은 스레드의 완료 회신 대기",
        nextCheck: Date.now() + 30000,
      });
      return;
    }
    if (sent.state === "uncertain" || sent.state === "sending") {
      syncMailbox(dir);
      updateStep(dir, run.id, s.id, {
        status: "waiting",
        detail: "Gmail에서 기존 요청의 발송 여부 확인 중",
        nextCheck: Date.now() + 90000,
      });
      return;
    }
    updateStep(dir, run.id, s.id, {
      status: "attention",
      detail:
        sent.detail ||
        "Gmail 전송 여부 확인 필요. 같은 요청은 중복 발송하지 않습니다.",
    });
    return;
  }
  const messages = await readMailThread(dir, s.threadId);
  const recipient = emailAddress(
    delivery?.recipient || teamMailRoute(s.role).recipient,
  );
  const records = messages.filter((m) => m.bodyAvailable);
  const indexed = new Map((s.replies || []).map((m) => [m.id, m]));
  for (const m of records)
    indexed.set(m.id, {
      id: m.id,
      at: m.at,
      from: m.from,
      sent: m.sent,
      body: m.body,
    });
  const replies = Array.from(indexed.values());
  const reply = projectMailReply(messages, s, recipient, delivery?.messageId);
  if (reply.result) {
    updateStep(dir, run.id, s.id, {
      replies,
      quota: false,
      result: reply.result,
      status: "done",
      finished: reply.at,
      detail: reply.shared
        ? "팀 공유 계정의 완료 회신 확인"
        : "Gmail 완료 회신 확인",
    });
    return;
  }
  const latest = records
    .filter(
      (m) =>
        m.id !== delivery?.messageId &&
        Date.parse(m.at) >= Date.parse(s.started || ""),
    )
    .at(-1);
  const from = latest && emailAddress(latest.from);
  const text =
    latest?.body
      .split(
        /\r?\n(?:On .+ wrote:|-----Original Message-----|보낸 사람:|>)/i,
      )[0]
      .trim() || "";
  const direct =
    from === recipient &&
    !latest?.sent &&
    (s.role === "Cue" || s.role === "Instinct");
  const tagged =
    from === TEAM_GMAIL &&
    text.toLowerCase().startsWith("[from:" + s.role.toLowerCase() + "]");
  const quota = Boolean((direct || tagged) && quotaNotice(text.slice(0, 500)));
  updateStep(dir, run.id, s.id, {
    status: "waiting",
    replies,
    quota,
    detail: quota
      ? "서비스 회신에서 사용량 제한을 확인했습니다."
      : reply.sawReply
        ? "회신 도착 · 완료 형식 또는 오너의 인계문 대기"
        : "완료 회신 대기",
    nextCheck: Date.now() + 90000,
  });
}
export function startProjectEngine(dir: string) {
  if (runtime.hubProjectEngine) return;
  startBrowserBridge(dir);
  startEgoBridge(dir);
  startCueWebhookBridge(dir);
  startMessengerSync(dir);
  const busy = new Set<string>();
  let nextNotes=0;
  function tick() {
    if(Date.now()>=nextNotes){nextNotes=Date.now()+60000;void syncProjectServiceNotes(dir).catch(()=>{});}
    let runs: ProjectRun[];
    try {
      runs = readRuns(dir);
    } catch {
      return;
    }
    for (const run of runs) {
      if (run.paused) continue;
      for (const s of activeSteps(run)) {
        if (busy.has(s.id)) continue;
        const i = run.stages.indexOf(s);
        if (s.status === "attention" || (s.nextCheck ?? 0) > Date.now())
          continue;
        busy.add(s.id);
        void (async () => {
          try {
            if (run.mode === "codex") localStep(dir, run, i);
            else if (usesCueWebhookStep(run,s))updateStep(dir,run.id,s.id,cueWebhookProjectStep(dir,run,i));
            else if(usesBrowserProjectStep(dir,run,s))updateStep(dir,run.id,s.id,browserProjectStep(dir,run,i));
            else if (usesNativeProjectStep(run, s))
              updateStep(dir, run.id, s.id, await androidProjectStep(dir, run, i));
            else if (run.mode === "connected" && s.role === "Poke")
              await pokeStep(dir, run, i);
            else await mailStep(dir, run, i);
          } catch (e) {
            const detail = e instanceof Error ? e.message : "연결 확인 필요";
            if (usesNativeProjectStep(run, s)) {
              const jobs=androidJobs(dir), job = jobs.find(j => j.id === (s.androidJobId || s.id)) || jobs.filter(j=>s.androidContextIds?.includes(j.id)).at(-1);
              updateStep(dir, run.id, s.id, { detail, status: job && nativeAwaitingReply(job) ? "waiting" : "attention", nextCheck: Date.now() + 15000 });
              return;
            }
            updateStep(dir, run.id, s.id, {
              detail,
              nextCheck: Date.now() + 300000,
            });
          }
        })()
          .catch(() => {})
          .finally(() => busy.delete(s.id));
      }
    }
  }
  const timer = setInterval(tick, 3000);
  timer.unref();
  runtime.hubProjectEngine = { timer, busy };
  tick();
}
