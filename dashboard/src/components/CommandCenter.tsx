"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_POLL_MS, POLL_STORAGE_KEY } from "@/lib/constants";
import type {
  CodexRunsResponse,
  DispatchResponse,
  DispatchTarget,
  DispatchType,
  LocalJobsResponse,
  RoundtableResponse,
  StatusResponse,
} from "@/lib/types";
import AgentRoster from "./AgentRoster";
import ApprovalQueue from "./ApprovalQueue";
import CodexPanel, { CodexRunModal } from "./CodexPanel";
import Composer from "./Composer";
import LocalJobsPanel from "./LocalJobsPanel";
import RoundtablePanel from "./RoundtablePanel";
import TopBar from "./TopBar";
import { cn, IconCheck, IconX } from "./ui";

type Toast = { id: number; kind: "ok" | "error" | "info"; title: string; detail?: string };

type JsonResult<T> = { status: number; data: T | null; error: string | null };

async function fetchJson<T>(url: string, init?: RequestInit): Promise<JsonResult<T>> {
  try {
    const response = await fetch(url, {
      ...init,
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });

    if (response.status === 401 && typeof window !== "undefined") {
      window.location.assign("/login");
      return { status: 401, data: null, error: "인증이 필요합니다." };
    }

    let data: T | null = null;
    try {
      data = (await response.json()) as T;
    } catch {
      data = null;
    }

    const error =
      !response.ok && data && typeof data === "object" && "error" in data
        ? String((data as { error?: unknown }).error ?? "")
        : !response.ok
          ? `요청 실패 (${response.status})`
          : null;

    return { status: response.status, data, error };
  } catch (error) {
    return {
      status: 0,
      data: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export default function CommandCenter({ localMode }: { localMode: boolean }) {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [roundtable, setRoundtable] = useState<RoundtableResponse | null>(null);
  const [rtError, setRtError] = useState<string | null>(null);
  const [runs, setRuns] = useState<CodexRunsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [decidingRtId, setDecidingRtId] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [pollMs, setPollMs] = useState<number>(DEFAULT_POLL_MS);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [runnerOpen, setRunnerOpen] = useState(false);
  const [localJobs, setLocalJobs] = useState<LocalJobsResponse | null>(null);
  const toastSeq = useRef(0);
  const refreshSeq = useRef(0);

  const pushToast = useCallback((kind: Toast["kind"], title: string, detail?: string) => {
    toastSeq.current += 1;
    const id = toastSeq.current;
    setToasts((prev) => [...prev.slice(-2), { id, kind, title, detail }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((toast) => toast.id !== id));
    }, kind === "error" ? 12_000 : 7_000);
  }, []);

  const loadStatus = useCallback(async () => {
    const result = await fetchJson<StatusResponse>("/api/status");
    if (result.data && result.data.ok) setStatus(result.data);
  }, []);

  const refresh = useCallback(async (manual = false) => {
    const sequence = ++refreshSeq.current;
    if (manual) setRefreshing(true);
    try {
      const [rt, runList, jobs] = await Promise.all([
        fetchJson<RoundtableResponse>(localMode ? "/api/roundtable?limit=200" : "/api/roundtable?limit=120"),
        localMode ? null : fetchJson<CodexRunsResponse>("/api/codex-runs?limit=6"),
        localMode ? fetchJson<LocalJobsResponse>("/api/local-jobs") : null,
      ]);
      if (sequence !== refreshSeq.current) return;

      if (rt.data && rt.data.ok) {
        setRoundtable(rt.data);
        setRtError(null);
      } else {
        setRtError(rt.error ?? "라운드테이블 응답을 읽지 못했습니다.");
      }

      if (runList?.data?.ok) setRuns(runList.data);
      if (jobs?.data?.ok) setLocalJobs(jobs.data);
      setLastUpdated(new Date());
    } finally {
      if (sequence === refreshSeq.current) {
        setRefreshing(false);
        setLoading(false);
      }
    }
  }, [localMode]);

  /* 최초 로드 + 60초마다 통합 상태 갱신 */
  useEffect(() => {
    void loadStatus();
    void refresh();
    if (localMode) return;
    const timer = setInterval(() => void loadStatus(), 60_000);
    return () => clearInterval(timer);
  }, [loadStatus, localMode, refresh]);

  /* 자동 새로고침 */
  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, localMode ? 3000 : pollMs);
    return () => clearInterval(timer);
  }, [autoRefresh, localMode, pollMs, refresh]);

  /* 탭으로 돌아오면 즉시 한 번 갱신 */
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && autoRefresh) void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [autoRefresh, refresh]);

  /* 새로고침 주기 기억 */
  useEffect(() => {
    const stored = window.localStorage.getItem(POLL_STORAGE_KEY);
    const parsed = stored ? Number(stored) : Number.NaN;
    if (Number.isFinite(parsed) && parsed >= 5000) setPollMs(parsed);
  }, []);

  const changePoll = useCallback((ms: number) => {
    setPollMs(ms);
    setAutoRefresh(true);
    window.localStorage.setItem(POLL_STORAGE_KEY, String(ms));
  }, []);

  const send = useCallback(
    async (payload: {
      target: DispatchTarget;
      type: DispatchType;
      message: string;
      priority: string;
    }): Promise<boolean> => {
      setSending(true);
      try {
        if (localMode && payload.type === "Codex 실행") {
          const result = await fetchJson<{ ok: boolean; rtId: string; count: number }>("/api/local-jobs", {
            method: "POST", body: JSON.stringify(payload),
          });
          if (!result.data?.ok) {
            pushToast("error", "Codex 작업을 맡기지 못했습니다", result.error ?? "연결 상태를 확인하세요.");
            return false;
          }
          pushToast("ok", `${result.data.rtId} · ${result.data.count}개 역할에 작업을 맡겼습니다`);
          await refresh();
          return true;
        }
        const result = await fetchJson<DispatchResponse>("/api/dispatch", {
          method: "POST",
          body: JSON.stringify(payload),
        });

        if (Array.isArray(result.data?.results)) {
          const detail = result.data.results
            .map((channel) =>
              channel.status === "ok"
                ? `${channel.channel} ✓`
                : channel.status === "skipped"
                  ? `${channel.channel} —`
                  : `${channel.channel} ✗`,
            )
            .join(" · ");
          pushToast(result.data.ok ? "ok" : "error", result.data.message, detail);
        } else {
          pushToast("error", localMode ? "저장 실패" : "발송 실패", result.error ?? "응답이 없습니다.");
        }

        await refresh();
        return Boolean(result.data?.ok);
      } finally {
        setSending(false);
      }
    },
    [localMode, pushToast, refresh],
  );

  const decide = useCallback(
    async (rtId: string, decision: "APPROVED" | "REJECTED", title: string) => {
      setDecidingRtId(rtId);
      try {
        const result = await fetchJson<{ ok: boolean; rtId: string; targetRt: string }>(
          "/api/approvals",
          {
            method: "POST",
            body: JSON.stringify({ rtId, decision, title }),
          },
        );

        if (result.data?.ok) {
          pushToast(
            "ok",
            `${rtId} ${decision === "APPROVED" ? "승인" : "반려"} 기록`,
            `${result.data.rtId} 로 라운드테이블에 남겼습니다.`,
          );
        } else {
          pushToast("error", "승인 기록 실패", result.error ?? "알 수 없는 오류");
        }

        await refresh();
      } finally {
        setDecidingRtId(null);
      }
    },
    [pushToast, refresh],
  );

  const runCodex = useCallback(
    async (prompt: string) => {
      setSending(true);
      try {
        const result = await fetchJson<DispatchResponse>("/api/dispatch", {
          method: "POST",
          body: JSON.stringify({
            target: "Codex",
            type: "Codex 실행",
            message: prompt,
            priority: "보통",
          }),
        });

        if (Array.isArray(result.data?.results)) {
          pushToast(result.data.ok ? "ok" : "error", result.data.message);
        } else {
          pushToast("error", "Codex 실행 요청 실패", result.error ?? "응답이 없습니다.");
        }

        setRunnerOpen(false);
        await refresh();
        setTimeout(() => void refresh(), 5000);
      } finally {
        setSending(false);
      }
    },
    [pushToast, refresh],
  );

  const pending = roundtable?.approvals.pending ?? [];
  const decisions = roundtable?.approvals.decisions ?? {};
  const roundtableUrl =
    status?.notion.roundtableUrl ?? "https://app.notion.com/p/421f4aa1401481ffbb5ce9e412bdf442";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <TopBar
        localMode={localMode}
        status={status}
        lastUpdated={lastUpdated}
        autoRefresh={autoRefresh}
        pollMs={pollMs}
        loading={refreshing}
        pendingCount={pending.length}
        onChangePoll={changePoll}
        onToggleAuto={() => setAutoRefresh((prev) => !prev)}
        onRefresh={() => {
          void loadStatus();
          void refresh(true);
        }}
      />

      {!localMode && status && !status.notion.configured ? (
        <div className="flex shrink-0 items-start gap-2 border-b border-amber-500/25 bg-amber-500/[0.07] px-4 py-1.5 text-[11px] text-amber-100">
          <span className="mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" />
          <p className="leading-relaxed">
            <span className="font-semibold">Notion 토큰이 없습니다.</span> 라운드테이블 읽기·쓰기가
            꺼져 있습니다. <span className="font-mono">dashboard/.env.local</span> 에{" "}
            <span className="font-mono">NOTION_TOKEN</span> 을 넣고 서버를 다시 시작하세요.
          </p>
        </div>
      ) : null}

      <main className={cn(
        "grid min-h-0 flex-1 gap-2.5 overflow-y-auto p-2.5 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_420px]",
        !localMode && "lg:overflow-hidden",
      )}>
        <div className="flex min-h-0 flex-col gap-2.5">
          <div className={cn("flex min-h-[52vh] flex-col lg:flex-1", localMode ? "lg:min-h-[300px]" : "lg:min-h-0")}>
            <RoundtablePanel
              messages={roundtable?.messages ?? []}
              loading={loading}
              error={rtError}
              maxRt={roundtable?.maxRt ?? null}
              truncated={roundtable?.truncated ?? false}
              total={roundtable?.total ?? 0}
              autoRefresh={autoRefresh}
              roundtableUrl={localMode ? undefined : roundtableUrl}
              onCopy={localMode ? async (body) => {
                try {
                  await navigator.clipboard.writeText(body);
                  pushToast("ok", "클립보드에 복사했습니다");
                } catch {
                  pushToast("error", "복사 실패", "본문을 선택해 Ctrl+C로 복사하세요.");
                }
              } : undefined}
              onRetry={() => void refresh(true)}
            />
          </div>
          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 backdrop-blur">
            <Composer localMode={localMode} codexReady={localJobs?.connection.ready ?? false} status={status} busy={sending} onSend={send} />
          </div>
        </div>

        <div className="flex min-h-0 flex-col gap-2.5">
          {localMode ? <LocalJobsPanel data={localJobs} onJump={(rtId) => {
            const card = document.getElementById(rtId);
            if (card) {
              card.scrollIntoView({ block: "nearest" });
              card.focus({ preventScroll: true });
            } else pushToast("info", `${rtId} · 전체 내용은 기록 백업에서 확인할 수 있습니다.`);
          }} /> : <AgentRoster localMode={false} status={status} className="shrink-0" />}
          <ApprovalQueue
            items={pending}
            localMode={localMode}
            decisions={decisions}
            busyRtId={decidingRtId}
            onDecide={decide}
            className={cn("lg:flex-1", localMode ? "min-h-[190px]" : "min-h-[220px] lg:min-h-0")}
          />
          {!localMode ? <CodexPanel
            configured={Boolean(runs?.configured)}
            runs={runs?.runs ?? []}
            message={runs?.message ?? null}
            loading={loading}
            workflowUrl={
              runs?.workflowUrl ??
              status?.github.runsUrl ??
              "https://github.com/him55710-sudo/agent-hub/actions"
            }
            onOpenRunner={() => setRunnerOpen(true)}
            className="min-h-[220px] lg:min-h-0 lg:flex-1"
          /> : null}
        </div>
      </main>

      {!localMode ? <CodexRunModal
        open={runnerOpen}
        busy={sending}
        defaultRepo={status?.github.repo ?? "him55710-sudo/agent-hub"}
        onClose={() => setRunnerOpen(false)}
        onRun={runCodex}
      /> : null}

      <div aria-live="polite" className="pointer-events-none fixed bottom-3 right-3 z-40 flex w-[min(360px,calc(100vw-24px))] flex-col gap-1.5">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={cn(
              "pointer-events-auto animate-fade-in rounded-xl border px-3 py-2 shadow-xl backdrop-blur",
              toast.kind === "ok"
                ? "border-emerald-500/40 bg-emerald-950/85 text-emerald-100"
                : toast.kind === "error"
                  ? "border-rose-500/40 bg-rose-950/85 text-rose-100"
                  : "border-slate-700 bg-slate-900/90 text-slate-200",
            )}
          >
            <div className="flex items-start gap-1.5">
              <span className="mt-0.5 shrink-0">
                {toast.kind === "ok" ? (
                  <IconCheck className="h-3.5 w-3.5" />
                ) : toast.kind === "error" ? (
                  <IconX className="h-3.5 w-3.5" />
                ) : null}
              </span>
              <div className="min-w-0">
                <p className="text-[11.5px] font-semibold leading-snug">{toast.title}</p>
                {toast.detail ? (
                  <p className="mt-0.5 break-words text-[10.5px] opacity-75">{toast.detail}</p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                className="ml-auto shrink-0 rounded p-0.5 opacity-60 hover:opacity-100"
                aria-label="닫기"
              >
                <IconX className="h-3 w-3" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
