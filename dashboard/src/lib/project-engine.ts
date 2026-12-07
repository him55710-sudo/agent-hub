import {startTelegramHub} from "./telegram-hub";
import {startAgentMessageRuntime} from "./agent-message-runtime";
import { startBrokerRuntime } from "./broker/runtime";
import { contestTick, contestCanStart, contestDeadline, contestDispatchRank, contestRunPriority, editDesk, type ContestJob } from "./contest-desk";
import { readFolders } from "./project-folders";
import { inferProject } from "./project-classification";
import { androidSyncEnabled, recoverRecordedCueReply, startAndroidSync } from "./bluestacks";
import { contextMaySend, ContextSendDeferred, saveTurnContext } from "./execution-context";
import { collectActivity, syncActivityNotes } from "./agent-activity";
import { operationsReview } from "./operations-review";
import { activeContinuitySteps, continuitySteps, quotaRetryAt, recoverContinuity, retryConfirmedQuota } from "./continuity";
import { syncHostedSnapshot } from "./hosted-link";
import { gatewayConfig } from "./pc-gateway";
import { interruptFor, releaseCompletedContexts, resumeContext, pauseContext, resumePausedClock } from "./execution-context";
import { develop } from "./kirio-development";
import { allNotionBodiesMatch, notionRoundEvidence,notionMeetingEvidence, readNotionReviewDraft, verifyCouncilArchive, verifyScopedEvidence } from "./kirio-notion-proof";
import { syncAndroidNotes } from "./android-notion";
import { checkCodex } from "./local-codex";
import { advanceCouncil, advanceTransportHeldContest, applySharedNotionProof, ballotFormatRecoveryTarget, continuityArtifact, extendMeeting, isBallot, openMeeting, openScopedFinal, recoverContestRound, reopenMeeting, proposePlanAmendment, proposeRevisionWorkflow, reconcileBallotFormat, resumeContestCouncil, scopedFinalSource, selectPrivatePokeBallot, members, roundSteps, sharedProofWaiting, sharesNotionEvidence, startContestProduction, transportHeldContestRound, transportHeldRound, type Council, type Meeting } from "./kirio";
import { randomUUID } from "node:crypto";
import {performance} from "node:perf_hooks";
import { join } from "node:path";
import { readLocalJson } from "./local-json";

import { readTeamFeed, writeTeamJson } from "./team-feed";
import { queueLocalJobs, readLocalRoundtable } from "./local-roundtable";
import { startLocalWorker } from "./local-worker";
import {
  deliver,
  deliveries,
  deferredMail,
  findPokeReply,
  readDetachedInstinctMail,
  readMailThread,
  syncMailbox,
} from "./team-inbox";
import { discussionPlan, telegramDiscussionPlan, collaborationPlan, selectParticipants, quotaNotice } from "./discussion";
import type { ActiveRole } from "./operating-guide";
import { emailAddress, teamMailRoute, INSTINCT_EMAIL, TEAM_GMAIL } from "./team-channels";
import { pokeReady, sendPokeMessage } from "./poke";
import { detachedMailReply, projectMailReply } from "./project-mail";
import {
  activeSteps,
  makeHandoff,
  projectChoices,
  type ProjectRun,
  type Step,
} from "./project-plan";

import { readRuns, runsFile as file } from "./project-store";
import { androidProjectStep, canReadHeldAndroidReceipt, completedAndroidContestReply, heldAndroidReceipts, usesNativeProjectStep, nativeCanContinue, recoverableAndroidForeground } from "./project-android";
import { androidBusy, androidDeviceConfig, androidForegroundChanged, androidJobs, androidLock, androidReplyInspectionBudget, readAndroidReply } from "./android-bridge";
import { managedAndroidReady } from "./android-runtime";
import { syncProjectServiceNotes } from "./project-notion";
import { messengerEntries,startMessengerSync } from "./messenger-replies";
import { projectMessengerReply } from "./project-messenger";
import {getConfig} from "./env";
import {pokeReplyChannel,readPokeNotionReply,pokeNotionInstructions,pokeClarification} from "./poke-notion";
import {startBrowserBridge,browserConfig,browserConfigured,browserJobs,browserPokePrivateState,browserStatus,egoDraftMismatch,browserPhaseMismatch,egoExistingDraft,egoDraftCleared,type BrowserJob} from "./browser-bridge";
import {usesBrowserProjectStep,browserProjectStep,browserReplyPatch} from "./project-browser";
import {egoPokePrivateReady,startEgoBridge} from "./ego-bridge";
import {cueWebhookConfig,cueWebhookPreferred,startCueWebhookBridge,cueWebhookJobs} from "./cue-webhook";
import {usesCueWebhookStep,cueWebhookProjectStep,retryCueWebhook} from "./project-cue";
import {usesCueDesktopProjectStep,cueDesktopProjectStep} from './project-cue-desktop';
import {cueDesktopEnabled} from './cue-desktop';
export { readRuns } from "./project-store";
function change(dir: string, id: string, edit: (run: ProjectRun, runs: ProjectRun[]) => void) {
  const all = readRuns(dir),
    run = all.find((r) => r.id === id);
  if (!run) throw new Error("프로젝트 실행을 찾지 못했습니다.");
  edit(run, all);
  writeTeamJson(dir, file, all);
}
function applyStepPatch(run: ProjectRun, step: Step, patch: Partial<Step>) {
  if (step.continuity && patch.status === "done" && !continuityArtifact(patch.result || "")) {
    patch = { ...patch, status: "attention", nativeReply: patch.result, result: undefined,
      detail: "실제 보완 회신에서 사용할 초안이나 검증 산출물을 확인하지 못했습니다." };
  }
  if (patch.status && (step.status !== patch.status || (patch.detail && patch.detail !== step.detail))) {
    (run.events ??= []).push({
      at: new Date().toISOString(),
      stepId: step.id,
      role: step.role,
      text: patch.detail || {
        pending: "배정 대기",
        working: "작업 시작",
        waiting: "회신 대기",
        done: "결과 저장",
        attention: "확인 필요",
      }[patch.status],
    });
  }
  Object.assign(step, patch);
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
    if (patch.androidEvidenceFollowUpOf && (r.paused || r.suspension || r.council?.state !== "active" ||
        r.council.rounds.at(-1)?.id !== s.roundId || s.androidEvidenceFollowUpOf ||
        (s.androidJobId || s.id) !== patch.androidEvidenceFollowUpOf)) return;
    applyStepPatch(r, s, patch);
  });
  if(patch.status==="done")void syncProjectServiceNotes(dir).catch(()=>{});
}

