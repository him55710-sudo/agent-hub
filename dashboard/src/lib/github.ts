import { getConfig, repoUrl } from "./env";
import type { CodexRun } from "./types";

const GH_API = "https://api.github.com";

type GhRun = {
  id: number;
  run_number?: number;
  display_title?: string;
  name?: string;
  status?: string;
  conclusion?: string | null;
  created_at?: string;
  updated_at?: string;
  html_url?: string;
  head_branch?: string;
  event?: string;
  actor?: { login?: string } | null;
};

function headers(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
    "User-Agent": "agent-hub-dashboard",
  };
}

export function githubReady(): boolean {
  return Boolean(getConfig().githubToken);
}

export function workflowUrl(repo: string, workflow: string): string {
  return `${repoUrl(repo)}/actions/workflows/${workflow}`;
}

export function runsUrl(repo: string, workflow: string): string {
  return `${workflowUrl(repo, workflow)}?query=branch%3Amain`;
}

export type RunsResult =
  | { ok: true; runs: CodexRun[] }
  | { ok: false; status: number; message: string };

export async function listCodexRuns(limit = 8): Promise<RunsResult> {
  const { githubToken, githubRepo, codexWorkflow } = getConfig();
  if (!githubToken) {
    return { ok: false, status: 0, message: "GITHUB_TOKEN 이 설정되지 않았습니다." };
  }

  const url = `${GH_API}/repos/${githubRepo}/actions/workflows/${encodeURIComponent(
    codexWorkflow,
  )}/runs?per_page=${Math.min(Math.max(limit, 1), 30)}&exclude_pull_requests=true`;

  try {
    const response = await fetch(url, {
      headers: headers(githubToken),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      const body = await response.text();
      let message = `GitHub API ${response.status}`;
      if (response.status === 404) {
        message = `워크플로 ${codexWorkflow} 를 찾을 수 없습니다. .github/workflows/${codexWorkflow} 가 main 에 있는지, Actions 권한이 있는 토큰인지 확인하세요.`;
      } else if (response.status === 401) {
        message = "GITHUB_TOKEN 이 만료되었거나 유효하지 않습니다.";
      } else if (response.status === 403) {
        message = "토큰에 Actions 읽기 권한이 없습니다(403).";
      }
      const hideBody = response.status === 401 || response.status === 403;
      const compact = body.replace(/\s+/g, " ").trim().slice(0, 160);
      return {
        ok: false,
        status: response.status,
        message: hideBody || !compact ? message : `${message} · ${compact}`,
      };
    }

    const data = (await response.json()) as { workflow_runs?: GhRun[] };
    const runs: CodexRun[] = (data.workflow_runs ?? []).map((run) => ({
      id: run.id,
      runNumber: run.run_number ?? 0,
      title: run.display_title?.trim() || run.name || "(제목 없음)",
      status: run.status ?? "unknown",
      conclusion: run.conclusion ?? null,
      createdAt: run.created_at ?? "",
      updatedAt: run.updated_at ?? "",
      url: run.html_url ?? workflowUrl(githubRepo, codexWorkflow),
      branch: run.head_branch ?? "",
      event: run.event ?? "",
      actor: run.actor?.login ?? null,
    }));

    return { ok: true, runs };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      message: `GitHub 연결 실패: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export type DispatchResult =
  | { ok: true; runId: number | null; runUrl: string | null }
  | { ok: false; status: number; message: string };

/**
 * codex-runner.yml 을 workflow_dispatch 로 실행합니다.
 * 실제 Codex 프로세스는 오너 Windows PC 의 self-hosted 러너에서 돕니다.
 */
export async function dispatchCodexRun(input: {
  taskPrompt: string;
  targetRepo?: string;
  rtId?: string;
}): Promise<DispatchResult> {
  const { githubToken, githubRepo, codexWorkflow } = getConfig();
  if (!githubToken) {
    return { ok: false, status: 0, message: "GITHUB_TOKEN 이 설정되지 않았습니다." };
  }

  const before = await listCodexRuns(1);
  const beforeId = before.ok ? (before.runs[0]?.id ?? 0) : 0;

  try {
    const response = await fetch(
      `${GH_API}/repos/${githubRepo}/actions/workflows/${encodeURIComponent(codexWorkflow)}/dispatches`,
      {
        method: "POST",
        headers: headers(githubToken),
        body: JSON.stringify({
          ref: "main",
          inputs: {
            task_prompt: input.taskPrompt,
            target_repo: input.targetRepo ?? githubRepo,
            rt_id: input.rtId ?? "",
          },
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      },
    );

    if (!response.ok && response.status !== 204) {
      const body = await response.text();
      let message = `GitHub workflow_dispatch 실패 (${response.status})`;
      if (response.status === 404) {
        message =
          "워크플로를 찾을 수 없습니다. .github/workflows/" +
          codexWorkflow +
          " 가 main 에 있고 토큰에 Actions:write 권한이 있는지 확인하세요.";
      } else if (response.status === 401) {
        message = "GITHUB_TOKEN 이 만료되었거나 유효하지 않습니다(401).";
      } else if (response.status === 403) {
        message = "토큰에 Actions 실행 권한이 없습니다(403).";
      } else if (response.status === 422) {
        message = "워크플로 입력값이 거부되었습니다(422). 입력 스키마를 확인하세요.";
      }
      const hideBody = response.status === 401 || response.status === 403;
      const compact = body.replace(/\s+/g, " ").trim().slice(0, 160);
      return {
        ok: false,
        status: response.status,
        message: hideBody || !compact ? message : `${message} · ${compact}`,
      };
    }
  } catch (error) {
    return {
      ok: false,
      status: 0,
      message: `GitHub 연결 실패: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  // 방금 만든 run 을 찾아 바로 링크를 돌려줍니다 (최대 3회, 1.2초 간격).
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const after = await listCodexRuns(3);
    if (after.ok) {
      const fresh = after.runs.find((run) => run.id > beforeId);
      if (fresh) return { ok: true, runId: fresh.id, runUrl: fresh.url };
    }
  }

  return { ok: true, runId: null, runUrl: workflowUrl(githubRepo, codexWorkflow) };
}
