import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readRuns } from "./project-store";
import { kstStamp } from "./env";
import { IntegrationError, type AppendInput } from "./notion";
import { deriveApprovals, extractLinks } from "./roundtable";
import type { AgentKey, LocalJob, RtMessage } from "./types";
import { codexRoleLabel } from "./codex-roles";

type LocalLog = { version: 1; messages: RtMessage[]; jobs?: LocalJob[] };

const LOG_NAME = "roundtable.json";

export function readLocalRoundtable(directory: string): LocalLog {
  try {
    const log = JSON.parse(readFileSync(join(directory, LOG_NAME), "utf8")) as LocalLog;
    if (log?.version !== 1 || !Array.isArray(log.messages)) throw new Error("Unknown log format");
    return log;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, messages: [] };
    throw new IntegrationError("local_read_failed", "로컬 기록을 열 수 없습니다. 데이터 폴더의 백업을 확인하세요.", 500);
  }
}

function writeSnapshot(directory: string, name: string, log: LocalLog) {
  const temporary = join(directory, `.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, `${JSON.stringify(log, null, 2)}\n`, { encoding: "utf8", flag: "wx", flush: true });
    renameSync(temporary, join(directory, name));
  } finally {
    rmSync(temporary, { force: true });
  }
}

// The desktop launcher runs one server on a fixed port. No await can interleave this read-modify-write.
export function appendLocalMessage(
  directory: string,
  input: AppendInput & { projectId?:string },
  ownerDecision?: RtMessage["ownerDecision"],
) {
  const log = readLocalRoundtable(directory);
  if (ownerDecision) {
    const { pending, decisions } = deriveApprovals(log.messages, true);
    const existing = decisions[ownerDecision.rtId];
    if (existing) {
      if (existing.decision === ownerDecision.decision) {
        const message = log.messages.find((entry) => entry.rtId === existing.byRtId);
        if (message) return message;
      }
      throw new IntegrationError("already_decided", "이미 처리된 승인 요청입니다.", 409);
    }
    if (!pending.some((item) => item.rtId === ownerDecision.rtId)) {
      throw new IntegrationError("request_not_found", "대기 중인 승인 요청을 찾을 수 없습니다.", 404);
    }
  }

  const message = addMessage(log, input, ownerDecision);
  saveLocalLog(directory, log);
  return message;
}

function addMessage(log: LocalLog, input: AppendInput & { projectId?:string }, ownerDecision?: RtMessage["ownerDecision"]) {
  const number = String(Number(log.messages.at(-1)?.number ?? 0) + 1).padStart(4, "0");
  const rtId = `RT-${number}`;
  const body = input.body.trim();
  const message: RtMessage = {
    rtId,
    number,
    blockId: rtId,
    from: input.from,
    to: input.to.split(/[,/]/).map((item) => item.trim()).filter(Boolean),
    at: `${kstStamp()} KST`,
    status: input.status,
    statusKey: input.status,
    relayedBy: null,
    body,
    thread: input.thread ?? null,
    next: input.next ?? null,
    links: extractLinks([body, ...(input.links ?? [])].join("\n")),
    projectId:input.projectId,
    ownerDecision,
  };

  log.messages.push(message);
  return message;
}

function saveLocalLog(directory: string, log: LocalLog) {
  try {
    mkdirSync(directory, { recursive: true });
    const previous = readLocalRoundtable(directory);
    if (previous.messages.length > 0) writeSnapshot(directory, "roundtable.previous.json", previous);
    writeSnapshot(directory, LOG_NAME, log);
  } catch {
    throw new IntegrationError("local_write_failed", "로컬 기록을 저장할 수 없습니다. 디스크 여유 공간과 데이터 폴더를 확인하세요.", 500);
  }
}

export function queueLocalJobs(directory: string, roles: AgentKey[], body: string, chatId?: string, topic?: string, projectStep = false) {
  const log = readLocalRoundtable(directory);
  const jobs = log.jobs ??= [];
  if (jobs.filter((job) => job.status === "queued" || job.status === "running").length + roles.length > 28) {
    throw new IntegrationError("job_queue_full", "대기 중인 작업이 많습니다. 처리된 다음 다시 맡겨 주세요.", 409);
  }
  const first = chatId ? jobs.find((j) => j.chatId === chatId || j.id === chatId) : undefined;
  if (first && (roles.length !== 1 || roles[0] !== first.role)) throw new IntegrationError("wrong_role", "대화 담당자가 일치하지 않습니다.", 409);
  const request = addMessage(log, { from: "오너", to: roles.join(","), body, status: "미확인", thread: first?.requestRtId });
  const date = new Date().toISOString();
  jobs.push(...roles.map((role): LocalJob => ({
    id: randomUUID(), role, chatId, projectStep: projectStep || undefined, topic: first?.topic || topic || body.split("\n")[0].slice(0, 65), requestRtId: request.rtId, status: "queued", createdAt: date, updatedAt: date,
  })));
  saveLocalLog(directory, log);
  return request.rtId;
}

export function claimLocalJob(directory: string) {
  const log = readLocalRoundtable(directory);
  const paused = log.jobs?.some(j=>j.projectStep && j.status==="queued")
    ? new Set(readRuns(directory).filter(r=>r.paused).flatMap(r=>r.stages.map(s=>s.id)))
    : new Set<string>();
  const job = log.jobs?.find(item=>item.status==="queued" && !(item.projectStep && item.chatId && paused.has(item.chatId)));
  if (!job || log.jobs?.some((item) => item.status === "running")) return;
  const request = log.messages.find((message) => message.rtId === job.requestRtId);
  if (!request) throw new Error("Queued request is missing from the ledger.");
  job.status = "running";
  job.updatedAt = new Date().toISOString();
  saveLocalLog(directory, log);
  const prior = job.chatId ? (log.jobs ?? []).filter((j) => j.id !== job.id && (j.chatId === job.chatId || j.id === job.chatId) && j.role === job.role && j.status === "completed").slice(-8) : [];
  const messages = new Map(log.messages.map((m) => [m.rtId, m.body]));
  const history = prior.map((j) => ({ user: messages.get(j.requestRtId), assistant: messages.get(j.resultRtId ?? "")?.slice(0, 3500) }));
  return { job, body: history.length ? "이 대화의 이전 기록(JSON):\n" + JSON.stringify(history) + "\n\n현재 사용자 요청:\n" + request.body : request.body };
}

export function finishLocalJob(directory: string, id: string, outcome: {
  status: "completed" | "failed" | "blocked";
  body: string;
}) {
  const log = readLocalRoundtable(directory);
  const job = log.jobs?.find((item) => item.id === id && item.status === "running");
  if (!job) return;
  const message = addMessage(log, {
    from: outcome.status === "completed" ? codexRoleLabel(job.role) : "System",
    to: "오너",
    status: "합의완료",
    body: outcome.status === "completed" ? `실행 주체: ${codexRoleLabel(job.role)} · 현재 PC의 Codex 내부 작업\n\n${outcome.body}` : `${codexRoleLabel(job.role)} · ${outcome.body}`,
    thread: job.requestRtId,
  });
  job.resultRtId = message.rtId;
  job.status = outcome.status;
  job.updatedAt = new Date().toISOString();
  if (outcome.status !== "completed") job.detail = outcome.body;
  saveLocalLog(directory, log);
}

export function deferProjectJob(directory: string, id: string, detail: string) {
  const log = readLocalRoundtable(directory);
  const job = log.jobs?.find(item => item.id === id && item.projectStep && item.status === "running");
  if (!job) return;
  job.status = "queued";
  job.detail = detail;
  job.updatedAt = new Date().toISOString();
  saveLocalLog(directory, log);
}

export function interruptLocalJobs(directory: string) {
  const log = readLocalRoundtable(directory);
  const running = log.jobs?.filter((item) => item.status === "running") ?? [];
  if (running.length === 0) return;
  for (const job of running) {
    if (job.projectStep && (job.recoveries ?? 0) < 2) {
      job.recoveries = (job.recoveries ?? 0) + 1;
      job.status = "queued";
      job.updatedAt = new Date().toISOString();
      continue;
    }
    job.status = "interrupted";
    job.detail = "Agent Hub가 종료되어 실행이 중단됐습니다. 기록을 확인한 뒤 다시 맡길 수 있습니다.";
    job.updatedAt = new Date().toISOString();
  }
  saveLocalLog(directory, log);
}
