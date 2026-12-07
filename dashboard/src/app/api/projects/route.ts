import { readSourceRooms, bindSourceRoom } from "@/lib/source-rooms";
import { members } from "@/lib/kirio";
import { androidNotes } from "@/lib/android-notion";
import {activityStepNotes} from "@/lib/agent-activity";
import {
  readFolders,
  addFolder,
  readPreferences,
  setPreference,
} from "@/lib/project-folders";
import { readTeamFeed } from "@/lib/team-feed";
import { projectChoices } from "@/lib/project-plan";
import { NextResponse } from "next/server";
import { selectParticipants } from "@/lib/discussion";
import { getConfig } from "@/lib/env";
import { jsonError, normalizeText } from "@/lib/http";
import { projectServiceNotes } from "@/lib/project-notion";
import { workspaceOverview } from "@/lib/project-checklist";
import {serviceSetup} from '@/lib/service-setup';
import {agentTransports} from '@/lib/agent-transports';
import {teamConnectionIssue} from '@/lib/team-readiness';
import {
  createRun,
  addTurn,
  controlRun,
  readRuns,
  startProjectEngine,
  startScopedFinal,
} from "@/lib/project-engine";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local_only", "Windows 전용", 404);
  startProjectEngine(dir);
  const runs = readRuns(dir).reverse();
  const overview = new URL(request.url).searchParams.get("view") === "overview";
  return NextResponse.json({
    ...(overview ? workspaceOverview(runs) : { runs }),
    folders: readFolders(dir),
    preferences: readPreferences(dir),
    sources: readSourceRooms(dir),
    notes: overview ? projectServiceNotes(dir) : {...androidNotes(dir), ...projectServiceNotes(dir),...activityStepNotes(dir)},
  }, { headers: { "Cache-Control": "no-store" } });
}
export async function POST(req: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local_only", "Windows 전용", 404);
  if (
    req.headers.get("origin") !== new URL(req.url).origin &&
    req.headers.get("origin") !==
      "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT ?? "39217")
  )
    return jsonError("origin", "Hub 화면에서 실행해 주세요.", 403);
  const v = await req.json().catch(() => null);
  if (
    !v ||
    typeof v.id !== "string" ||
    !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v.id)
  )
    return jsonError("id", "실행 식별자 필요", 400);
  try {
    if (v.action === "bind" || v.action === "lifecycle") {
      const runs = readRuns(dir);
      if (
        !projectChoices(readTeamFeed(dir).tasks, readFolders(dir)).some(
          (p) => p.id === v.project,
        ) &&
        !runs.some((r) => r.project === v.project)
      )
        throw Error("프로젝트를 선택하세요.");
      if (v.action === "lifecycle")
        return NextResponse.json({
          preference: setPreference(dir, v.project, v.field, v.value),
        });
      if (
        runs.some((r) =>
          r.stages.some((s) =>
            v.kind === "mail"
              ? s.threadId === v.sourceId
              : s.id === v.sourceId || s.previousAttempts?.includes(v.sourceId),
          ),
        )
      )
        throw Error("이미 프로젝트에서 시작한 대화입니다.");
      return NextResponse.json({
        source: bindSourceRoom(dir, v.kind, v.sourceId, v.project),
      });
    }
    if (v.action === "folder") {
      return NextResponse.json({
        folder: addFolder(
          dir,
          v.id,
          normalizeText(v.title, 90),
          projectChoices(readTeamFeed(dir).tasks),
        ),
      });
    }
    if(v.action==="council"){
      const brief=normalizeText(v.brief,2000);
      if(!brief || !["operations","quant","contest","sns"].includes(v.track))throw Error("공동 목표와 프로젝트 분야를 선택하세요.");
      return NextResponse.json({run:createRun(dir,v.id,v.project,brief,"connected",members,{track:v.track,continuous:v.continuous===true,allowCode:v.allowCode===true})},{status:202});
    }
    if (v.action === "collaborate") {
      const brief = normalizeText(v.brief, 2000);
      if (!brief) throw Error("팀에 맡길 목표와 필요한 결과물을 입력하세요.");
      const roles = selectParticipants(v.roles);
      if(!readRuns(dir).some(run=>run.id===v.id)){
        const issue=teamConnectionIssue(roles,serviceSetup(dir),agentTransports(dir));
        if(issue)throw Error(issue);
      }
      return NextResponse.json({ run: createRun(dir, v.id, v.project, brief, "connected", roles,
        undefined, "project", undefined, false, true) }, { status: 202 });
    }
    if (v.action === "start") {
      if(v.contextKind!==undefined&&!["personal","project"].includes(v.contextKind))throw Error("개인 대화 또는 프로젝트 업무를 선택하세요.");
      const brief = normalizeText(v.brief, 2000);
      if (!brief || !["mail", "codex", "connected"].includes(v.mode))
        return jsonError("brief", "실행 방식과 새 요청을 입력하세요.", 400);
      return NextResponse.json(
        {
          run: createRun(
            dir,
            v.id,
            v.project,
            brief,
            v.mode,
            v.roles === undefined ? undefined : selectParticipants(v.roles),
            undefined,
            v.contextKind,
          ),
        },
        { status: 202 },
      );
    }
    if (v.action === "turn") {
      const brief = normalizeText(v.brief, 2000);
      if (
        !brief ||
        typeof v.turnId !== "string" ||
        !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v.turnId)
      )
        return jsonError("turn", "요청과 식별자를 확인하세요.", 400);
      addTurn(dir, v.id, v.turnId, brief, v.roles);
      return NextResponse.json({ ok: true }, { status: 202 });
    }
    if (v.action === "scoped-final") {
      if (typeof v.stepId !== "string" || typeof v.artifact !== "string" ||
          v.artifact.trim().length < 300 || v.artifact.length > 6000)
        return jsonError("scope", "기존 회차와 검증할 내부 초안을 보내세요.", 400);
      const roundId = await startScopedFinal(dir, v.id, v.stepId, v.artifact.trim());
      return NextResponse.json({roundId},{status:202});
    }
    if (!["pause", "resume", "resume-council", "accept", "retry", "clarify","extend","evidence","retry-code","share-notion-evidence","propose-plan-change","propose-workflow","continue-instinct-mail"].includes(v.action))
      return jsonError("action", "지원하지 않는 동작입니다.", 400);
    controlRun(dir, v.id, v.action, v.stepId, normalizeText(v.answer, 4000));
    return NextResponse.json({ ok: true });
  } catch (e) {
    return jsonError(
      "project",
      e instanceof Error ? e.message : "프로젝트 처리 실패",
      409,
    );
  }
}
