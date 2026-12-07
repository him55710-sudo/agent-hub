"use client";
import { useState } from "react";

export default function PairDevice() {
  const [code, setCode] = useState("");
  const [state, setState] = useState("");
  async function pair() {
    setState("연결 정보 발급 중");
    try {
      const response = await fetch("/api/hosted/pair", { method: "POST" });
      if (!response.ok) throw new Error();
      setCode(JSON.stringify(await response.json()));
      setState("이 정보를 로컬 Hub의 활동·발송 → 클라우드에 활동 요약 연결에 붙여넣으세요.");
    } catch { setState("연결 정보를 발급하지 못했습니다."); }
  }
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
      <button className="rounded-lg bg-teal-800 px-3 py-2 text-sm font-semibold"
        onClick={() => void pair()}>이 계정에 장치 연결</button>
      {code && <input type="text" readOnly value={code} aria-label="로컬 장치 연결 정보"
        className="mt-3 block w-full rounded bg-slate-800 px-3 py-2 font-mono text-xs"
        onFocus={event => event.currentTarget.select()} />}
      {state && <p role="status" className="mt-2 text-sm text-slate-300">{state}</p>}
    </section>
  );
}
