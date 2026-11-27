import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeTeamJson } from "./team-feed";
import { readRuns } from "./project-store";
import { sealed } from "./kirio";
export type BrowserObservation = {
  key: string;
  id: string;
  role: "Dot" | "Instinct";
  direction: "self" | "received";
  body: string;
  at: string;
};
export function browserObservations(dir: string): BrowserObservation[] {
  try {
    return JSON.parse(
      readFileSync(join(dir, "browser-conversations.json"), "utf8"),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
export function recordBrowserObservations(
  dir: string,
  role: "Dot" | "Instinct",
  rows: { id: string; direction: string; body: string; pending?: boolean }[],
) {
  if (
    readRuns(dir).some((run) =>
      run.stages.some((step) => step.role === role && sealed(run, step)),
    )
  )
    return;
  const all = browserObservations(dir),
    keys = new Set(all.map((row) => row.key));
  for (const row of rows) {
    if (
      !row.id ||
      !row.body ||
      row.pending ||
      row.body.length > 100000 ||
      !["self", "received"].includes(row.direction)
    )
      continue;
    const key = createHash("sha256")
      .update(JSON.stringify([role, row.id, row.direction, row.body]))
      .digest("hex")
      .slice(0, 32);
    if (keys.has(key)) continue;
    all.push({
      ...row,
      role,
      direction: row.direction as "self" | "received",
      key,
      at: new Date().toISOString(),
    });
    keys.add(key);
  }
  if (all.length !== browserObservations(dir).length)
    writeTeamJson(dir, "browser-conversations.json", all);
}
