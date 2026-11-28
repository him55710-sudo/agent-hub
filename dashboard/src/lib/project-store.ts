import { readLocalJson } from "./local-json";
import { join } from "node:path";
import type { ProjectRun } from "./project-plan";
import { projectChoices } from "./project-plan";
import { readTeamFeed } from "./team-feed";
import { readFolders } from "./project-folders";
import { inferProject } from "./project-classification";
export const runsFile = "projects.json";
export function readRuns(dir: string): ProjectRun[] {
  try {
    const runs = readLocalJson<ProjectRun[]>(join(dir,runsFile),[]);
    const projects = projectChoices(readTeamFeed(dir).tasks,readFolders(dir));
    return runs.map(saved => {
      const run = saved.projectAssignment === "automatic" && saved.originalProject ? {...saved,project:saved.originalProject} : saved;
      if (run.project !== "hub" || run.projectAssignment === "manual" || run.council || run.contest ||
          run.stages.some(step=>step.status!=="done")) return run;
      const project = inferProject(run.brief,projects);
      return project && project !== run.project ? {...run,project,originalProject:run.project,projectAssignment:"automatic" as const} : run;
    });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
