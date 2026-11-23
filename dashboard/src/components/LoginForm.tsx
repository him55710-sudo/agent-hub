"use client";

import { useState } from "react";
import { cn, IconSpinner } from "./ui";

export default function LoginForm() {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!passcode || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      });
      const data = (await response.json().catch(() => null)) as
        | { ok?: boolean; error?: string }
        | null;

      if (response.ok && data?.ok) {
        window.location.assign("/");
        return;
      }
      setError(data?.error ?? "접속 코드가 맞지 않습니다.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "로그인에 실패했습니다.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <label htmlFor="passcode" className="block text-[11.5px] font-medium text-slate-400">
        접속 코드
      </label>
      <input
        id="passcode"
        type="password"
        value={passcode}
        onChange={(event) => setPasscode(event.target.value)}
        autoComplete="current-password"
        autoFocus
        className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2.5 font-mono text-[13px] text-slate-100 placeholder:text-slate-600 focus:border-sky-600/70 focus:outline-none"
        placeholder="DASHBOARD_PASSCODE"
      />
      {error ? (
        <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy || passcode.length === 0}
        className={cn(
          "focus-ring inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-violet-500 px-3 py-2.5 text-[12.5px] font-semibold text-white transition-opacity disabled:opacity-40",
        )}
      >
        {busy ? <IconSpinner className="h-4 w-4" /> : null}
        들어가기
      </button>
    </form>
  );
}