export function reconcileHeldContestReceipts(dir: string, runs: ProjectRun[], now: number) {
  let browser: Map<string, ReturnType<typeof browserJobs>[number]> | undefined;
  let android: Map<string, ReturnType<typeof androidJobs>[number]> | undefined;
  let cue: Map<string, ReturnType<typeof cueWebhookJobs>[number]> | undefined;
  let pokeReplies: ReturnType<typeof messengerEntries> | undefined;
  let received = false;
  let advanced = false;
  let draftCleared = false;
  for (const run of runs) {
    const round = transportHeldRound(run, now);
    if (!round) continue;
    for (const step of [...roundSteps(run, round), ...continuitySteps(run, round)]) {
      if (step.status === "done" || step.quota || !step.started) continue;
      let patch: Partial<Step> | undefined;
      if (step.browserJobId) {
        browser ??= new Map(browserJobs(dir).map(job => [job.id, job]));
        const job = browser.get(step.browserJobId);
        if (!round.transportGraceUsed && job?.driver === "ego" && job.role === "Dot" && job.role === step.role &&
            job.origin.runId === run.id && job.origin.stepId === step.id && job.state === "queued" &&
            job.detail === egoDraftCleared && !job.outgoing && !job.reply && step.status === "attention" &&
            step.detail === egoExistingDraft) {
          applyStepPatch(run, step, { status: "waiting", nextCheck: 0, detail: egoDraftCleared });
          draftCleared = true;
          continue;
        }
        if (job) patch = browserReplyPatch(run, step, job);
      } else if (step.androidJobId) {
        android ??= new Map(androidJobs(dir).map(job => [job.id, job]));
        const job = android.get(step.androidJobId);
        if (job) patch = completedAndroidContestReply(run, step, recoverRecordedCueReply(dir, job));
      } else if (step.cueWebhookJobId) {
        cue ??= new Map(cueWebhookJobs(dir).map(job => [job.id, job]));
        const job = cue.get(step.cueWebhookJobId);
        if (job?.state === "reply" && job.origin.runId === run.id && job.origin.stepId === step.id)
          patch = cueWebhookProjectStep(dir, run, run.stages.indexOf(step));
      } else if (step.role === "Poke" && step.pokeReplyChannel === "telegram" && step.pokeDelivery) {
        const reply = projectMessengerReply(step, pokeReplies ??= messengerEntries(dir, "Poke"));
        if (reply) patch = {...reply,status:"done",quota:false,detail:"실제 Telegram의 같은 요청 ID 완료 회신 확인"};
      }
      if (patch?.status !== "done" || (step.continuity && !continuityArtifact(patch.result || "") && step.status === "attention")) continue;
      applyStepPatch(run, step, patch);
      if (step.continuity && continuityArtifact(patch.result || "")) {
        const queued = continuitySteps(run, round).find(candidate => candidate.id !== step.id &&
          candidate.status === "pending" && !candidate.started && !candidate.continuity?.reviewOf &&
          !candidate.browserJobId && !candidate.androidJobId && !candidate.cueWebhookJobId && !candidate.pokeDelivery && !candidate.threadId);
        if (queued && !browserJobs(dir).some(job => job.origin.runId === run.id && job.origin.stepId === queued.id) &&
            !androidJobs(dir).some(job => job.origin?.runId === run.id && job.origin.stepId === queued.id) &&
            !cueWebhookJobs(dir).some(job => job.origin.runId === run.id && job.origin.stepId === queued.id) &&
            !deliveries(dir).some(delivery => delivery.id === queued.id)) {
          queued.continuity!.reviewOf = step.id;
          queued.work = "보완 산출물 검토";
        }
      }
      received = true;
    }
    if (advanceTransportHeldContest(run, now)) advanced = true;
  }
  return { received, advanced, draftCleared };
}

function instinctBrowserJob(run: ProjectRun, step: Step, jobs: BrowserJob[]) {
  return jobs.find(job => job.id === step.browserJobId && job.role === "Instinct" &&
    job.origin.runId === run.id && job.origin.stepId === step.id);
}

export function resumeHeldInstinctVote(run: ProjectRun, jobs: BrowserJob[], now: number) {
  const round = transportHeldContestRound(run, now);
  const council = run.council;
  if (run.mode !== "connected" || !round || !council || round.production || !isBallot(round.agenda) ||
      !sharesNotionEvidence(council, round) || !round.notionEvidence || !allNotionBodiesMatch(round.notionEvidence)) return false;
  const steps = roundSteps(run, round);
  const waiting = steps.filter(step => step.status !== "done");
  if (steps.length !== members.length || new Set(steps.map(step => step.role)).size !== members.length || waiting.length !== 1) return false;
  const [step] = waiting;
  if (step.role !== "Instinct" || step.status !== "waiting" || !step.started || step.quota || step.instinctMailFallback || step.threadId) return false;
  const job = instinctBrowserJob(run, step, jobs);
  if (!job?.providerPending || job.state !== "uncertain" || job.outgoing || job.reply) return false;
  step.instinctMailFallback = true;
  step.browserSentAt = undefined;
  step.nextCheck = 0;
  step.detail = "WhatsApp 전송 대기 · 같은 비공개 요청을 설정된 Instinct 이메일로 전달";
  extendMeeting(run, now);
  round.deadline = Math.min(round.deadline, contestDeadline(run.contest));
  round.transportGraceUsed = true;
  (run.events ??= []).push({at:new Date(now).toISOString(),stepId:step.id,role:step.role,text:step.detail});
  return true;
}
function canUseInstinctMail(run: ProjectRun, step: Step) {
  if (!INSTINCT_EMAIL || !TEAM_GMAIL || run.mode !== "connected" || run.paused || run.suspension ||
      run.council?.state !== "active" || !step.roundId || step.roundId !== run.council.rounds.at(-1)?.id ||
      step.role !== "Instinct" || step.quota || step.threadId) return false;
  return !run.council.rounds.at(-1)?.closed;
}

function verifiedInstinctMail(runs: ProjectRun[]) {
  return runs.some(run => run.stages.some(previous => {
    if (previous.role !== "Instinct" || previous.status !== "done" || !previous.instinctMailFallback ||
        !previous.threadId || previous.browserReply || previous.messengerReply || !previous.result || !previous.replies?.length) return false;
    const actual = projectMailReply(previous.replies.map(reply => ({ ...reply, bodyAvailable: true })), previous, INSTINCT_EMAIL);
    return actual.result === previous.result;
  }));
}

export function canCarryInstinctMail(run: ProjectRun, step: Step, verifiedRuns = [run]) {
  return canUseInstinctMail(run, step) && step.status === "pending" && !step.started &&
    !step.instinctMailFallback && !step.browserJobId && verifiedInstinctMail(verifiedRuns);
}

function unsentInstinctDraft(job?: BrowserJob) {
  return job?.role === "Instinct" && job.driver === "ego" && job.state === "attention" &&
    job.detail === egoExistingDraft && !job.outgoing && !job.providerPending && !job.reply;
}

export function canUseMailForInstinctDraft(run: ProjectRun, step: Step, jobs: BrowserJob[], verifiedRuns: ProjectRun[], now: number) {
  return canUseInstinctMail(run, step) && step.status === "attention" && step.detail === egoExistingDraft &&
    !step.instinctMailFallback && !step.browserSentAt && contestDeadline(run.contest) > now &&
    run.council!.rounds.at(-1)!.deadline > now &&
    unsentInstinctDraft(instinctBrowserJob(run, step, jobs)) && verifiedInstinctMail(verifiedRuns);
}

export function canContinueTeamInstinctByMail(run: ProjectRun, step: Step, jobs: BrowserJob[], verifiedRuns: ProjectRun[]) {
  return Boolean(INSTINCT_EMAIL && TEAM_GMAIL && run.mode === "connected" && !run.council && !run.contest &&
    !run.paused && !run.suspension && step.role === "Instinct" && step.phase === "contribution" &&
    !step.quota && !step.threadId && !step.browserSentAt && activeSteps(run).some(active => active.id === step.id) &&
    unsentInstinctDraft(instinctBrowserJob(run, step, jobs)) && verifiedInstinctMail(verifiedRuns));
}

