"use client";
import { useState } from "react";
import {
  automatic,
  cadenceNames,
  statusNames,
  type Preference,
  type projectLifecycle,
} from "@/lib/project-lifecycle";

type Lifecycle = ReturnType<typeof projectLifecycle>;
export function StatusBadges({ life }: { life: Lifecycle }) {
  return (
    <div className="life-badges">
      <span data-status={life.status} title={life.source}>
        {statusNames[life.status]}
      </span>
      <span>{cadenceNames[life.cadence]}</span>
      {life.overdue && life.status !== "closed" && (
        <span className="life-overdue">기한 지남</span>
      )}
    </div>
  );
}
export function StatusEditor({
  project,
  life,
  preference = automatic,
  onRefresh,
}: {
  project: string;
  life: Lifecycle;
  preference?: Preference;
  onRefresh: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    [issue, setIssue] = useState("");
  async function save(field: keyof Preference, value: string) {
    setBusy(true);
    setIssue("");
    try {
      const r = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "lifecycle",
          id: crypto.randomUUID(),
          project,
          field,
          value,
        }),
      });
      if (!r.ok) throw Error((await r.json()).error || "상태 저장 실패");
      await onRefresh();
    } catch (e) {
      setIssue((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="life-editor">
      <summary>프로젝트 상태 설정</summary>
      <p>
        {life.source}
        {life.day ? " · 마감일 " + life.day : ""}
      </p>
      <div>
        <label>
          진행 상태
          <select
            disabled={busy}
            value={preference.status}
            onChange={(e) => void save("status", e.target.value)}
          >
            <option value="auto">자동 판단</option>
            <option value="scheduled">예정</option>
            <option value="active">진행 중</option>
            <option value="closed">마감</option>
          </select>
        </label>
        <label>
          운영 유형
          <select
            disabled={busy}
            value={preference.cadence}
            onChange={(e) => void save("cadence", e.target.value)}
          >
            <option value="auto">프로젝트 기본값</option>
            <option value="ongoing">계속 운영</option>
            <option value="finite">기간형</option>
          </select>
        </label>
      </div>
      {issue && <p role="alert">{issue}</p>}
    </details>
  );
}
