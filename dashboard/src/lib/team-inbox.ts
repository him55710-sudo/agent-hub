import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { callConnectedApp } from "./codex-apps";
import { mobileShareAddress, sharedByOwner } from "./agent-questions";
import {participants} from "./discussion";
import { gmailBody, type GmailPart } from "./gmail-body";
import { AGENTS } from "./agents";
import { CUE_EMAIL, INSTINCT_EMAIL, TEAM_GMAIL, TEAM_INBOX_AGENTS, emailAddress, teamMailRoute, usesTeamInbox } from "./team-channels";
import { readTeamFeed, writeTeamJson } from "./team-feed";
import { readRuns } from "./project-store";
import { sealed } from "./kirio";
import type { AgentKey, TeamMail } from "./types";

export type Delivery = { id: string; role: AgentKey; topic: string; body: string; at: string; subject: string; recipient?: string; threadId?: string; messageId?: string; state: "sending" | "sent" | "uncertain" | "failed"; detail?: string };
export const deferredMail = "회의 상태나 실제 WhatsApp 전송 근거가 바뀌어 메일을 보내지 않았습니다.";
const file = "mail-deliveries.json";
export function deliveries(dir: string): Delivery[] {
  return existsSync(join(dir, file)) ? JSON.parse(readFileSync(join(dir, file), "utf8")) : [];
}
export function sealedMail(dir: string) {
  const steps = readRuns(dir).flatMap(run => run.stages.filter(step => step.instinctMailFallback && sealed(run, step)));
  const ids = new Set(steps.map(step => step.id));
  const threads = new Set([...steps.flatMap(step => [step.threadId, step.mailReplyThreadId]),
    ...deliveries(dir).filter(delivery => ids.has(delivery.id)).map(delivery => delivery.threadId)].filter(Boolean));
  const matchesRequest = (mail: Pick<TeamMail, "subject"> & Partial<Pick<TeamMail, "snippet">>) =>
    steps.some(step => mail.subject.includes(step.id) || mail.snippet?.includes(step.id));
  for (const mail of readTeamFeed(dir).mail) if (mail.threadId && matchesRequest(mail)) threads.add(mail.threadId);
  const hidden = (mail: Pick<TeamMail, "subject" | "threadId"> & Partial<Pick<TeamMail, "snippet">>) =>
    threads.has(mail.threadId) || matchesRequest(mail);
  return { ids, threads, hidden };
}
function save(dir: string, delivery: Delivery) {
  const all = deliveries(dir);
  const index = all.findIndex(d => d.id === delivery.id);
  if (index < 0) all.push(delivery); else all[index] = delivery;
  writeTeamJson(dir, file, all);
}
const state = globalThis as typeof globalThis & { hubMailRefresh?: Promise<void>; hubMailChecked?: number; hubMailIssue?: string };
type MailRow = { id: string; thread_id: string; subject: string; from_: string; to?: string[]; cc?: string[]; labels?: string[]; snippet: string; email_ts: string };

