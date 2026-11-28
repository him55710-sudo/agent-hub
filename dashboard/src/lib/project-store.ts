import { readLocalJson } from "./local-json";
import { join } from "node:path";
import type { ProjectRun } from "./project-plan";
import { projectChoices } from "./project-plan";
import { readTeamFeed } from "./team-feed";
import { readFolders } from "./project-folders";
import { createProjectClassifier } from "./project-classification";
export const runsFile = "projects.json";
export function readRuns(dir: string): ProjectRun[] {
  try {
    const runs = readLocalJson<ProjectRun[]>(join(dir,runsFile),[]);
    let classify:ReturnType<typeof createProjectClassifier>|undefined;
    return runs.map(saved => {
      const run = saved.projectAssignment === "automatic" && saved.originalProject ? {...saved,project:saved.originalProject} : saved;
      if (run.project !== "hub" || run.projectAssignment === "manual" || run.council || run.contest ||
          run.stages.some(step=>step.status!=="done")) return run;
      classify??=createProjectClassifier(projectChoices(readTeamFeed(dir).tasks,readFolders(dir)));
      const project = classify(run.brief);
      return project && project !== run.project ? {...run,project,originalProject:run.project,projectAssignment:"automatic" as const} : run;
    });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
