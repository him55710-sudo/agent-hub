import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const minute = 60_000;
const day = 24 * 60 * minute;
const maxGap = 4 * minute;
const roles = ["Cue", "Pickle", "Vooy", "Dot", "Instinct", "Poke"];
const routeStates = new Set(["ready", "unconfigured", "paused", "unavailable", "limited", "unobserved"]);
const dayFile = at => new Date(at).toISOString().slice(0, 10) + ".jsonl";
const reports = root => join(root, "ops", "reports");

function readText(path) {
  try { return readFileSync(path, "utf8").replace(/^\uFEFF/, ""); }
  catch (error) { if (error.code !== "ENOENT") throw error; return ""; }
}

function transportStates(source) {
  if (!source || typeof source !== "object") return;
  const states = roles.flatMap(role => {
    const value = source[role], state = typeof value === "string" ? value : value?.state;
    return routeStates.has(state) ? [[role, state]] : [];
  });
  if (states.length) return Object.fromEntries(states);
}

export function continuitySample(health, at, stopped = false) {
  const engine = health?.engine, telegram = health?.telegram;
  const startedAt = Date.parse(engine?.startedAt);
  const lag = at - Date.parse(engine?.lastSuccessfulTick);
  let state = "unknown";
  if (stopped || health?.ok === true && ["stale", "stopped"].includes(engine?.state)) state = "unhealthy";
  else if (health?.ok === true && engine?.state === "running" && Number.isFinite(startedAt) && lag >= -5000 && lag <= minute) {
    if (telegram?.enabled === false || telegram?.groupBound === false || telegram?.needsAttention === true) state = "unhealthy";
    else if (telegram?.enabled === true && telegram?.groupBound === true && telegram?.needsAttention === false) state = "healthy";
  }
  const routes = health?.ok === true ? transportStates(health.transports) : undefined;
  return { at: new Date(at).toISOString(), state, ...(Number.isFinite(startedAt) ? { engine: startedAt } : {}),
    ...(routes ? { transports: routes } : {}) };
}

export function recordContinuity(root, sample) {
  const directory = reports(root);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  appendFileSync(join(directory, dayFile(Date.parse(sample.at))), JSON.stringify(sample) + "\n", { mode: 0o600 });
}

function samplesWithin(root, start, end) {
  const samples = [];
  let cursor = Date.parse(new Date(start - maxGap).toISOString().slice(0, 10));
  for (; cursor <= end; cursor += day) {
    for (const line of readText(join(reports(root), dayFile(cursor))).split("\n")) {
      if (!line.trim()) continue;
      try {
        const sample = JSON.parse(line);
        const at = Date.parse(sample.at);
        if (!(at >= start - maxGap && at <= end)) continue;
        if (["healthy", "unhealthy", "unknown"].includes(sample.state)) {
          samples.push({ at: sample.at, state: sample.state === "healthy" && !Number.isFinite(sample.engine) ? "unknown" : sample.state,
            engine: sample.engine, transports: transportStates(sample.transports) });
        } else {
          // Failed Windows probes can omit the health payload and still interrupt a healthy interval.
          samples.push(continuitySample(sample.health, at, ["hub-offline", "restart-requested"].includes(sample.state)));
        }
      } catch { /* A partial log entry supplies no coverage for the interval. */ }
    }
  }
  return samples.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function matchesPacket(body, step) {
  if (typeof body !== "string" || typeof step.result !== "string" || !step.result.trim()) return false;
  let text = body.trim();
  const sender = text.match(/^(?:\[TO:\s*[^\]\r\n]+\]\s*)?\[FROM:\s*(\w+)\][^\r\n]*(?:\r?\n|$)/i);
  if (sender) {
    if (sender[1].toLowerCase() !== step.role.toLowerCase()) return false;
    text = text.slice(sender[0].length).trimStart();
  }
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "AH-DONE " + step.id + " " + step.role) return false;
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "AH-END");
  return end >= 2 && lines.slice(1, end).join("\n").trim() === step.result.replace(/\r\n/g, "\n").trim();
}

const email = value => typeof value === "string" ?
  (value.match(/<([^<>]+)>/)?.[1] ?? value).trim().toLowerCase() : "";