function teamInboxAgent(mail: MailRow) {
  if (emailAddress(mail.from_ ?? "") !== TEAM_GMAIL || mail.to?.length !== 1 ||
      emailAddress(mail.to[0]) !== TEAM_GMAIL || mail.cc?.length) {
    return undefined;
  }
  const subject = mail.subject?.toLowerCase() ?? "";
  return TEAM_INBOX_AGENTS.find((agent) => subject.includes(`[to:${agent.toLowerCase()}]`));
}
function inferRole(subject: string, from: string): AgentKey {
  const name = subject.match(/\[TO:Cue\]\s*(\w+)\s+전달 요청/i)?.[1] ??
    subject.match(/\[FROM:\s*(\w+)\]/i)?.[1] ??
    subject.match(/\[TO:\s*(\w+)\]/i)?.[1];
  return AGENTS.find(a => a.key.toLowerCase() === name?.toLowerCase())?.key ?? (INSTINCT_EMAIL && from.includes(INSTINCT_EMAIL) ? "Instinct" : "Cue");
}
export function mailStatus() { return { syncing: !!state.hubMailRefresh, issue: state.hubMailIssue }; }
export function syncMailbox(dir: string) {
  if (!TEAM_GMAIL) return;
  if (state.hubMailRefresh || Date.now() - (state.hubMailChecked ?? 0) < 30_000) return;
  state.hubMailChecked = Date.now();
  state.hubMailRefresh = (async () => {
    const pokeQuery = "(from:" + TEAM_GMAIL + " to:" + TEAM_GMAIL + ' subject:"[autoss][FROM:Poke]")';
    const inboxQueries = TEAM_INBOX_AGENTS.map((agent) => `(from:${TEAM_GMAIL} to:${TEAM_GMAIL} subject:"[TO:${agent}]")`);
    const reports = `(from:${TEAM_GMAIL} to:${TEAM_GMAIL} {subject:"[FROM:Cue]" subject:"[FROM:Vooy]" subject:"[FROM:Pickle]" subject:"[FROM:Instinct]" subject:"[FROM:Dot]" subject:"[FROM:Poke]"})`;
    const shared = `(from:${TEAM_GMAIL} {${participants.map(role=>"to:"+mobileShareAddress(role)).join(" ")}})`;
    const agents = [CUE_EMAIL, INSTINCT_EMAIL].filter(Boolean).flatMap(address => ["from:" + address, "to:" + address]);
    const addressQuery = `{${shared} ${reports} ${agents.join(" ")} ${inboxQueries.join(" ")} ${pokeQuery}}`;
    const result = await callConnectedApp<{emails:MailRow[]}>("gmail.search_emails", { query: addressQuery, max_results: 80 });
    if (!Array.isArray(result.emails)) throw new Error("메일 응답을 읽을 수 없습니다.");
    const feed = readTeamFeed(dir);
    const known = deliveries(dir);
    const mail: TeamMail[] = result.emails.map((message) => {
      const inboxAgent = teamInboxAgent(message);
      const knownRole = known.find((delivery) => delivery.threadId === message.thread_id || message.subject?.includes(delivery.id))?.role;
      return {
        id: message.id,
        threadId: message.thread_id,
        subject: message.subject || "(제목 없음)",
        from: message.from_,
        snippet: message.snippet,
        at: message.email_ts,
        url: `https://mail.google.com/mail/u/0/#all/${message.thread_id}`,
        inboxAgent,
        sent: message.labels?.includes("SENT"),
        role: sharedByOwner(message.from_ || "",!!message.labels?.includes("SENT"),message.to?.join(",")||"",message.cc?.join(",")) ?? knownRole ?? inboxAgent ?? inferRole(message.subject ?? "", message.from_ ?? ""),
      };
    });
    // Recover provider-confirmed sends after a restart or loss of the original HTTP response.
    for (const d of known.filter(d => d.state === "uncertain" || d.state === "sending")) {
      const match = mail.find(m => m.sent === true && emailAddress(m.from ?? "") === TEAM_GMAIL && m.subject.includes(d.id));
      if (match) save(dir, { ...d, state: "sent", messageId: match.id, threadId: match.threadId, detail: undefined });
    }
    const seen = new Set(mail.map(m => m.id));
    writeTeamJson(dir, "team-feed.json", { ...feed, mail: [...mail, ...feed.mail.filter(m => !seen.has(m.id))].slice(0, 400), mailAt: new Date().toISOString() });
    state.hubMailIssue = undefined;
  })().catch(() => { state.hubMailIssue = "팀 메일을 갱신하지 못했습니다. Codex의 Gmail 연결을 확인하세요."; }).finally(() => { state.hubMailRefresh = undefined; });
}

export async function findPokeReply(dir:string, stepId:string):Promise<TeamMail|undefined> {
  if (!TEAM_GMAIL) return;
  const subject="[autoss][FROM:Poke] "+stepId;
  const result=await callConnectedApp<{emails:MailRow[]}>("gmail.search_emails",{query:"from:"+TEAM_GMAIL+" to:"+TEAM_GMAIL+" subject:"+stepId,max_results:10});
  const row=result.emails.find(m=>m.subject===subject && m.labels?.includes("SENT") && emailAddress(m.from_)===TEAM_GMAIL && m.to?.length===1 && emailAddress(m.to[0])===TEAM_GMAIL && !m.cc?.length);
  if(!row)return;
  const mail:TeamMail={id:row.id,threadId:row.thread_id,role:"Poke",sent:true,subject,from:row.from_,snippet:row.snippet,at:row.email_ts,url:"https://mail.google.com/mail/u/0/#all/"+row.thread_id};
  const feed=readTeamFeed(dir);
  if(!feed.mail.some(m=>m.id===row.id))writeTeamJson(dir,"team-feed.json",{...feed,mail:[mail,...feed.mail].slice(0,400)});
  return mail;
}
export function knownThread(dir: string, id: string) {
  const sent = deliveries(dir).find(d => d.threadId === id);
  const messages = readTeamFeed(dir).mail.filter(m => m.threadId === id);
  const mail = messages[0];
  if (!sent && !mail) return undefined;
  const role = sent?.role ?? mail.role ?? inferRole(mail.subject, mail.from);
  const teamInbox = sent?.recipient === TEAM_GMAIL ||
    messages.some(m => m.inboxAgent === role || (role === "Dot" && m.dotInbox));
  return { role, subject: sent?.subject ?? mail.subject, viaCue: usesTeamInbox(role) && !teamInbox };
}
export async function readMailThread(dir: string, id: string) {
  if (!TEAM_GMAIL) throw new Error("이 장치의 팀 Gmail 계정을 설정하세요.");
  if (!knownThread(dir, id)) throw new Error("이 팀의 메일 대화에서 선택해 주세요.");
  return readGmailThread(id);
}
async function readGmailThread(id: string) {
  const value = await callConnectedApp<{messages:{id:string;label_ids:string[];internal_date:string;snippet:string;payload:GmailPart}[]}>("gmail.read_email_thread", { thread_id: id, max_messages: 100 });
  return value.messages.map(m => {
    const body = gmailBody(m.payload);
    const header=(name:string)=>m.payload?.headers?.find(h=>h.name.toLowerCase()===name)?.value || "";
    return { id: m.id, to:header("to"), cc:header("cc") || header("bcc"), subject:m.payload?.headers?.find(h=>h.name.toLowerCase()==="subject")?.value, sent: m.label_ids?.includes("SENT") ?? false, from: m.payload?.headers?.find(h => h.name.toLowerCase() === "from")?.value ?? "",
      at: new Date(Number(m.internal_date) || Date.parse(m.internal_date)).toISOString(),
      body: (body ?? m.snippet ?? "").slice(0, 50_000), bodyAvailable: body !== undefined };
  });
}
export async function readDetachedInstinctMail(delivery: Delivery) {
  if (!INSTINCT_EMAIL || delivery.role !== "Instinct" || delivery.state !== "sent" ||
      delivery.recipient !== INSTINCT_EMAIL || !delivery.messageId || !delivery.threadId ||
      !/^[a-f\d-]{36}$/i.test(delivery.id)) return [];
  const { emails } = await callConnectedApp<{emails:MailRow[]}>("gmail.search_emails", {
    query: `from:${INSTINCT_EMAIL} "${delivery.id}"`, max_results: 8,
  });
  const threads = [...new Set((emails ?? []).filter(row =>
    emailAddress(row.from_ || "") === INSTINCT_EMAIL && !row.labels?.includes("SENT") &&
    row.thread_id !== delivery.threadId && /^[a-f\d]{16,32}$/i.test(row.thread_id) &&
    (Number(row.email_ts) || Date.parse(row.email_ts)) > Date.parse(delivery.at),
  ).map(row => row.thread_id))];
  const resolved = await Promise.allSettled(threads.map(async threadId => ({ threadId, messages: await readGmailThread(threadId) })));
  return resolved.flatMap(row => row.status === "fulfilled" ? [row.value] : []);
}

