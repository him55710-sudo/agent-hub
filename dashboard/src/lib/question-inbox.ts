import type { ActiveRole } from "./operating-guide";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  asRole,
  cleanReply,
  mailAuthor,
  sharedByOwner,
  questionText,
  sharedReports,
  type AgentQuestion,
  type QuestionFeed,
  type MobileReportConnection,
} from "./agent-questions";
import { syncTeamNotion } from "./team-notion";
import {
  deliveries,
  readMailThread,
  mailStatus,
  sealedMail,
  syncMailbox,
} from "./team-inbox";
import { readTeamFeed, TEAM_NOTION_PAGE, writeTeamJson } from "./team-feed";
import { fetchDocument } from "./notion-reader";
import { readRuns } from "./project-store";
import { readFolders } from "./project-folders";
import { projectChoices } from "./project-plan";
import { projectTask } from "./project-lifecycle";
import { readSourceRooms } from "./source-rooms";
import { readLocalRoundtable } from "./local-roundtable";
import { deriveApprovals } from "./roundtable";
import { androidRecords, androidQuestions, androidStatus } from "./bluestacks";
import { androidJobs } from "./android-bridge";
import { nativeJobQuestions } from "./android-questions";
import {pokeNotionQuestions} from "./poke-notion";
import {browserProjectQuestions} from "./project-browser";
import {browserJobs} from "./browser-bridge";
import { busOwnerQuestions } from "./agent-message-bus";

