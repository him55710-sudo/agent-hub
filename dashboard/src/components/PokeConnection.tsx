"use client";

import { useEffect, useState, type FormEvent } from "react";

const endpoint = "/api/team-feed/poke";
const telegramTest = 'Agent Hub 연결 시험입니다. 현재 연결된 Telegram 대화에 "Agent Hub 연결 확인"이라고 한 줄로 답해 주세요.';
const button = "focus-ring rounded-lg border border-slate-600 px-3 py-2 text-sm font-medium text-slate-200 disabled:opacity-50";

export default function PokeConnection() {
  const [configured, setConfigured] = useState(false);
  const [pending, setPending] = useState<"save" | "test" | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const result = await response.json();
        setConfigured((alreadyConfigured) => alreadyConfigured || result.configured === true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setNotice("Poke 연결 상태를 확인하지 못했습니다.");
      });
    return () => controller.abort();
  }, []);

  async function request(action: "save" | "test", form?: HTMLFormElement) {
    if (pending) return;
    setPending(action);
    setNotice("");
    try {
      const body = form
        ? { action: "configure", key: form.querySelector<HTMLInputElement>("#poke-api-key")?.value }
        : { message: telegramTest };
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Poke 요청을 완료하지 못했습니다.");
      if (form) {
        form.reset();
        setConfigured(true);
        setNotice("V2 키를 이 Windows 계정에 저장했습니다.");
      } else {
        setNotice("Poke API가 시험 요청을 접수했습니다. Telegram 대화에서 답장을 확인하세요.");
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Poke 요청을 완료하지 못했습니다.");
    } finally {
      setPending(null);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void request("save", event.currentTarget);
  }

  return (
    <div className="space-y-2 border-t border-slate-800 pt-2">
      <details className="text-sm">
        <summary className="focus-ring cursor-pointer rounded text-slate-200">
          {configured ? "Poke V2 키 교체" : "Poke V2 키 연결"}
        </summary>
        <form method="post" onSubmit={save} className="mt-2 space-y-2">
          <p className="text-xs text-slate-400">
            <a href="https://poke.com/kitchen" target="_blank" rel="noreferrer" className="text-sky-300">Poke Kitchen ↗</a>의 API Keys에서 발급한 키를 입력하세요.
          </p>
          <label className="block text-xs text-slate-300" htmlFor="poke-api-key">V2 API 키</label>
          <div className="flex flex-wrap gap-2">
            <input
              id="poke-api-key"
              type="password"
              autoComplete="off"
              minLength={12}
              maxLength={512}
              required
              className="focus-ring min-w-0 flex-1 rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-slate-100"
            />
            <button className={button} disabled={pending !== null}>{pending === "save" ? "저장 중" : "키 저장"}</button>
          </div>
        </form>
      </details>
      {configured ? <button type="button" className={button} disabled={pending !== null} onClick={() => void request("test")}>
        {pending === "test" ? "전송 중" : "Telegram 연결 시험 보내기"}
      </button> : null}
      <p role="status" className="text-xs text-slate-300">{notice}</p>
    </div>
  );
}
