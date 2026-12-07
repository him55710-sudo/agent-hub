import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readLocalJson } from "./local-json";
import type { ProjectRun } from "./project-plan";
import { writeTeamJson } from "./team-feed";

type ContextCheckpoint = {
  id: string;
  at: string;
  reason: string;
  resumedAt?: string;
  interruptedByTurn?: string;
  run: ProjectRun;
};

type CheckpointSummary = Omit<ContextCheckpoint, "run"> & {
  runId: string;
  title: string;
  steps: number;
};
type CheckpointIndex = {
  created: CheckpointSummary[];
  resumed: Record<string, string>;
};

const indexName = "context-checkpoint-index.json";
const legacyCache = new Map<string, { stamp: string; points: CheckpointSummary[] }>();

function summarize({ run, ...point }: ContextCheckpoint): CheckpointSummary {
  return { ...point, runId: run.id, title: run.brief, steps: run.stages.length };
}

function legacySummaries(dir: string) {
  const path = join(dir, "context-checkpoints.json");
  try {
    const stat = statSync(path, { bigint: true });
    const stamp = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
    const cached = legacyCache.get(dir);
    if (cached?.stamp === stamp) return cached.points;

    // Existing snapshots stay in their original archive. Cache only the display fields.
    const records = JSON.parse(readFileSync(path, "utf8")) as ContextCheckpoint[];
    const points = records.map(summarize);
    legacyCache.set(dir, { stamp, points });
    return points;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    legacyCache.delete(dir);
    return [];
  }
}

function checkpointIndex(dir: string) {
  return readLocalJson<CheckpointIndex>(join(dir, indexName), { created: [], resumed: {} });
}

export function contextCheckpointSummaries(dir: string): CheckpointSummary[] {
  const index = checkpointIndex(dir);
  return [...legacySummaries(dir), ...index.created].map(point => ({
    ...point,
    ...(Object.hasOwn(index.resumed, point.id) ? { resumedAt: index.resumed[point.id] } : {}),
  }));
}

export function createContextCheckpoint(
  dir: string,
  run: ProjectRun,
  reason: string,
  interruptedByTurn?: string,
) {
  const point = { id: randomBytes(12).toString("hex"), at: new Date().toISOString(),
    reason, interruptedByTurn, run };
  const index = checkpointIndex(dir);
  // Publish the index entry only after the snapshot is durable.
  writeTeamJson(join(dir, "context-checkpoints"), point.id + ".json", point);
  index.created.push(summarize(point));
  writeTeamJson(dir, indexName, index);
  return point.id;
}

export function markContextCheckpointsResumed(dir: string, times: ReadonlyMap<string, string>) {
  if (!times.size) return;
  const index = checkpointIndex(dir);
  for (const [id, at] of times) index.resumed[id] = at;
  writeTeamJson(dir, indexName, index);
}