const file = "agent-questions.json";
const capturedFile = "agent-question-captures.json";
type Item = Omit<AgentQuestion, "read">;
type Index = {
  version?: number;
  items: Record<string, Item>;
  scanned: Record<string, string>;
  mailAt?: string;
  pageAt?: string;
  pageId?: string;
  closed: string[];
};
const blank = (): Index => ({ items: {}, scanned: {}, closed: [] });
function read<T>(dir: string, name: string, initial: T): T {
  try {
    return JSON.parse(readFileSync(join(dir, name), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return initial;
    throw e;
  }
}
const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex").slice(0, 32);
const runtime = globalThis as typeof globalThis & {
  autossQuestions?: Map<
    string,
    {
      timer?: NodeJS.Timeout;
      busy: boolean;
      next: number;
      pageCheck: number;
      mailIssue?: string;
      pageIssue?: string;
      remaining: number;
      fail: Map<string, number>;
    }
  >;
};
function state(dir: string) {
  const byDir = (runtime.autossQuestions ??= new Map());
  if (!byDir.has(dir))
    byDir.set(dir, {
      busy: false,
      next: 0,
      pageCheck: 0,
      remaining: 0,
      fail: new Map(),
    });
  return byDir.get(dir)!;
}
function storeEvent(idx: Index, item: Item) {
  const previous = idx.items[item.id];
  idx.items[item.id] = {
    ...item,
    at: previous?.at || item.at,
    closed: previous?.closed || item.closed,
  };
}
function indexText(
  idx: Index,
  base: Omit<Item, "id" | "question">,
  key: string,
  text: string,
  natural: boolean,
) {
  const reports = sharedReports(text);
  for (const r of reports) {
    const id = digest("report/" + base.role + "/" + r.key);
    if (r.closed) {
      if (!idx.closed.includes(id)) idx.closed.push(id);
      if (idx.items[id]) idx.items[id].closed = true;
      continue;
    }
    storeEvent(idx, {
      ...base,
      id,
      reportId: r.key,
      project: base.project || r.project,
      question: r.question!,
      closed: idx.closed.includes(id),
    });
  }
  if (!reports.length && natural) {
    const question = questionText(text);
    if (question) storeEvent(idx, { ...base, id: digest(key), question });
  }
}
function pageBinding(dir: string) {
  return read<Record<string, string>>(dir, "agent-notion-pages.json", {}).Vooy;
}
async function sync(dir: string) {
  const work = state(dir),
    idx = read(dir, file, blank()),
    feed = readTeamFeed(dir);
  const migrating = idx.version !== 2;
  if (migrating) {
    idx.version = 2;
    idx.scanned = {};
    for (const [id, row] of Object.entries(idx.items))
      if (!row.reportId && !questionText(row.question)) delete idx.items[id];
  }
  const binding = pageBinding(dir),
    previousPageAt = idx.pageAt;
  if (binding && (work.pageCheck <= Date.now() || binding !== idx.pageId)) {
    work.pageCheck = Date.now() + 60000;
    try {
      const doc = await fetchDocument(binding);
      indexText(
        idx,
        {
          role: "Vooy",
          source: "Notion",
          topic: doc.title,
          url: doc.url,
          at: doc.at,
        },
        binding,
        doc.markdown,
        false,
      );
      for (const line of doc.markdown.split(/\r?\n/)) {
        const voiced = line
          .trim()
          .match(/^(?:[-*] )?(?:\[FROM:\s*Vooy\]|Vooy\s*[:：])\s*(.+)$/i);
        if (voiced)
          indexText(
            idx,
            {
              role: "Vooy",
              source: "Notion",
              topic: doc.title,
              url: doc.url,
              at: doc.at,
            },
            binding + "/" + line,
            voiced[1],
            true,
          );
      }
      idx.pageAt = doc.at;
      idx.pageId = binding;
      work.pageIssue = doc.truncated
        ? "Vooy 기록 페이지 일부만 수신"
        : undefined;
    } catch {
      work.pageIssue = "Vooy 기록 페이지 갱신 실패";
    }
  }
  const threads = new Map<string, typeof feed.mail>();
  const privateMail = sealedMail(dir);
  for (const m of feed.mail)
    if (m.threadId && !privateMail.hidden(m)) {
      const group = threads.get(m.threadId) || [];
      group.push(m);
      threads.set(m.threadId, group);
    }
  const known = deliveries(dir);
  const queue = Array.from(threads, ([thread, messages]) => ({
    thread,
    messages,
    signature: digest(
      messages
        .map((m) => m.id)
        .sort()
        .join("|"),
    ),
    recent: Math.max(...messages.map((m) => Date.parse(m.at) || 0)),
  }))
    .filter((t) => idx.scanned[t.thread] !== t.signature)
    .sort((a, b) => b.recent - a.recent);
  let success = 0;
  const batch = queue
    .filter((t) => (work.fail.get(t.thread) || 0) <= Date.now())
    .slice(0, 4);
  await Promise.all(
    batch.map(async (t) => {
      try {
        const records = await readMailThread(dir, t.thread);
        for (const m of records) {
          if (!m.bodyAvailable || known.some((d) => d.messageId === m.id))
            continue;
          const topic =
            m.subject ||
            t.messages.find((row) => row.id === m.id)?.subject ||
            t.messages[0].subject;
          const tagProject = topic.match(/\[autoss-project:([\w-]+)\]/i)?.[1];
          const clean = cleanReply(m.body);
          const sharedRole = sharedByOwner(m.from, m.sent, m.to, m.cc);
          if (sharedRole) {
            const question = clean
              .replace(
                /\n(?:Sent from my iPhone|나의 iPhone에서 보냄|iPhone에서 보냄)[\s\S]*$/i,
                "",
              )
              .trim()
              .slice(0, 4000);
            if (question)
              storeEvent(idx, {
                id: digest("gmail/" + m.id),
                role: sharedRole,
                source: "Gmail",
                via: "아이폰에서 직접 공유",
                question,
                at: m.at,
                url: "#mail/" + t.thread + "/" + m.id,
                project: tagProject,
                topic,
              });
            continue;
          }
          const author = mailAuthor(m.from, m.sent, topic, clean);
          if (!author) continue;
          // A request addressed to another agent is not an owner confirmation.
          const to = (clean.match(/^\[TO:([^\]]+)\]/i) ||
            topic.match(/\[TO:([^\]]+)\]/i))?.[1];
          const explicit = sharedReports(clean).length > 0;
          if (
            to &&
            asRole(to) &&
            !explicit &&
            !/^re:/i.test(topic) &&
            !/오너|현수님|owner/i.test(clean.slice(0, 150))
          )
            continue;
          indexText(
            idx,
            {
              ...author,
              source: "Gmail",
              at: m.at,
              url: "#mail/" + t.thread + "/" + m.id,
              project: tagProject,
              topic,
            },
            "gmail/" + m.id,
            clean,
            true,
          );
        }
        idx.scanned[t.thread] = t.signature;
        work.fail.delete(t.thread);
        success++;
      } catch {
        work.fail.set(t.thread, Date.now() + 120000);
      }
    }),
  );
  if (success) idx.mailAt = new Date().toISOString();
  work.remaining = queue.length - success;
  work.mailIssue = work.fail.size
    ? "일부 팀 메일의 원문 조회를 재시도하고 있습니다."
    : undefined;
  if (migrating || success || previousPageAt !== idx.pageAt)
    writeTeamJson(dir, file, idx);
}
function schedule(dir: string) {
  const s = state(dir);
  if (s.busy || s.next > Date.now()) return;
  s.busy = true;
  void sync(dir)
    .catch(() => {
      s.mailIssue = "질문 기록을 갱신하지 못했습니다.";
    })
    .finally(() => {
      s.busy = false;
      s.next = Date.now() + (s.remaining ? 1500 : 15000);
    });
}
export function startQuestionSync(dir: string) {
  const s = state(dir);
  if (s.timer) return;
  s.timer = setInterval(() => {
    syncMailbox(dir);
    void syncTeamNotion(dir)?.catch(() => {});
    schedule(dir);
  }, 30000);
  s.timer.unref();
}
export function readQuestions(dir: string, refresh = true): QuestionFeed {
  if (refresh) schedule(dir);
  const idx = read(dir, file, blank()),
    feed = readTeamFeed(dir),
    runs = readRuns(dir),
    sources = readSourceRooms(dir),
    projects = projectChoices(feed.tasks, readFolders(dir));
  const seen = read<Record<string, boolean>>(
    dir,
    "agent-question-reads.json",
    {},
  );
  const all = new Map(Object.values(idx.items).map((i) => [i.id, { ...i }]));
  for (const q of busOwnerQuestions(dir)) {
    const role = asRole(q.role);
    if (role) all.set(q.id, {...q,role});
  }
  for (const q of read<Item[]>(dir, capturedFile, [])) all.set(q.id, q);
  const android = androidRecords(dir);
  for (const q of androidQuestions(android)) all.set(q.id, q);
  const nativeScopes = new Map(runs.flatMap(run => run.stages.flatMap(step =>
    [step.androidJobId, ...(step.previousAndroidJobs || [])].filter(Boolean).map(id => [id!, {project:run.project,runId:run.id,stepId:step.id,closed:step.status === "done"}] as const))));
  for (const q of nativeJobQuestions(androidJobs(dir),nativeScopes)) all.set(q.id,q);
  for (const q of pokeNotionQuestions(runs)) all.set(q.id,q);
  for (const q of browserProjectQuestions(runs,browserJobs(dir))) all.set(q.id,q);
  const mailSteps = new Map(
    runs.flatMap((r) =>
      r.stages
        .filter((s) => s.threadId)
        .map(
          (s) =>
            [
              s.threadId!,
              { project: r.project, runId: r.id, stepId: s.id },
            ] as const,
        ),
    ),
  );
  for (const q of all.values()) {
    if (q.source === "Gmail") {
      const tid = q.url.split("/")[1],
        scope = mailSteps.get(tid);
      if (scope) Object.assign(q, scope);
      else
        q.project =
          sources.find((s) => s.kind === "mail" && s.id === tid)?.project ||
          q.project;
    }
    if (!q.runId && q.reportId) {
      const id = q.reportId.replace(/-\d+$/, ""),
        run = runs.find((r) =>
          r.stages.some(
            (s) =>
              s.role === q.role &&
              (s.id === id || s.previousAttempts?.includes(id)),
          ),
        );
      const step = run?.stages.find(
        (s) =>
          s.role === q.role &&
          (s.id === id || s.previousAttempts?.includes(id)),
      );
      if (step && run) {
        q.project = run.project;
        q.runId = run.id;
        q.stepId = step.id;
      }
    }
    if (
      q.project &&
      !projects.some((p) => p.id === q.project) &&
      !runs.some((r) => r.project === q.project)
    )
      q.project = undefined;
  }
  const decisions = deriveApprovals(
    feed.messages.filter((m) => /^(?:오너|owner)$/i.test(m.from)),
  ).decisions;
  for (const m of feed.messages) {
    const role = asRole(m.from);
    if (!role) continue;
    const ask =
      m.statusKey === "오너승인대기" ||
      (m.to.some((t) => ["오너", "Owner"].includes(t)) && questionText(m.body));
    if (!ask) continue;
    const project =
      m.projectId ||
      projects.find((p) => {
        const t = projectTask(p, feed.tasks);
        return (
          t &&
          m.links.some(
            (l) =>
              l.url.replaceAll("-", "").split("?")[0] ===
              t.url.replaceAll("-", "").split("?")[0],
          )
        );
      })?.id;
    const id = digest("rt/" + m.rtId);
    all.set(id, {
      id,
      role,
      source: "Notion",
      url: "#doc/" + TEAM_NOTION_PAGE.replaceAll("-", ""),
      at: m.at.replace(" ", "T").replace(" KST", "+09:00"),
      topic: "팀 라운드테이블 · " + m.rtId,
      question: m.body,
      project,
      closed: !!decisions[m.rtId] || m.statusKey === "합의완료",
      via: m.relayedBy || undefined,
    });
  }
  const local = readLocalRoundtable(dir),
    localMessages = new Map(local.messages.map((m) => [m.rtId, m]));
  for (const j of local.jobs || []) {
    if (!j.resultRtId || j.status !== "completed") continue;
    const role = asRole(j.role),
      msg = localMessages.get(j.resultRtId),
      question = msg && questionText(msg.body);
    if (!question || !role) continue;
    const run = j.projectStep
      ? runs.find((r) =>
          r.stages.some(
            (s) =>
              s.id === j.chatId || s.previousAttempts?.includes(j.chatId || ""),
          ),
        )
      : undefined;
    const step = run?.stages.find(
      (s) => s.id === j.chatId || s.previousAttempts?.includes(j.chatId || ""),
    );
    const chat = j.chatId || j.id,
      id = digest("codex/" + j.id);
    all.set(id, {
      id,
      role,
      source: "로컬 Codex",
      url: run ? "#room/" + run.id + "/" + step!.id : "#chat/" + chat,
      at: j.updatedAt,
      topic: j.topic || "로컬 대화",
      question,
      project:
        run?.project ||
        sources.find((s) => s.kind === "chat" && s.id === chat)?.project,
      runId: run?.id,
      stepId: step?.id,
    });
  }
  const s = state(dir);
  return {
    android: androidStatus(dir, android),
    mobile: read<
      {
        role: ActiveRole;
        deliveryId: string;
        recipeId?: string;
        testedAt?: string;
        testDetail?: string;
      }[]
    >(dir, "mobile-report-connections.json", []).flatMap((c) => {
      const delivery = deliveries(dir).find(
        (d) => d.id === c.deliveryId && d.role === c.role && d.state === "sent",
      );
      if (!delivery?.threadId) return [];
      const reply = feed.mail
        .filter(
          (m) =>
            m.threadId === delivery.threadId &&
            m.id !== delivery.messageId &&
            Date.parse(m.at) > Date.parse(delivery.at) &&
            mailAuthor(m.from, m.sent === true, m.subject, m.snippet)?.role ===
              c.role,
        )
        .sort((a, b) => b.at.localeCompare(a.at))[0];
      return [
        {
          role: c.role,
          threadId: delivery.threadId,
          requestedAt: delivery.at,
          replyAt: reply?.at,
          recipeId: c.recipeId,
          testedAt: c.testedAt,
          testDetail: c.testDetail,
        } satisfies MobileReportConnection,
      ];
    }),
    items: [...all.values()]
      .map((i) => ({ ...i, read: !!seen[i.id] }))
      .sort((a, b) => b.at.localeCompare(a.at)),
    mailAt: idx.mailAt,
    notionAt: feed.notionAt || undefined,
    pageAt: idx.pageAt,
    mailIssue: s.mailIssue || mailStatus().issue,
    pageIssue: s.pageIssue,
    scanning: s.busy,
    remaining: s.remaining,
    pageBound: !!pageBinding(dir),
  };
}
export function captureQuestion(dir: string, input: {
  id: string; role: ActiveRole; question: string; project?: string; method: string;
}) {
  const id = digest("capture/" + input.id);
  const items = read<Item[]>(dir, capturedFile, []);
  if (items.some(q => q.id === id)) return id;
  if (input.project && !projectChoices(readTeamFeed(dir).tasks, readFolders(dir)).some(f => f.id === input.project)
      && !readRuns(dir).some(r => r.project === input.project)) throw Error("프로젝트 목록을 새로고침해 주세요.");
  items.push({
    id, role: input.role, source: "직접 보관", topic: input.method,
    at: new Date().toISOString(), question: input.question, project: input.project, url: "",
  });
  writeTeamJson(dir, capturedFile, items);
  return id;
}
export function markQuestion(dir: string, id: string, readValue: boolean) {
  if (!readQuestions(dir, false).items.some((i) => i.id === id))
    throw Error("질문을 다시 선택해 주세요.");
  const seen = read<Record<string, boolean>>(
    dir,
    "agent-question-reads.json",
    {},
  );
  if (readValue) seen[id] = true;
  else delete seen[id];
  writeTeamJson(dir, "agent-question-reads.json", seen);
}