export async function deliver(dir: string, id: string, role: AgentKey, body: string, topic: string, threadId?: string, maySend?: () => boolean) {
  const prior = deliveries(dir).find(d => d.id === id);
  if (prior && prior.state !== "failed") return prior;
  if (prior && (prior.role !== role || prior.body !== body || prior.threadId !== threadId)) throw new Error("다른 요청에 사용된 식별자입니다.");
  const thread = threadId ? knownThread(dir,threadId) : undefined;
  if (threadId && thread?.role !== role) throw new Error("해당 담당자의 대화에서 보내 주세요.");
  const route = teamMailRoute(role, thread?.viaCue);
  if (!TEAM_GMAIL || !route.recipient) throw new Error("이 장치의 팀 Gmail과 실제 에이전트 수신 주소를 설정하세요.");
  const subject = thread?.subject ?? `${route.subjectPrefix}${route.handoff ? " ·" : ""} ${topic} · ${id}`;
  const entry: Delivery = { id, role, topic, body, at: new Date().toISOString(), subject, recipient: route.recipient, threadId, state: "sending" };
  save(dir, entry);
  let invoked = false;
  try {
    const reply = threadId ? (await readMailThread(dir,threadId)).at(-1)?.id : undefined;
    if (threadId && !reply) throw new Error("이전 메일을 확인하지 못했습니다.");
    const profile = await callConnectedApp<{email?:string}>("gmail.get_profile", {});
    if (profile.email?.toLowerCase() !== TEAM_GMAIL) throw new Error("팀 Gmail 계정 연결을 확인하세요.");
    if (maySend && !maySend()) throw new Error(deferredMail);
    invoked = true;
    const message = await callConnectedApp<{id?:string; thread_id?:string}>("gmail.send_email", {
      to: route.recipient, subject, ...(reply ? { reply_message_id: reply } : {}),
      payload: { mime_type: "text/plain", body: { content: [route.handoff, body, "기존 포함 사용량으로 진행하고 비용이 필요한 작업은 보류해 주세요.", `[Agent Hub 요청 ${id}]`].filter(Boolean).join("\n\n") } },
      response_fields: ["id","thread_id"],
    });
    if (!message.id || !message.thread_id) throw new Error("Gmail의 발송 식별자를 확인하지 못했습니다.");
    Object.assign(entry, { state: "sent", threadId: message.thread_id, messageId: message.id });
    state.hubMailChecked = 0;
  } catch (e) {
    entry.state = invoked ? "uncertain" : "failed";
    entry.detail = invoked ? "전송 여부를 Gmail에서 확인하세요. 중복 발송을 막기 위해 자동 재전송하지 않습니다." : (e instanceof Error ? e.message : "메일 연결을 확인하세요.");
  }
  save(dir,entry);
  return entry;
}
