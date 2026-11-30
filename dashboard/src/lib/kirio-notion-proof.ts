import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { androidJobs } from "./android-bridge";
import { callConnectedApp } from "./codex-apps";
import { projectServiceNote } from "./project-notion";
import { councilResult, evidenceSource, isBallot, members, roundSteps, type Meeting } from "./kirio";
import { completedPacket, type ProjectRun, type Step } from "./project-plan";
import { activityJournal, activityRecordMatches, type ActivityEntry } from "./agent-activity";
import {archiveEnabled,archivedPage,archiveState,readArchiveRecords} from "./notion-archive";

async function archivedText(dir:string,run:ProjectRun,rounds:Meeting[],extra:string[]=[]){
  const steps=new Set(rounds.flatMap(round=>roundSteps(run,round).map(step=>step.id)));
  const keys=activityJournal(dir).filter(row=>row.runId===run.id&&row.direction==="incoming"&&!row.reference&&row.stepId&&steps.has(row.stepId)).map(row=>"AUTOSS-ACTIVITY-V2 "+row.id);
  const pages=await readArchiveRecords(dir,[...keys,...extra]);return pages.map(page=>page.text).join("\n\n");
}

// Notion renders line breaks and escapes Markdown punctuation when a page is fetched.
function displayText(value: string) {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/\\([^\p{L}\p{N}\s])/gu, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}
export function compareNotionRecord(
  page: string,
  marker: string,
  local: string,
) {
  const requestId=marker.split(" ")[1]?.split(":")[0];
  const notes=page.replace(/\r\n/g,"\n").split(/(?=^## (?:실제 (?:Cue|Pickle|Vooy|Dot|Instinct|Poke) (?:앱 · 요청과 응답|연결 서비스 · 프로젝트 회신)|Kirio · [^\n]+)$)/m).filter(note=>
    /^## 실제 (?:Cue|Pickle|Vooy|Dot|Instinct|Poke) (?:앱 · 요청과 응답|연결 서비스 · 프로젝트 회신)\s*$/m.test(note.split("\n",1)[0]) &&
    note.includes("\n요청 ID: "+requestId+"\n") && note.split("\n").includes(marker)
  );
  if(notes.length!==1)return false;
  const note=notes[0];
  const index=note.indexOf("\n"+marker);
  if (
    index < 0 ||
    note.split("\n").filter(line=>line===marker).length!==1 ||
    !local.trim()
  )
    return false;
  const preceding = note.slice(0, index);
  const app = "### 실제 앱 답변",
    service = "### 실제 완료 회신";
  const start = Math.max(
    preceding.lastIndexOf(app),
    preceding.lastIndexOf(service),
  );
  if (start < 0) return false;
  const heading = preceding.startsWith(app, start) ? app : service;
  return (
    displayText(preceding.slice(start + heading.length)) === displayText(local)
  );
}
export async function notionRoundEvidence(
  dir: string,
  run: ProjectRun,
  round: Meeting,
) {
  const source = evidenceSource(run, round);
  if (!source) return "대조할 원래 회차가 없습니다.";
  const report = await notionMeetingEvidence(dir, run, source);
  if (!isBallot(round.agenda) || !allNotionBodiesMatch(report)) return report;
  const rounds = run.council!.rounds;
  const earlier = rounds.slice(0, rounds.indexOf(round));
  const plan = round.agenda === "finalVote"
    ? earlier.findLast(item => item.agenda === "planVote" && item.closed && item.locked) : undefined;
  const review = earlier.find(item => item.id === round.sourceId && item.agenda === "evidence" && item.closed);
  const [planProof, reviewProof] = await Promise.all([
    plan ? notionMeetingEvidence(dir, run, plan) : undefined,
    review ? notionMeetingEvidence(dir, run, review) : undefined,
  ]);
  if (planProof && !allNotionBodiesMatch(planProof)) throw Error("확정 계획의 실제 표결 원문 대조 대기");
  if (reviewProof && !allNotionBodiesMatch(reviewProof)) throw Error("추가 검토의 실제 회신 원문 대조 대기");
  const links = (proof: string) => [...new Set(proof.split("\n").slice(4).flatMap(line => line.match(/https:\/\/www\.notion\.so\/[a-f\d]{32}/gi) || []))];
  return [
    ...(plan && planProof ? ["이번 최종 산출물의 저장 검증", report,
    "직접 열어 보지 못한 경우 확인 출처를 Hub 원본 대조로 기록하세요. 현재 안건의 완료를 막는 구체적인 근거가 있을 때만 BLOCK 또는 RISK로 표시하세요.",
    "앞서 확정된 계획 및 완료 범위의 표결", "계획 표결 회차 " + plan.id,
    "결정 결과 · " + plan.outcome,
    "Hub가 이 계획 표결에 실제로 제출된 여섯 표를 Notion 저장 원문과 따로 대조했습니다. " +
      (run.council!.internalDraft ? "확정된 초안의 완료 조건을 실제 산출물에 대조하세요." :
        "아래 제안에 있던 승인 조건은 이 표결에서 확인하고, 사용성 시험의 실시 여부는 실제 결과에서 별도로 확인하세요."),
    ...links(planProof)] : [report]),
    ...(review && reviewProof ? ["추가 검토 회차 " + review.id + " · Hub가 실제 검토 답변 6건을 Notion 원문과 대조했습니다.", ...links(reviewProof)] : []),
  ].join("\n");
}
export async function notionMeetingEvidence(dir:string,run:ProjectRun,source:Meeting){
  const { pageId } = JSON.parse(
    readFileSync(join(dir, "service-control.json"), "utf8"),
  );
  if (!pageId) return "운영 기록 페이지 연결 대기";
  const page = archiveEnabled(dir) ? {text:await archivedText(dir,run,[source])} : await callConnectedApp<{ text: string }>("notion.fetch", {id:pageId});
  const rows = compareRound(run, source, page.text, androidJobs(dir), activityJournal(dir));
  return [
    "Hub의 Notion 원본 재조회 · " + new Date().toISOString(),
    "https://www.notion.so/" + String(archiveState(dir)?.rootPageId||pageId).replaceAll("-", ""),
    "대상 회차 " + source.id,
    "각 요청 표지와 실제 수신 원문 전체를 대조했습니다. V2 보관본은 원문 코드 블록 전체와 줄바꿈만 대조하며, 이전 보관본은 표시용 공백과 Markdown 변환을 정규화합니다. 이 결과는 해당 회차의 기록만 검증합니다.",
    ...rows.map(row => row.role + " · " + (row.proved ? "서비스 원문과 Notion 본문 일치" : "조회 자료에서 전체 본문 일치 미확인") + " · " + row.marker + (archivedPage(dir,row.marker)?" · https://www.notion.so/"+archivedPage(dir,row.marker)!.replaceAll("-",""):"")),
  ].join("\n");
}

export function containsNotionReviewDraft(page: string, requestId: string) {
  const sections: string[][] = [];
  let section: string[] | undefined;
  let fence = "";
  for (const line of page.split(/\r?\n/)) {
    if (fence) {
      if (line.trim() === fence) fence = "";
      continue;
    }
    const openingFence = /^\s*(`{3,}|~{3,})[^`~]*$/.exec(line);
    if (openingFence) {
      fence = openingFence[1];
      continue;
    }
    if (/^#{1,2} /.test(line)) {
      section = /^## 추가 근거 검토(?:\s|$)/.test(line) ? [] : undefined;
      if (section) sections.push(section);
    } else {
      section?.push(displayText(line));
    }
  }
  const matching = sections.filter(lines => lines.includes("request_id · " + requestId) ||
    lines.includes("request_id: " + requestId));
  if (matching.length !== 1) return false;
  const [lines] = matching;
  const verified = lines.findIndex(line => line.startsWith("VERIFIED:"));
  const artifact = lines.findIndex(line => /^ARTIFACT:\s*\S/.test(line));
  return verified >= 0 && artifact > verified &&
    (lines[verified].slice("VERIFIED:".length).trim().length > 0 || lines.slice(verified + 1, artifact).some(Boolean));
}

export async function readNotionReviewDraft(dir: string, run: ProjectRun, step: Step): Promise<Step["notionReviewDraft"]> {
  const job = androidJobs(dir).find(item => item.id === step.androidJobId && item.role === step.role &&
    item.origin?.runId === run.id && item.origin.stepId === step.id && item.state === "submitted");
  if (!job) return;
  const sent = activityJournal(dir).find(item => item.runId === run.id && item.stepId === step.id &&
    item.jobId === job.id && item.role === step.role && item.direction === "outgoing" && !item.reference);
  if (!sent) return;
  const [page] = await readArchiveRecords(dir, ["AUTOSS-ACTIVITY-V2 " + sent.id]);
  if (page && /^[a-f0-9-]{36}$/i.test(page.pageId) && activityRecordMatches(page.text, sent) &&
      containsNotionReviewDraft(page.text, step.id)) {
    return { jobId:job.id, pageId:page.pageId, checkedAt:new Date().toISOString() };
  }
}

export function activityReplyProof(page:string, run:ProjectRun, step:Step, body:string, records:ActivityEntry[]) {
  return records.find(row=>row.runId===run.id && row.stepId===step.id && row.role===step.role &&
    row.direction==="incoming" && !row.reference &&
    (row.body===body || (!!step.result && completedPacket(row.body,step.id,step.role)===step.result)) && activityRecordMatches(page,row));
}
function compareRound(run: ProjectRun, source: Meeting, page: string, jobs: ReturnType<typeof androidJobs>, records:ActivityEntry[], completedOnly = false) {
  return roundSteps(run, source).filter(step => !completedOnly || step.status === "done").map((step) => {
    const job =
      step.androidJobId &&
      jobs.find(
        (j) =>
          j.id === step.androidJobId &&
          j.origin?.runId === run.id &&
          j.role === step.role &&
          j.state === "reply",
      );
    const body = step.androidJobId ? (job && job.reply) || "" : step.result || "";
    const digest = createHash("sha256").update(body).digest("hex").slice(0, 20);
    const marker = job
      ? `ANDROID-REPLY ${job.id}:${digest}`
      : projectServiceNote(run, step)?.marker;
    const exact=body && activityReplyProof(page,run,step,body,records);
    return { role: step.role, marker: exact ? "AUTOSS-ACTIVITY-V2 "+exact.id : marker || step.id, proved: !!exact || (!!marker && compareNotionRecord(page, marker, body)) };
  });
}

export async function verifyScopedEvidence(dir: string, run: ProjectRun, steps: Step[]) {
  const records = activityJournal(dir);
  const native = androidJobs(dir);
  const rows = steps.map(step => {
    const job = native.find(item => item.id === step.androidJobId && item.role === step.role &&
      item.origin?.runId === run.id && item.origin.stepId === step.id && item.state === "reply");
    if (!job?.reply || completedPacket(job.reply, step.id, step.role) !== step.result) return;
    const record = records.find(row => row.runId === run.id && row.stepId === step.id &&
      row.role === step.role && row.jobId === job.id && row.direction === "incoming" && !row.reference && row.body === job.reply);
    if (!record) return;
    const key="AUTOSS-ACTIVITY-V2 " + record.id;
    const pageId=archivedPage(dir,key);
    return pageId ? { role:step.role, key, record, pageId } : undefined;
  });
  if (rows.some(row => !row)) return;
  const pages = await readArchiveRecords(dir, rows.flatMap(row => row ? [row.key] : []));
  if (rows.some(row => !row || !pages.some(page => page.pageId === row.pageId && activityRecordMatches(page.text,row.record)))) return;
  return rows.flatMap(row => row ? [row.role + " · 서비스 원문과 Notion 본문 일치 · " +
    "https://www.notion.so/" + row.pageId.replaceAll("-", "") + " · 요청 " + row.record.stepId] : []);
}

export async function verifyCouncilArchive(dir: string, run: ProjectRun) {
  const result = councilResult(run);
  if (!result) return;
  const { pageId } = JSON.parse(readFileSync(join(dir, "service-control.json"), "utf8"));
  const scope = result.vote.scopedFinal;
  const rounds = run.council!.rounds.filter(r => r.closed && (!scope || r.id === scope.sourceId || r.scopedFinal?.sourceId === scope.sourceId));
  const page=archiveEnabled(dir)?{text:await archivedText(dir,run,rounds,[...rounds.map(r=>"KIRIO-ROUND "+r.id),"KIRIO-COMPLETE "+result.vote.id])}:await callConnectedApp<{text:string}>("notion.fetch",{id:pageId});
  const jobs = androidJobs(dir), lines = page.text.split(/\r?\n/);
  const records=activityJournal(dir);
  const legacyRounds = run.council!.internalDraft ? rounds.filter(r => r.production) : [];
  const legacyUnanswered = legacyRounds.flatMap(r => roundSteps(run, r)).filter(s => s.status !== "done").length;
  const receipts = scope
    ? [...compareRound(run, result.vote, page.text, jobs, records, true),
        ...((await verifyScopedEvidence(dir,run,run.stages.filter(step=>scope.evidenceIds.includes(step.id))))?.map(() => ({proved:true})) ?? [])]
    : rounds.flatMap(r => compareRound(run, r, page.text, jobs, records, legacyRounds.includes(r)));
  const minutes = rounds.filter(r => lines.filter(line => line === "KIRIO-ROUND " + r.id).length === 1).length;
  const marker = "KIRIO-COMPLETE " + result.vote.id;
  const expected = [...result.contributions.map(e => e.role + " · " + (e.item || e.body)),
    ...result.votes.map(e => e.role + " · " + e.choice + "\n" + e.body), result.vote.outcome || ""];
  const resultMatched = compareCouncilResultSummary(page.text, marker, expected);
  const matched = receipts.filter(s => s.proved).length;
  return { voteId: result.vote.id, checked: new Date().toISOString(),
    complete: matched === (scope ? result.votes.length + scope.evidenceIds.length : receipts.length) &&
      matched === receipts.length && minutes === rounds.length && resultMatched,
    matched, receipts: scope ? result.votes.length + scope.evidenceIds.length : receipts.length, minutes, rounds: rounds.length, resultMatched,
    ...(legacyRounds.length ? {legacyUnanswered} : {}) };
}

export function compareCouncilResultSummary(page: string, marker: string, expected: string[]) {
  const sections = page.split(/^## Kirio · 최종 산출물\s*$/m).slice(1)
    .map(section => section.split(/^## (?:실제 (?:Cue|Pickle|Vooy|Dot|Instinct|Poke) (?:앱 · 요청과 응답|연결 서비스 · 프로젝트 회신)|Kirio · [^\n]+)$/m)[0])
    .filter(section => section.split(/\r?\n/).includes(marker));
  if (sections.length !== 1 || sections[0].split(/\r?\n/).filter(line => line === marker).length !== 1) return false;
  // Notion can render bare URLs as inline links or page mentions in the summary.
  const summaryText = (value: string) => displayText(value
    .replace(
      /<mention url="https:\/\/app\.notion\.com\/p\/([a-f\d]{32})">[^<\r\n]*<\/mention>/gi,
      (_match, id: string) => "https://www.notion.so/" + id.toLowerCase(),
    )
    .replace(/\[(https?:\/\/[^\s\[\]<>]+)]\(\1\)/g, "$1"),
  );
  const actual = summaryText(sections[0]);
  return expected.every(part => actual.includes(summaryText(part)));
}

export function allNotionBodiesMatch(report: string) {
  const lines = report.split("\n");
  return members.every(role => lines.some(line =>
    line.startsWith(role + " · 서비스 원문과 Notion 본문 일치 · ")
  ));
}
