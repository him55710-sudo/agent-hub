"use client";
import { useState } from "react";
import { portrait } from "@/lib/discussion";
import type { Folder, SourceRoom } from "@/lib/project-library";
export function SourceRoomList({ rooms }: { rooms: SourceRoom[] }) {
  return (
    <div className="inbox-list">
      {rooms.map((r) => (
        <a
          key={r.kind + r.id}
          className="session-row"
          href={"#" + r.kind + "/" + r.id}
        >
          <div className="avatar-stack count-1">
            <img alt="" src={portrait(r.role)} />
          </div>
          <div className="session-copy">
            <small>
              {r.role} · {r.kind === "mail" ? "Gmail" : "로컬 Codex"}
            </small>
            <b>{r.title}</b>
          </div>
          <span>›</span>
        </a>
      ))}
    </div>
  );
}
export function FileConversation({
  kind,
  id,
  folders,
  sources,
  onRefresh,
}: {
  kind: "chat" | "mail";
  id: string;
  folders: Folder[];
  sources: SourceRoom[];
  onRefresh: () => void;
}) {
  const prev = sources.find((s) => s.kind === kind && s.id === id);
  const [folder, setFolder] = useState(prev?.project || ""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const r = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "bind",
          id: crypto.randomUUID(),
          kind,
          sourceId: id,
          project: folder,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error);
      setNotice("프로젝트에 정리했습니다.");
      await onRefresh();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="simple-disclosure">
      <summary>
        {prev
          ? (folders.find((f) => f.id === prev.project)?.title || "프로젝트") +
            " · 폴더 변경"
          : "프로젝트 폴더에 정리"}
      </summary>
      <form
        className="shelf-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label>
          프로젝트
          <select
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            required
          >
            <option value="">폴더 선택</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.title}
              </option>
            ))}
          </select>
        </label>
        <button disabled={!folder || busy || folder === prev?.project}>
          이 폴더에 넣기
        </button>
        {prev && <a href={"#folder/" + prev.project}>폴더 열기 →</a>}
      </form>
      {notice && <p role="status">{notice}</p>}
    </details>
  );
}