export function createRun(
  dir: string,
  id: string,
  projectId: string,
  brief: string,
  mode: ProjectRun["mode"],
  roles?: ActiveRole[],
  council?: Pick<Council,"track"|"continuous"|"allowCode">,
  contextKind?: ProjectRun["contextKind"],
  contest?: {title:string; job:ContestJob},
  telegramTeam = false,
  collaboration = false,
) {
  const all = readRuns(dir);
  const prior = all.find((r) => r.id === id);
  const automaticProject = projectId === "auto";
  if (automaticProject) projectId = prior?.project || inferProject(brief,projectChoices(readTeamFeed(dir).tasks,readFolders(dir))) || "unassigned";
  if (prior) {
    if (
      (prior.project !== projectId && prior.originalProject !== projectId) ||
      prior.brief !== brief ||
      prior.mode !== mode ||
      !!prior.collaboration !== collaboration ||
      (contextKind!==undefined && prior.contextKind!==contextKind) ||
      !!prior.council !== !!council ||
      (council && (prior.council?.track !== council.track || prior.council.continuous !== council.continuous || prior.council.allowCode !== council.allowCode)) ||
      JSON.stringify(prior.turns?.find((t) => t.id === prior.id)?.roles) !==
        JSON.stringify(roles)
    )
      throw new Error("다른 실행 식별자를 사용하세요.");
    return prior;
  }
  if (
    all.filter((r) => !r.paused && !(r.contest?.kind==="entry" && r.council?.state==="hold") && (!r.contest?.deadline || Date.parse(r.contest.deadline)>Date.now()) && r.stages.some((s) => s.status !== "done"))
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
    projectAssignment: automaticProject ? "automatic" : "manual",
    title: contest?.title ?? project.title,
    ...(contest ? {contest:contest.job} : {}),
    brief,
    ...(telegramTeam ? {telegramTeam:true} : {}),
    ...(collaboration ? {collaboration:true} : {}),
    context,
    mode,
    at: new Date().toISOString(),
    paused: false,
    contextKind: contextKind || (roles?.length === 1 ? "personal" : "project"),
    turns: roles
      ? [{ id, brief, roles, at: new Date().toISOString() }]
      : undefined,
    events: [{ at: new Date().toISOString(), text: "프로젝트 대화 시작" }],
    stages: (collaboration ? collaborationPlan(roles!) : telegramTeam ? telegramDiscussionPlan(roles!) : discussionPlan(
      roles ?? project.stages.map((s) => s.role),
      roles?.length === 1 || telegramTeam ? [] : project.stages,
      mode === "codex" ? "codex" : "service",
    )).map((s) => ({
      turnId: id,
      ...s,
      id: randomUUID(),
      messageVersion: 2,
      status: "pending",
      ...(mode === "connected" && s.role === "Cue" ? { transport: newCueProjectTransport(dir) } : {}),
    })),
  };
  if (council) {
    if (mode !== "connected" || members.some(role => !roles?.includes(role))) throw Error("여섯 실제 서비스를 선택하세요.");
    run.stages = [];
    run.council = {...council, state:"active", rounds:[]};
    if (!startContestProduction(run)) {
      openMeeting(run,"roles");
      run.council.sharedEvidenceAfter = run.council.rounds[0].id;
    }
  }
  if(!contest)interruptFor(dir, all, run);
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
    if(run.council)throw Error("Kirio 프로젝트의 안건은 회의실에서 관리합니다.");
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
    saveTurnContext(dir,run,turnId);
    (run.turns ??= []).push({ id: turnId, brief, roles, at });
    const assignments =
      roles.length === 1
        ? []
        : projectChoices(readTeamFeed(dir).tasks, readFolders(dir)).find(
            (p) => p.id === run.project,
          )?.stages;
    run.stages.push(
      ...(run.collaboration ? collaborationPlan(roles) : run.telegramTeam ? telegramDiscussionPlan(roles) : discussionPlan(roles, assignments, run.mode === "codex" ? "codex" : "service")).map((s) => ({
        ...s,
        id: randomUUID(),
        messageVersion: 2 as const,
        turnId,
        status: "pending" as const,
        ...(run.mode === "connected" && s.role === "Cue" ? { transport: newCueProjectTransport(dir) } : {}),
      })),
    );
    (run.events ??= []).push({
      at,
      text: "후속 요청 등록 · " + roles.join(", "),
    });
  });
  startProjectEngine(dir);
}
function newCueProjectTransport(dir: string): "cue-webhook" | "native-desktop" | "android" {
  if (cueWebhookPreferred(dir)) return "cue-webhook";
  if (cueDesktopEnabled(dir)) return "native-desktop";
  return "android";
}

export async function startScopedFinal(dir: string, id: string, sourceId: string, artifact: string) {
  const run = readRuns(dir).find(item => item.id === id);
  const now = Date.now();
  const source = run && scopedFinalSource(run, sourceId, now);
  if (!run?.council?.internalDraft || !source)
    throw Error("다시 검증할 기존 내부 공모전과 회차를 확인하세요.");
  const support = continuitySteps(run, source);
  const cue = support.find(step => step.role === "Cue" && step.status === "done");
  const pickle = support.find(step => step.role === "Pickle" && step.status === "done" && step.continuity?.reviewOf === cue?.id);
  if (!cue || !pickle) throw Error("Cue의 검증 회신과 Pickle의 실제 검토 회신을 확인하세요.");
  const proof = await verifyScopedEvidence(dir, run, [cue, pickle]);
  if (proof?.length !== 2) throw Error("Cue와 Pickle의 전체 원문을 지정 Notion 보관본에서 대조한 뒤 재개할 수 있습니다.");
  let roundId = "";
  change(dir, id, current => {
    if (![cue,pickle].every(prior => current.stages.some(step => step.id === prior.id &&
        step.status === "done" && step.result === prior.result && step.androidJobId === prior.androidJobId && step.finished === prior.finished)))
      throw Error("원문 대조 이후 회신이 변경됐습니다.");
    const failed = support.find(step => step.role === "Instinct" && step.status === "attention");
    const job = failed && instinctBrowserJob(current, failed, browserJobs(dir));
    const draft = job?.state === "attention" && job.detail === egoExistingDraft && !job.outgoing && !job.providerPending && !job.reply;
    const scope = {
      sourceId, evidenceIds:[cue.id,pickle.id], artifact,
      unavailable: {Vooy:"미응답" as const, ...(draft ? {Instinct:"연결 장애" as const} : {})},
    };
    roundId = openScopedFinal(current, sourceId, scope, ["Hub 공동 증거 · 실제 회신 전문 Notion 대조", ...proof].join("\n")).id;
  });
  startProjectEngine(dir);
  return roundId;
}

