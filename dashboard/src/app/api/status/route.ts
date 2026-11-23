import { NextResponse } from "next/server";
import { AGENTS } from "@/lib/agents";
import { getConfig, repoUrl, roundtableUrl } from "@/lib/env";
import type { AgentStatus, StatusResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const config = getConfig();

  const notionOn = Boolean(config.notionToken);
  const pokeOn = Boolean(config.pokeKey);
  const githubOn = Boolean(config.githubToken);

  const agents: AgentStatus[] = AGENTS.map((agent) => {
    if (agent.dependsOn === "notion") {
      return {
        key: agent.key,
        online: notionOn,
        detail: notionOn ? "라운드테이블 경유 (서버 토큰 설정됨)" : "NOTION_TOKEN 없음",
      };
    }
    if (agent.dependsOn === "poke") {
      return {
        key: agent.key,
        online: pokeOn,
        detail: pokeOn ? "Poke Inbound API 설정됨" : "POKE_API_KEY 없음",
      };
    }
    return {
      key: agent.key,
      online: false,
      detail: "연락 경로 지정 전 (Cue·Pickle 대행 기록)",
    };
  });

  const payload: StatusResponse = {
    ok: true,
    checkedAt: new Date().toISOString(),
    notion: {
      configured: notionOn,
      target: config.roundtableId,
      hint: notionOn
        ? "라운드테이블 읽기·쓰기 가능"
        : "NOTION_TOKEN 을 dashboard/.env.local 에 넣으세요",
      roundtableId: config.roundtableId,
      roundtableUrl: roundtableUrl(config.roundtableId),
    },
    poke: {
      configured: pokeOn,
      target: "아이메시지 (Poke Inbound API)",
      hint: pokeOn ? "오너 아이메시지로 즉시 전달 가능" : "POKE_API_KEY 를 넣으면 켜집니다",
    },
    github: {
      configured: githubOn,
      target: config.githubRepo,
      hint: githubOn
        ? "Codex 러너 실행·모니터 가능"
        : "GITHUB_TOKEN(Actions:write)을 넣으면 켜집니다",
      repo: config.githubRepo,
      workflow: config.codexWorkflow,
      repoUrl: repoUrl(config.githubRepo),
      runsUrl: `${repoUrl(config.githubRepo)}/actions/workflows/${config.codexWorkflow}`,
    },
    passcode: { enabled: Boolean(config.passcode) },
    agents,
    codexRunner: {
      label: "Windows PC · self-hosted",
      note: "오너 PC에서 도는 codex-runner.yml (러너가 켜져 있을 때만 실행)",
    },
  };

  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
}