function nativeBusProof(bus,run,step){
  const proof=step.busReceipt;
  if(step.transport!=='native-desktop'||step.role!=='Cue'||proof?.agent!=='Cue'||proof.transport!=='native-desktop'||
    !proof.providerMessageId||!proof.target||typeof proof.raw!=='string')return;
  const session=bus.sessions?.find(session=>session.id===step.busSessionId);
  const task=bus.messages?.find(message=>message.id===step.busRequestId&&message.sessionId===session?.id);
  const message=bus.messages?.find(message=>message.id===proof.requestId&&message.sessionId===session?.id);
  if(session?.projectId!==run.project||session.projectStep?.runId!==run.id||session.projectStep.stepId!==step.id||
    task?.to!=='Cue'||task.from!=='owner'||task.work!=='done'||task.answer!==step.result||message?.to!=='Cue'||
    message.taskId!==task.id||message.delivery!=='received'||
    !['agent','requestId','providerMessageId','target','transport','at','raw'].every(key=>message.receipt?.[key]===proof[key])||
    !(Date.parse(proof.at)>=Date.parse(message.attemptAt)-5000))return;
  const lines=proof.raw.replace(/\r\n/g,'\n').trim().split('\n');let at=0;
  if(lines[at]==='[FROM:Cue]'){at++;while(at<lines.length&&!lines[at].trim())at++;}
  if(lines[at++]!==`AH-DONE ${proof.requestId} Cue`)return;
  while(at<lines.length&&!lines[at].trim())at++;
  if(lines[at++]!==`request_id: ${proof.requestId}`||lines.at(-1)!=='AH-END'||
    lines.slice(at,-1).join('\n')!==step.result)return;
  return proof.at;
}

function readVerifiedReceipts(root, earliest, now) {
  const read = (file, fallback = []) => {
    const text = readText(join(root, "data", file + ".json"));
    return text ? JSON.parse(text) : fallback;
  };
  const index = file => new Map(read(file).map(entry => [entry.id, entry]));
  const android = index("android-jobs"), browser = index("browser-jobs"), mail = index("mail-deliveries");
  const bus=read('agent-message-bus',{sessions:[],messages:[]});
  const receipts = [], seen = new Set();
  for (const run of read("projects")) {
    if (run.mode !== "connected" || !(run.council || run.telegramTeam || run.turns?.some(turn => turn.roles?.length > 1))) continue;
    for (const step of run.stages) {
      if (step.status !== "done" || !roles.includes(step.role) || !step.finished) continue;
      const existing = job => job?.state === "reply" && job.role === step.role &&
        job.origin?.runId === run.id && job.origin.stepId === step.id;
      const web = browser.get(step.browserJobId);
      let received;
      if (["Dot", "Instinct"].includes(step.role) && existing(web) && web.reply?.role === step.role &&
          web.reply.direction === "received" && web.reply.url === web.target && web.reply.messageId &&
          web.reply.messageId === step.browserReply?.messageId && matchesPacket(web.reply.body, step)) {
        received = web.reply.at;
      } else if (["Cue", "Pickle", "Vooy"].includes(step.role)) {
        const job = [step.androidJobId, ...(step.androidContextIds ?? [])].map(id => android.get(id))
          .find(job => existing(job) && job.device && matchesPacket(job.reply, step));
        received = job?.replyAt;
      }
      if(!received&&step.role==='Cue')received=nativeBusProof(bus,run,step);
      if (step.role === "Poke") {
        if (step.notionReply?.pageId && step.notionReply.pageId === step.pokeNotionPageId && matchesPacket(step.notionReply.body, step)) received = step.notionReply.at;
        else if (step.messengerReply?.id && step.messengerReply.channel === "Telegram" && matchesPacket(step.messengerReply.body, step)) received = step.messengerReply.at;
      }
      if (!received && step.role === "Instinct" && step.instinctMailFallback && step.threadId) {
        const sent = mail.get(step.id);
        const recipient = email(sent?.recipient);
        if (recipient && sent.role === step.role && sent.state === "sent" && sent.messageId && sent.threadId === step.threadId)
          received = step.replies?.find(reply => !reply.sent && reply.id && reply.id !== sent.messageId &&
            email(reply.from) === recipient && Date.parse(reply.at) > Date.parse(step.started) &&
            matchesPacket(reply.body, step))?.at;
      }
      const at = Date.parse(received), key = JSON.stringify([run.id, step.id]);
      if (at > earliest && at <= now && !seen.has(key)) {
        seen.add(key);
        receipts.push({ at, runId: run.id, title: run.title, role: step.role });
      }
    }
  }
  return { receipts, desk: read("contest-desk", {}) };
}