export function controlRun(
  dir: string,
  id: string,
  action: string,
  stepId?: string,
  answer?: string,
) {
  change(dir, id, (r, all) => {
    if(r.council && action==="propose-workflow"){
      proposeRevisionWorkflow(r,JSON.parse(answer||"null"));return;
    }
    if (r.council && action === "propose-plan-change") {
      proposePlanAmendment(r, answer || "");
      interruptFor(dir, all, r);
      resumePausedClock(r);
      resumeContext(dir,r);
      r.paused = false;
      return;
    }
    if (r.council && action === "share-notion-evidence") {
      if (!r.council.sharedEvidenceAfter) {
        const anchor = r.council.rounds.find(round => round.id === stepId);
        if (!anchor || anchor !== r.council.rounds.at(-1)) throw Error("현재 회차를 기준으로 이후 투표에 적용할 수 있습니다.");
        r.council.sharedEvidenceAfter = anchor.id;
        (r.events ??= []).push({ at: new Date().toISOString(), text: "이후 투표는 Hub의 Notion 원문 대조를 공동 증거로 사용합니다." });
      }
      return;
    }
    if (action === "resume-council") {
      resumeContestCouncil(r);
      return;
    }
    if(action==="retry-code"){
      if(!r.council?.allowCode || r.council.code?.state!=="attention")throw Error("중단된 개발 작업만 다시 실행할 수 있습니다.");
      (r.events??=[]).push({at:new Date().toISOString(),text:"로컬 개발 재시도 · 이전 작업 "+r.council.code.id});
      r.council.code={id:randomUUID(),state:"queued"};return;
    }
    if(r.council && action==="accept")throw Error("서비스의 실제 회신만 집계합니다.");
    if(r.council && action==="extend"){extendMeeting(r);interruptFor(dir,all,r);return;}
    if(r.council && action==="evidence" && answer?.trim()){
      reopenMeeting(r,answer,stepId);interruptFor(dir,all,r);return;
    }
    if (action === "pause") {
      pauseContext(dir,r);
      if (!r.paused)
        (r.events ??= []).push({
          at: new Date().toISOString(),
          text: "오너가 일시정지",
        });
      r.paused = true;
      return;
    }
    if (action === "resume") {
      interruptFor(dir, all, r);
      resumePausedClock(r);
      resumeContext(dir, r);
      const wasPaused = r.paused;
      r.paused = false;
      if (wasPaused) {
        (r.events ??= []).push({
          at: new Date().toISOString(),
          text: "오너가 재개",
        });
        const drafts = androidJobs(dir).filter(job =>
          job.state === "prepared" && job.origin?.runId === r.id);
        for (const step of activeSteps(r)) {
          if (step.status !== "attention") continue;
          const draft = drafts.find(job =>
            job.origin?.stepId === step.id && job.role === step.role &&
            (job.id === step.androidJobId || step.androidContextIds?.includes(job.id)));
          if (draft) {
            step.status = "waiting";
            step.nextCheck = 0;
            step.detail = "저장된 실제 앱 초안에서 이어갑니다.";
          }
        }
      }
      return;
    }
    const s = activeSteps(r).find((s) => s.id === stepId);
    if (!s) throw new Error("현재 단계를 다시 확인하세요.");
    if (action === "continue-instinct-mail") {
      if (s.instinctMailFallback) return;
      if (s.status !== "attention" || s.detail !== egoExistingDraft || browserConfig(dir).paused ||
          !canContinueTeamInstinctByMail(r, s, browserJobs(dir), all))
        throw Error("미발송으로 확인된 같은 Instinct 요청만 기존 메일 경로로 이어갈 수 있습니다.");
      const detail = "기존 WhatsApp 초안 보존 · 같은 요청 번호로 Instinct Gmail 전달";
      Object.assign(s, {instinctMailFallback: true, status: "waiting", nextCheck: 0, detail});
      (r.events ??= []).push({at: new Date().toISOString(), stepId: s.id, role: s.role, text: detail});
      return;
    }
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
  hubProjectEngine?: {
    timer: NodeJS.Timeout;
    busy: Set<string>;
    startedAt: number;
    lastSuccessfulTick?: number;
    failedTicks: number;
    lastTickMs?:number;
    maxTickMs?:number;
    lastTickPhases?:Record<string,number>;
  };
};
export function projectEngineHealth(now = Date.now()) {
  const engine = runtime.hubProjectEngine;
  if (!engine) return { state: "stopped" };
  const tick = engine.lastSuccessfulTick;
  return {
    state: tick && now - tick < 30000 ? "running" : "stale",
    startedAt: new Date(engine.startedAt).toISOString(),
    lastSuccessfulTick: tick ? new Date(tick).toISOString() : null,
    failedTicks: engine.failedTicks,
    busyJobs: engine.busy.size,
    lastTickMs:engine.lastTickMs,
    maxTickMs:engine.maxTickMs,
    lastTickPhases:engine.lastTickPhases,
  };
}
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
  const replyChannel = pokeReplyChannel(step);
  const privateVote = replyChannel === "telegram";
  const pageId = step.pokeNotionPageId || getConfig().roundtableId ||
    readLocalJson<{ pageId?: string }>(join(dir, "service-control.json"), {}).pageId || "";
  if (replyChannel === "notion" && !pageId) {
    updateStep(dir, run.id, step.id, { status: "attention", detail: "이 장치의 Notion 결과 페이지를 먼저 연결하세요." });
    return;
  }
  if (!step.pokeDelivery) {
    const started = new Date().toISOString();
    // Persist the attempt first. A lost acknowledgement must not repeat the external action.
    updateStep(dir, run.id, step.id, {
      status: "working",
      started,
      pokeDelivery: "sending",
      pokeReplyChannel:replyChannel,
      ...(replyChannel==="notion"?{pokeNotionPageId:pageId}:{}),
      ...(replyChannel==="notion"||privateVote?{pokeRequestId:step.pokeRequestId||step.id}:{}),
      detail: "Poke API 전송 중",
    });
    const instructions = [
      "autoss 팀 대화의 Poke 발언 요청입니다.",
      run.council?.sharedEvidenceAfter && !privateVote ? "회신을 쓸 라운드테이블과 Hub가 회신을 보관하는 지정 운영 페이지는 용도가 다릅니다. 운영 페이지 주소와 대조 결과는 공동 증거에 있습니다. 아래 회의 자료는 Hub가 실제로 수신한 본문입니다. 회신용 라운드테이블 검색만으로 동료의 수신 여부를 판단하지 마세요." : "",
      makeHandoff(run, index),
      step.feedback?"Owner explanation for this same project step:\n"+step.feedback:"",
      ...(privateVote ? [
        "기존 Poke 1:1 Telegram 대화에 비공개로 회신해 주세요. 공유 Notion·그룹·메일에는 표를 올리지 마세요. 회차가 닫히면 Hub가 보관합니다.",
        "[FROM:Poke]\nAH-DONE " + step.id + " Poke\nrequest_id: " + (step.pokeRequestId || step.id) + "\n(이 안건에 대한 본인의 실제 표와 근거)\nAH-END",
      ] : replyChannel==="notion" ? pokeNotionInstructions(step,run.project,pageId) : ["결과를 Telegram에 남겨 주세요.",
      ...(TEAM_GMAIL ? ["연결된 팀 Gmail을 사용할 수 있으면 같은 결과를 팀 계정 " +
        TEAM_GMAIL + "에서 그 계정 자신에게 아래 제목과 본문 형식으로도 보내 주세요.", "제목 " + subject] : []),
      "[FROM:Poke]\nAH-DONE " + step.id + " Poke\n(실제 발언과 근거)\nAH-END"]),
    ];
    const requestBody=instructions.join("\n\n");
    updateStep(dir,run.id,step.id,{requestBody});
    const response = await sendPokeMessage(requestBody,()=>contextMaySend(dir,run.id,step.id));
    if(!contextMaySend(dir,run.id,step.id)&&!response.ok&&response.status===409){
      updateStep(dir,run.id,step.id,{status:"pending",pokeDelivery:undefined,nextCheck:0,detail:"대화 전환으로 발송 보관"});
      return;
    }
    if (response.ok) {
      updateStep(dir, run.id, step.id, {
        status: "waiting",
        pokeDelivery: "accepted",
        detail: privateVote ? "Poke API 접수 · 개인 Telegram 투표 회신 대기" :
          replyChannel==="notion"?"Poke API 접수 · Notion 결과 또는 Telegram 완료 회신 대기":"Poke API 접수 · Telegram 또는 팀 메일 답장 대기",
        nextCheck: Date.now() + (replyChannel==="mail"?30000:4000),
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
        quotaRetryAt: response.retryAt,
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
  if(privateVote){
    updateStep(dir,run.id,step.id,{status:"waiting",detail:"같은 요청 ID의 개인 Telegram 투표 회신 대기",nextCheck:Date.now()+5000});
    return;
  }
  if(replyChannel==="notion") {
    try {
      const reply=await readPokeNotionReply(pageId,step.id,step.started!,step.pokeRequestId||step.id,run.project);
      if(reply&&"question" in reply){updateStep(dir,run.id,step.id,{status:"attention",notionReply:reply.notionReply,nativeReply:reply.notionReply.body,detail:"실제 Poke 확인 요청 · "+reply.question.slice(0,180)});return;}
      if(reply&&"result" in reply){
        if(quotaNotice(reply.result)){updateStep(dir,run.id,step.id,{status:"attention",quota:true,notionReply:reply.notionReply,nativeReply:reply.notionReply.body,detail:"실제 Poke Notion 회신에서 사용량 제한을 확인했습니다."});return;}
        updateStep(dir,run.id,step.id,{...reply,status:"done",quota:false,finished:reply.notionReply.at,detail:"Poke API 요청과 일치하는 Notion 완료 기록 확인"});return;
      }
      updateStep(dir,run.id,step.id,{status:"waiting",detail:"Poke API 접수 · 같은 요청 ID의 Notion 완료 기록 대기",nextCheck:Date.now()+4000});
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
  const browser = s.instinctMailFallback ? instinctBrowserJob(run, s, browserJobs(dir)) : undefined;
  if (browser) {
    const reply = browserReplyPatch(run, s, browser);
    if (reply?.status === "done") { updateStep(dir, run.id, s.id, reply); return; }
    if (!s.threadId && (!delivery || delivery.state === "failed") && browser.outgoing && !browser.providerPending) {
      updateStep(dir, run.id, s.id, { instinctMailFallback: undefined, browserSentAt: browser.outgoing.at, status: "waiting", nextCheck: 0,
        detail: "기존 WhatsApp 전송이 확인돼 같은 회신을 기다립니다." });
      return;
    }
  }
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
    if (s.instinctMailFallback && s.browserJobId && !browser) throw Error("원래 Instinct 요청을 확인할 수 없습니다.");
    const body = delivery?.body ?? (browser ? [
      "WhatsApp에서 발송을 확인하지 못한 기존 비공개 요청을 이메일로 전달합니다. 같은 요청 번호에는 한 번만 답해 주세요. 이미 답했다면 기존 답변을 유지해 주세요.",
      browser.body,
      "이 이메일 스레드에 완료 형식으로 직접 회신해 주세요. 다른 서비스에 비공개 답변을 공유하지 마세요.",
    ].join("\n\n") : makeHandoff(run, i) + "\n\n" + instruction);
    const sent = await deliver(
      dir,
      s.id,
      s.role,
      body,
      run.title + " · " + s.role + " 인계",
      undefined,
      s.instinctMailFallback ? () => {
        const runs = readRuns(dir);
        const current = runs.find(item => item.id === run.id);
        const step = current?.stages.find(item => item.id === s.id);
        if (!current || current.paused || current.suspension || !step?.instinctMailFallback ||
            step.status === "done" || contestDeadline(current.contest) <= Date.now() || browserConfig(dir).paused) return false;
        if (!current.council) return canContinueTeamInstinctByMail(current, step, browserJobs(dir), runs);
        if (current.council.state !== "active" || current.council.rounds.at(-1)?.id !== s.roundId) return false;
        if (!step.browserJobId) return canCarryInstinctMail(current,{ ...step, status:"pending", instinctMailFallback:false },runs);
        const job = instinctBrowserJob(current, step, browserJobs(dir));
        if (unsentInstinctDraft(job))
          return current.council.rounds.at(-1)!.deadline > Date.now() && verifiedInstinctMail(runs);
        return !!job?.providerPending && !job.outgoing && !job.reply;
      } : undefined,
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
    if (sent.detail === deferredMail) {
      updateStep(dir, run.id, s.id, { status: "waiting", detail: sent.detail, nextCheck: Date.now() + 3000 });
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
  const sameThread = projectMailReply(messages, s, recipient, delivery?.messageId);
  const detached = !sameThread.result && s.instinctMailFallback && delivery
    ? detachedMailReply(s, recipient, await readDetachedInstinctMail(delivery).catch(() => []))
    : undefined;
  const records = [...messages, ...(detached?.messages ?? [])].filter((m) => m.bodyAvailable);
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
  const reply = detached?.reply ?? sameThread;
  if (reply.result) {
    updateStep(dir, run.id, s.id, {
      replies,
      mailReplyThreadId: detached?.threadId,
      quota: false,
      result: reply.result,
      status: "done",
      finished: reply.at,
      detail: detached ? "Instinct의 별도 Gmail 스레드에서 같은 요청 번호 완료 회신 확인"
        : reply.shared ? "팀 공유 계정의 완료 회신 확인" : "Gmail 완료 회신 확인",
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
  if (process.env.AGENT_HUB_OFFLINE_PREVIEW === "1") return;
  startAgentMessageRuntime(dir);
  startBrokerRuntime(dir);
  if (runtime.hubProjectEngine) return;
  startBrowserBridge(dir);
  startAndroidSync(dir);
  startEgoBridge(dir);
  startCueWebhookBridge(dir);
  startMessengerSync(dir);
  const busy = new Set<string>();
  const codeChecks=new Map<string,number>();
  const proofChecks = new Map<string,number>();
  let nextNotes=0;
  let nextActivity=0;
  let nextContextCheck=0;
  let nextHeldReceiptCheck=0;
  let nextHeldAndroidCheck=0;
  const heldAndroidChecks = new Map<string, number>();
  let nextContestCheck=0, checkingContests=false;
  const evidenceDispatchExists = (run: ProjectRun, round?: Meeting) => {
    if (!round) return false;
    const steps = new Set(run.stages.filter(step => step.roundId === round.id).map(step => step.id));
    return androidJobs(dir).some(job => job.origin?.runId === run.id && !!job.origin.stepId && steps.has(job.origin.stepId)) ||
      browserJobs(dir).some(job => job.origin.runId === run.id && steps.has(job.origin.stepId)) ||
      cueWebhookJobs(dir).some(job => job.origin.runId === run.id && steps.has(job.origin.stepId));
  };
  function androidReserved(runs: ProjectRun[], role: ActiveRole, now: number) {
    const serial = androidDeviceConfig(dir,role).serial;
    return runs.some(run => contestDeadline(run.contest) > now && activeSteps(run).some(step =>
      usesNativeProjectStep(run,step) && !step.quota && step.status !== "attention" &&
      androidDeviceConfig(dir,step.role).serial === serial));
  }
  function checkHeldAndroid(runs: ProjectRun[], now: number) {
    if (now < nextHeldAndroidCheck || !androidSyncEnabled(dir)) return;
    nextHeldAndroidCheck = now + 15_000;
    const due = heldAndroidReceipts(runs, androidJobs(dir), heldAndroidChecks, now);
    for (const { run, step, job } of due) {
      const config = androidDeviceConfig(dir, step.role);
      const key = "android:held-reply:" + config.serial;
      if (!config.serial || busy.has(key) || !managedAndroidReady(config.serial, config.runtime ?? "app-player") ||
          androidBusy(dir, step.role) || androidReserved(runs, step.role, now)) continue;
      const end = Date.now() + androidReplyInspectionBudget(step.role);
      const mayRead = () => {
        const at = Date.now();
        if (at >= end || !androidSyncEnabled(dir)) return false;
        const current = readRuns(dir);
        const savedRun = current.find(item => item.id === run.id);
        const savedStep = savedRun?.stages.find(item => item.id === step.id);
        return !!savedRun && !!savedStep && canReadHeldAndroidReceipt(savedRun, savedStep, job, at) &&
          !androidReserved(current, step.role, at);
      };
      heldAndroidChecks.set(job.id, now);
      busy.add(key);
      // The regular receipt reconciler advances only after a complete match.
      void androidLock(() => readAndroidReply(dir, job.id, true, false, mayRead), { dir, role: step.role })
        .catch(() => {}).finally(() => busy.delete(key));
    }
  }
  function recoverProviderQuotas(run: ProjectRun, now: number) {
    const round = run.council?.rounds.at(-1);
    if (!round || (run.council?.state !== "active" && !transportHeldRound(run, now))) return false;
    let changed = false;
    for (const step of roundSteps(run, round)) {
      if (!step.quota || step.quotaRetried || busy.has(step.id)) continue;
      if (step.role === "Poke" && pokeReady() && step.pokeDelivery === "rejected" && step.quotaRetryAt !== undefined &&
          retryConfirmedQuota(run, step, step.quotaRetryAt, now)) {
        step.pokeDelivery = undefined;
        step.pokeRequestId = randomUUID();
        changed = true;
      } else if (step.role === "Cue" && step.cueWebhookJobId) {
        const job = cueWebhookJobs(dir).find(job => job.id === step.cueWebhookJobId &&
          job.origin.runId === run.id && job.origin.stepId === step.id && job.state === "attention" && job.responseStatus === 429);
        const config = cueWebhookConfig(dir);
        if (job?.sentAt && config?.useWebhook && !config.paused && config.id === job.connectionId &&
            retryConfirmedQuota(run, step, job.retryAt ?? quotaRetryAt(null, Date.parse(job.sentAt)), now)) {
          retryCueWebhook(step, dir);
          changed = true;
        }
      }
    }
    return changed;
  }
  function continuityReady(role: ActiveRole) {
    if (role === "Poke") return pokeReady();
    if (role === "Dot" || role === "Instinct") {
      const status = browserStatus(dir);
      return browserConfigured(dir, role) && !status.paused && status.connected && !!status.roles[role]?.ready;
    }
    const config = androidDeviceConfig(dir, role), app = config.apps[role];
    return androidSyncEnabled(dir) && !!(config.serial && app?.input && app.send && app.response);
  }
  let tickPhases:Record<string,number>={};
  function tick() {
    tickPhases={};let phaseAt=performance.now();
    const phase=(name:string)=>{const now=performance.now();tickPhases[name]=Math.round((now-phaseAt)*100)/100;phaseAt=now;};
    if(!checkingContests && Date.now()>=nextContestCheck) {
      checkingContests=true;
      nextContestCheck=Date.now()+60000;
      void contestTick(dir,(id,title,brief,roles,job)=>{
        createRun(dir,id,"kirio-contest",brief,"connected",roles,job.kind==="entry"?{track:"contest",continuous:false,allowCode:true}:undefined,"project",{title,job});
      }).catch(e=>editDesk(dir,s=>{s.issue=(e as Error).message;})).finally(()=>{checkingContests=false;});
    }
    if(Date.now()>=nextContextCheck){nextContextCheck=Date.now()+3000;releaseCompletedContexts(dir);}
    if(Date.now()>=nextActivity){
      nextActivity=Date.now()+15000;
      void syncActivityNotes(dir);
    }
    if(Date.now()>=nextNotes){
      nextNotes=Date.now()+60000;
      const report = operationsReview(dir, collectActivity(dir));
      if (!gatewayConfig(dir)) void syncHostedSnapshot(dir, report).catch(() => {});
      void Promise.allSettled([syncProjectServiceNotes(dir), syncAndroidNotes(dir), syncActivityNotes(dir)]);
    }
    phase("maintenance");
    const runs = readRuns(dir);
    phase("read-projects");
    const claimed = new Set<string>();
    const now = Date.now();
    const late = now >= nextHeldReceiptCheck ? reconcileHeldContestReceipts(dir, runs, now) : undefined;
    if (late) nextHeldReceiptCheck = now + 15_000;
    const initialSlots = 3 - runs.filter(run => run.contest?.kind === "entry" && !run.paused && !run.suspension &&
      run.council?.state === "active" && Date.parse(run.contest.deadline || "") > now).length;
    let slots = initialSlots;
    for (const run of [...runs].sort((a,b) =>
      contestRunPriority(a,now)-contestRunPriority(b,now) ||
      (a.contest?.latestStart ?? Infinity)-(b.contest?.latestStart ?? Infinity))) {
      if (slots <= 0) break;
      if (startContestProduction(run, now)) slots--;
    }
    const heldRuns = late && TEAM_GMAIL && INSTINCT_EMAIL && !browserConfig(dir).paused
      ? runs.filter(run => transportHeldContestRound(run, now)) : [];
    const browserForFallback = heldRuns.length ? browserJobs(dir) : [];
    const fallback = heldRuns.map(run => resumeHeldInstinctVote(run, browserForFallback, now)).some(Boolean);
    // Recover before scheduling so all roles see the same active contest order.
    const recovered = runs.map(run => recoverContestRound(run, now)).some(Boolean);
    const browserPoke = browserPokePrivateState(dir, now);
    const privateChannelReady = egoPokePrivateReady(dir, now) || browserPoke.ready;
    const routeChanged = runs.map(run => selectPrivatePokeBallot(run,
      (privateChannelReady || browserPoke.configured) && contestDeadline(run.contest) > now)).some(Boolean);
    let continuityChanged = false;
    if (late) {
      const support = runs.flatMap(run => activeContinuitySteps(run, now));
      const failedBeforeSend = new Set(browserJobs(dir).filter(job => job.driver === "ego" &&
        job.state === "attention" && job.detail === egoExistingDraft && !job.outgoing && !job.providerPending && !job.reply)
        .flatMap(job => {
          const run = runs.find(run => run.id === job.origin.runId);
          const step = run?.stages.find(step => step.id === job.origin.stepId && step.role === job.role);
          return step?.continuity && step.browserJobId === job.id && step.status === "attention" ? [step.id] : [];
        }));
      const reserved = new Set(support.map(step => step.role));
      let slotsForSupport = 2 - support.length;
      const continuityOrder = [...runs].sort((a, b) =>
        Number(Boolean(b.council?.internalDraft)) - Number(Boolean(a.council?.internalDraft)) ||
        contestRunPriority(a, now) - contestRunPriority(b, now));
      for (const run of continuityOrder) {
        const previous = run.stages.length;
        if (recoverContinuity(run, runs, role => slotsForSupport > 0 && !reserved.has(role) && continuityReady(role), now, failedBeforeSend)) continuityChanged = true;
        if (run.stages.length > previous) {
          reserved.add(run.stages.at(-1)!.role);
          slotsForSupport--;
        }
        if (recoverProviderQuotas(run, now)) continuityChanged = true;
      }
    }
    if (slots !== initialSlots || fallback || recovered || routeChanged || continuityChanged || late?.received || late?.advanced || late?.draftCleared) writeTeamJson(dir, file, runs);
    if (late?.received) void Promise.allSettled([syncProjectServiceNotes(dir), syncAndroidNotes(dir)]);
    const ordered = [...runs].sort((a,b)=>Number(!!a.contest)-Number(!!b.contest) ||
      (a.contest && b.contest ? contestDispatchRank(a.contest,a.council?.rounds.at(-1))-contestDispatchRank(b.contest,b.council?.rounds.at(-1)) ||
        contestRunPriority(a,now)-contestRunPriority(b,now) ||
        (a.contest.latestStart ?? Date.parse(a.contest.deadline||a.at))-(b.contest.latestStart ?? Date.parse(b.contest.deadline||b.at)) : 0));
    phase("reconcile");
    for (const run of ordered) {
      if (run.paused || run.suspension || (contestDeadline(run.contest)<=now && !run.stages.some(s=>s.started&&["waiting","working"].includes(s.status)))) continue;
      if (run.council?.state === "complete" && run.council.sharedEvidenceAfter) {
        const finalId = run.council.rounds.at(-1)!.id;
        const key = "archive:" + finalId;
        if ((run.council.archiveProof?.voteId !== finalId || !run.council.archiveProof.complete) &&
            !busy.has(key) && (proofChecks.get(key) || 0) <= Date.now()) {
          busy.add(key);
          proofChecks.set(key, Date.now() + 60000);
          void verifyCouncilArchive(dir, run).then(proof => {
            if (proof) change(dir, run.id, r => {
              if (r.council?.state === "complete" && r.council.rounds.at(-1)?.id === finalId) r.council.archiveProof = proof;
            });
            if (proof?.complete) proofChecks.delete(key);
          }).catch(() => {}).finally(() => busy.delete(key));
        }
        continue;
      }
      if (run.council?.code && run.council.code.state!=="done"){
        const job=run.council.code;
        if(busy.has(job.id))continue;
        if(job.state==="running"){change(dir,run.id,r=>{r.council!.code!.state="attention";r.council!.code!.result="중단된 로컬 개발 · 작업 폴더 확인 필요";});continue;}
        if(job.state==="attention" || (codeChecks.get(job.id)||0)>Date.now())continue;
        busy.add(job.id);
        void (async()=>{
          const connection=await checkCodex();
          if(!connection.ready||!connection.executable){codeChecks.set(job.id,connection.retryAt||Date.now()+300000);change(dir,run.id,r=>{r.council!.code!.result=connection.detail;});return;}
          const current=readRuns(dir).find(r=>r.id===run.id);
          if(!current || current.paused || current.council?.code?.id!==job.id)return;
          change(dir,run.id,r=>{r.council!.code!.state="running";});
          const {result,files}=await develop(connection.executable,dir,run,job.id,run.council!.rounds.at(-1)!.material);
          change(dir,run.id,r=>{r.council!.code={...job,state:"done",result,files};r.council!.rounds.at(-1)!.material+="\nCodex 개발 결과\n"+result;});
        })().catch(e=>change(dir,run.id,r=>{r.council!.code={...job,state:"attention",result:String(e.message).slice(0,300)};})).finally(()=>busy.delete(job.id));
        continue;
      }
      const pendingRound=run.council?.rounds.at(-1);
      // A competing project may briefly need the same agent. The production
      // rounds still have to advance on time using the replies received.
      const waitingForRole=run.contest?.kind==="entry" && pendingRound && !pendingRound.production && !pendingRound.scopedFinal && run.council?.state==="active" && pendingRound.deadline<=Date.now() && Date.parse(run.contest.deadline!)>Date.now() && activeSteps(run).some(s=>!contestCanStart(run,s,ordered,claimed));
      if(waitingForRole)pendingRound.deadline=Math.min(Date.parse(run.contest!.deadline!),Date.now()+60000);
      const finalServiceBusy = pendingRound?.production && pendingRound.agenda === "finalVote" &&
        run.stages.some(step => step.roundId === pendingRound.id && busy.has(step.id));
      if (run.council && ((!finalServiceBusy && advanceCouncil(run)) || waitingForRole)) {
        const current=readRuns(dir), index=current.findIndex(r=>r.id===run.id);
        if(index>=0){current[index]=run;writeTeamJson(dir,file,current);}
      }
      const review=run.council?.rounds.at(-1);
      const draftingCue = run.mode === "connected" && review?.agenda === "evidence" && !review.closed &&
        (run.council?.state === "active" || transportHeldContestRound(run, now))
        ? roundSteps(run, review).find(step => step.role === "Cue" && step.status === "waiting" &&
          step.androidJobId && step.notionReviewDraft?.jobId !== step.androidJobId)
        : undefined;
      if (draftingCue && review) {
        const key = "notion-review-draft:" + draftingCue.androidJobId;
        if (!busy.has(key) && (proofChecks.get(key) || 0) <= now) {
          busy.add(key);
          proofChecks.set(key, now + 4 * 60_000);
          void readNotionReviewDraft(dir, run, draftingCue).then(draft => {
            if (!draft) return;
            change(dir, run.id, current => {
              const matching = current.stages.find(step => step.id === draftingCue.id);
              if (!current.paused && !current.suspension && current.council?.rounds.at(-1)?.id === review.id &&
                  matching?.status === "waiting" && matching.androidJobId === draft.jobId) matching.notionReviewDraft = draft;
            });
            proofChecks.delete(key);
          }).catch(() => {}).finally(() => busy.delete(key));
        }
      }
      const formatRecovery = ballotFormatRecoveryTarget(run);
      if (formatRecovery && !evidenceDispatchExists(run, formatRecovery.unstartedEvidence)) {
        const key="ballot-format:"+formatRecovery.round.id;
        if(!busy.has(key)&&(proofChecks.get(key)||0)<=Date.now()){
          busy.add(key);proofChecks.set(key,Date.now()+30000);
          void (async()=>{await syncActivityNotes(dir);const report=await notionMeetingEvidence(dir,run,formatRecovery.round);
            if(allNotionBodiesMatch(report))change(dir,run.id,r=>{
              const current = ballotFormatRecoveryTarget(r);
              if (!r.paused && !r.suspension && current?.round.id === formatRecovery.round.id &&
                  r.council?.rounds.at(-1)?.id === review?.id &&
                  !evidenceDispatchExists(r, current.unstartedEvidence)) reconcileBallotFormat(r, report);
            });
          })().catch(()=>{}).finally(()=>busy.delete(key));
        }
        continue;
      }
      if (run.council?.state === "hold" && run.council.sharedEvidenceAfter && review?.closed &&
          review.agenda === "evidence" && review.notionEvidence && !allNotionBodiesMatch(review.notionEvidence)) {
        const key = "new-proof:" + review.id;
        if (!busy.has(key) && (proofChecks.get(key) || 0) <= Date.now()) {
          busy.add(key);
          proofChecks.set(key, Date.now() + 60000);
          void (async () => {
            await Promise.allSettled([syncProjectServiceNotes(dir), syncAndroidNotes(dir)]);
            const report = await notionRoundEvidence(dir, run, review);
            if (!allNotionBodiesMatch(report)) return;
            change(dir, run.id, r => {
              if (r.paused || r.council?.state !== "hold" || r.council.rounds.at(-1)?.id !== review.id) return;
              reopenMeeting(r, "기존 검토 때 저장을 확인하지 못한 실제 회신 6건을 Hub가 지정 Notion 원본에서 다시 대조했습니다. 아래 신규 조회를 공동 증거로 사용하고, 이번 회차의 보류 사유가 해소됐는지 독립적으로 VERIFIED: 뒤에 답하세요. 각자의 로그인은 요구하지 않습니다. 대상 회차 " + review.id, review.id);
              const next = r.council.rounds.at(-1)!;
              next.notionEvidence = report;
              next.material += "\n\n" + report;
            });
            proofChecks.delete(key);
          })().catch(() => {}).finally(() => busy.delete(key));
        }
        continue;
      }
      const waitForRecords = !!(review && sharedProofWaiting(run, review, Date.now()));
      const legacyEvidence = review?.agenda === "evidence" && run.council?.state === "active" &&
        !sharesNotionEvidence(run.council, review) && !review.notionEvidence &&
        roundSteps(run, review).every(step => step.status === "pending");
      if (review && (waitForRecords || legacyEvidence)) {
        if(!busy.has(review.id) && (proofChecks.get(review.id) || 0) <= Date.now()){
          busy.add(review.id);
          void (async () => {
            if (waitForRecords) await Promise.allSettled([syncAndroidNotes(dir), syncProjectServiceNotes(dir)]);
            return notionRoundEvidence(dir,run,review);
          })()
            .catch(()=>"현재 Notion 원본을 읽을 수 없어 이 회차의 기록 검증은 미확인입니다.")
            .then(report=>change(dir,run.id,r=>{
              const open=r.council?.rounds.at(-1);
              if (open?.id !== review.id || open.closed || r.paused || r.suspension) return;
              if (waitForRecords) {
                const now = Date.now();
                if (!sharedProofWaiting(r, open, now)) return;
                if (allNotionBodiesMatch(report) && !evidenceDispatchExists(r, open) &&
                    applySharedNotionProof(r, open, report, now)) {
                  proofChecks.delete(review.id);
                  return;
                }
                open.evidenceCheck = report;
                proofChecks.set(review.id, now + 30_000);
                return;
              }
              proofChecks.delete(review.id);
              delete open.evidenceCheck;
              open.notionEvidence=report;
              open.material+="\n\n"+report;
            }))
            .catch(()=>{}).finally(()=>busy.delete(review.id));
        }
        continue;
      }
      // A native reply poll can hold the shared device for an entire tick. Give
      // unsent peers a chance to submit before polling the first role again.
      const held = transportHeldContestRound(run, now);
      const inFlightMail = held && roundSteps(run, held).find(step => step.instinctMailFallback && step.status === "waiting" &&
        (step.threadId || deliveries(dir).some(delivery => delivery.id === step.id && delivery.state !== "failed")));
      const runnable = (inFlightMail ? [inFlightMail, ...activeSteps(run, now)] : activeSteps(run, now)).sort((left, right) =>
        Number(Boolean(left.continuity)) - Number(Boolean(right.continuity)) ||
        Number(right.status === "pending") - Number(left.status === "pending") ||
        (left.nextCheck ?? 0) - (right.nextCheck ?? 0));
      for (const s of runnable) {
        if (s.quota && run.council) continue;
        if (!contestCanStart(run,s,ordered,claimed)) continue;
        if (s.role==="Poke" && s.pokeReplyChannel==="telegram" && !s.pokeDelivery &&
            browserPoke.configured && !privateChannelReady) continue;
        if (busy.has(s.id)) {claimed.add(s.role); continue;}
        if ((s.nextCheck ?? 0) > Date.now()) continue;
        const i = run.stages.indexOf(s);
        const draftRecovered = s.status === "attention" && s.role === "Dot" &&
          (s.detail === egoDraftMismatch || s.detail === browserPhaseMismatch || s.detail === egoExistingDraft) &&
          !!s.browserJobId && browserJobs(dir).some(job => job.id === s.browserJobId && job.driver === "ego" && job.state !== "attention");
        const instinctDraftFallback = s.role === "Instinct" && s.detail === egoExistingDraft && !browserConfig(dir).paused &&
          canUseMailForInstinctDraft(run, s, browserJobs(dir), runs, now);
        const desktopCue=usesCueDesktopProjectStep(dir,run,s);
        const native = !desktopCue&&usesNativeProjectStep(run,s);
        const canRecoverNative = s.status === "attention" && native && s.detail?.endsWith(androidForegroundChanged) &&
          recoverableAndroidForeground(run,s,androidJobs(dir));
        if (s.status === "attention" && !desktopCue && !draftRecovered && !canRecoverNative && !instinctDraftFallback) continue;
        // Each physical device is serial. Other devices can advance independently.
        if (native && androidBusy(dir,s.role)) continue;
        claimed.add(s.role);
        busy.add(s.id);
        void (async () => {
          try {
            if (instinctDraftFallback) {
              const patch = {instinctMailFallback:true, status:"waiting" as const, nextCheck:0,
                detail:"기존 WhatsApp 초안 보존 · 같은 요청 번호로 Instinct Gmail 전달"};
              updateStep(dir,run.id,s.id,patch);
              Object.assign(s,patch);
            } else if (canCarryInstinctMail(run,s,runs)) {
              const status = browserStatus(dir);
              if (!status.paused && (!status.connected || !status.roles.Instinct?.ready)) {
                updateStep(dir,run.id,s.id,{instinctMailFallback:true});
                s.instinctMailFallback = true;
              }
            }
            if (run.mode === "codex") localStep(dir, run, i);
            else if(desktopCue)updateStep(dir,run.id,s.id,cueDesktopProjectStep(dir,run,i));
            else if (usesCueWebhookStep(run,s))updateStep(dir,run.id,s.id,cueWebhookProjectStep(dir,run,i));
            else if(usesBrowserProjectStep(dir,run,s))updateStep(dir,run.id,s.id,browserProjectStep(dir,run,i));
            else if (native)
              updateStep(dir, run.id, s.id, await androidProjectStep(dir, run, i));
            else if (run.mode === "connected" && s.role === "Poke")
              await pokeStep(dir, run, i);
            else await mailStep(dir, run, i);
          } catch (e) {
            const detail = e instanceof Error ? e.message : "연결 확인 필요";
            if (e instanceof ContextSendDeferred) {
              updateStep(dir, run.id, s.id, {
                detail,
                status: "waiting",
                nextCheck: Date.now() + 3000,
              });
              return;
            }
            if (native) {
              const jobs=androidJobs(dir), job = jobs.find(j => j.id === (s.androidJobId || s.id)) || jobs.filter(j=>s.androidContextIds?.includes(j.id)).at(-1);
              const delay = canRecoverNative ? 60_000 : 15_000;
              updateStep(dir, run.id, s.id, { transport: "android", detail, status: job && nativeCanContinue(job) ? "waiting" : "attention", nextCheck: Date.now() + delay });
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
    phase("schedule");
    checkHeldAndroid(ordered,now);
    phase("held-replies");
  }
  const engine = { startedAt: Date.now(), failedTicks: 0, busy, lastSuccessfulTick: undefined as number | undefined,
    lastTickMs:0,maxTickMs:0,lastTickPhases:{} as Record<string,number> };
  function runTick() {
    const start=performance.now();
    try {
      tick();
      engineState.lastSuccessfulTick = Date.now();
      engineState.failedTicks = 0;
    } catch {
      engineState.failedTicks++;
    }finally{
      engineState.lastTickMs=Math.round((performance.now()-start)*100)/100;
      engineState.maxTickMs=Math.max(engineState.maxTickMs,engineState.lastTickMs);
      engineState.lastTickPhases=tickPhases;
      // Rest after completion. setInterval catches up under load and can keep
      // the same event loop busy while HTTP requests are waiting to run.
      engineState.timer = setTimeout(runTick, 1000);
      engineState.timer.unref();
    }
  }
  const timer = setTimeout(runTick, 0);
  timer.unref();
  const engineState = { ...engine, timer };
  runtime.hubProjectEngine = engineState;
  startTelegramHub(dir,(id,role,brief)=>{
    createRun(dir,id,"hub",brief,"connected",role==="Team"?members:[role],undefined,role==="Team"?"project":"personal",undefined,role==="Team");
  },(id,action,answer,stepId)=>{
    if(action==="followup"){
      const run=readRuns(dir).find(r=>r.id===id);
      if(!run?.contest||!stepId)throw Error("공모전 후속 요청을 확인하세요.");
      addTurn(dir,id,stepId,run.brief+"\n\n사용자의 추가 결정\n"+answer+"\n이전 접수 이력을 먼저 확인하고 같은 제출을 중복 실행하지 마세요.",run.contest.kind==="submission"?["Pickle"]:["Instinct"]);
    }else controlRun(dir,id,action,stepId,answer);
  });
}
