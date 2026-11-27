import { readLocalJson } from "./local-json";
import { join } from "node:path";
import type { ProjectRun } from "./project-plan";
export const runsFile = "projects.json";
export function readRuns(dir: string): ProjectRun[] {
  try {
    return readLocalJson<ProjectRun[]>(join(dir,runsFile),[]);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