function measureWindow(days, now, samples, receipts, desk) {
  const start = now - days * day;
  let healthy = 0, unhealthy = 0, streak = 0, longest = 0;
  let allReady = 0, blocked = 0, readyStreak = 0, longestReady = 0;
  const teamState = sample => {
    const states = roles.map(role => sample.transports?.[role]);
    if (states.every(state => state === "ready")) return "ready";
    if (states.some(state => state && state !== "ready" && state !== "unobserved")) return "blocked";
    return "unknown";
  };
  for (let i = 1; i < samples.length; i++) {
    const before = samples[i - 1], after = samples[i], end = Date.parse(after.at);
    if (end <= start) continue;
    const begin = Date.parse(before.at), elapsed = end - Math.max(start, begin);
    if (end - begin <= maxGap && before.state === "healthy" && after.state === "healthy" && before.engine === after.engine) {
      healthy += elapsed;
      streak += elapsed;
      longest = Math.max(streak, longest);
      const previousTeam = teamState(before), currentTeam = teamState(after);
      if (previousTeam === "ready" && currentTeam === "ready") {
        allReady += elapsed;
        readyStreak += elapsed;
        longestReady = Math.max(readyStreak, longestReady);
      } else {
        readyStreak = 0;
        if (previousTeam === "blocked" && currentTeam === "blocked") blocked += elapsed;
      }
    } else {
      streak = 0;
      readyStreak = 0;
      if (end - begin <= maxGap && before.state === "unhealthy" && after.state === "unhealthy") unhealthy += elapsed;
    }
  }
  const counts = Object.fromEntries(roles.map(role => [role, 0]));
  const projects = new Map();
  for (const receipt of receipts.filter(receipt => receipt.at > start)) {
    counts[receipt.role]++;
    if (!projects.has(receipt.runId)) projects.set(receipt.runId, { title: receipt.title, roles: new Set() });
    projects.get(receipt.runId).roles.add(receipt.role);
  }
  const noonScans = (desk.scans ?? []).filter(scan => {
    const noon = Date.parse(scan.day + "T12:00:00+09:00");
    return scan.imported && noon > start && noon <= now;
  });
  const minutes = milliseconds => Math.round(milliseconds / minute * 10) / 10;
  return {
    from: new Date(start).toISOString(),
    samples: samples.filter(sample => Date.parse(sample.at) > start).length,
    observedHealthyMinutes: minutes(healthy),
    observedUnhealthyMinutes: minutes(unhealthy),
    unobservedMinutes: minutes(days * day - healthy - unhealthy),
    longestHealthyMinutes: minutes(longest),
    observedAllSixReadyMinutes: minutes(allReady),
    observedTeamBlockedMinutes: minutes(blocked),
    unobservedTeamMinutes: minutes(days * day - allReady - blocked),
    longestAllSixReadyMinutes: minutes(longestReady),
    importedNoonScans: new Set(noonScans.map(scan => scan.day)).size,
    verifiedProjectReplies: counts,
    projectsWithAllSixRoles: [...projects].filter(([, project]) => project.roles.size === roles.length)
      .map(([id, { title }]) => ({ id, title })),
  };
}

export function readContinuity(root, now = Date.now()) {
  const start = now - 30 * day, samples = samplesWithin(root, start, now);
  const { receipts, desk } = readVerifiedReceipts(root, start, now);
  return {
    checkedAt: new Date(now).toISOString(),
    lastSampleAt: samples.at(-1)?.at ?? null,
    lastSampleState: samples.at(-1)?.state ?? null,
    lastTransportStates: samples.at(-1)?.transports ?? null,
    last24Hours: measureWindow(1, now, samples, receipts, desk),
    last30Days: measureWindow(30, now, samples, receipts, desk),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const root = process.argv[2] ?? "/var/lib/agent-hub";
    if (!isAbsolute(root) || process.argv.length > 3) throw Error("Usage: node Get-HubContinuity.mjs [absolute Hub state directory]");
    console.log(JSON.stringify(readContinuity(root), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
