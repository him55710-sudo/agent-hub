import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectRun } from "./project-plan";
export const runsFile = "projects.json";
export function readRuns(dir: string): ProjectRun[] {
  try {
    return JSON.parse(readFileSync(join(dir, runsFile), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
