"use client";
import { useState } from "react";
import type { SubmissionCandidate } from "@/lib/submitted-mail";
export default function SentFilePicker({
  project,
  title,
  onSaved,
}: {
  project: string;
  title: string;
  onSaved: () => void;
}) {
  const [query, setQuery] = useState(title),
    [hits, setHits] = useState<SubmissionCandidate[]>(),
    [source, setSource] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  async function search() {
    setBusy(true);
    setNotice("");
    try {
      const r = await fetch(
        "/api/project-files?search=" + encodeURIComponent(query.trim()),
        { cache: "no-store" },
      );
      const d = await r.json();
      if (!r.ok) throw Error(d.error);
      setHits(d.candidates);
      setSource(query.trim());
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function save(file: SubmissionCandidate) {
    setBusy(true);
    setNotice("");
    try {
      const r = await fetch("/api/project-files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "gmail",
          query: source,
          project,
          messageId: file.messageId,
          name: file.name,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error);
      setNotice(file.name + " 보관 완료");
      onSaved();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="simple-disclosure">
      <summary>보낸 메일에서 제출 파일 찾기</summary>
      <form
        className="shelf-form"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <label>
          메일 제목 검색
          <input
            maxLength={120}
            required
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button disabled={busy || !query.trim()}>첨부파일 찾기</button>
      </form>
      {hits?.map((f) => (
        <article className="final-card" key={f.messageId + f.name}>
          <small>
            {f.subject} · {f.at.split("T")[0]}
          </small>
          <h3>{f.name}</h3>
          <button
            disabled={busy}
            className="archive-action"
            onClick={() => void save(f)}
          >
            이 프로젝트에 보관
          </button>
        </article>
      ))}
      {hits && !hits.length && <p>이 제목으로 보낸 첨부파일이 없습니다.</p>}
      {notice && <p role="status">{notice}</p>}
    </details>
  );
}
