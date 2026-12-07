import { readFileSync } from "node:fs";
import { join } from "node:path";
import { participants, selectParticipants } from "./discussion";
import { writeTeamJson } from "./team-feed";

export function readTeamSelection(dir: string) {
  try {
    return selectParticipants(JSON.parse(readFileSync(join(dir, "selected-agents.json"), "utf8")).roles);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [...participants];
    throw error;
  }
}

export function saveTeamSelection(dir: string, value: unknown) {
  const roles = selectParticipants(value);
  writeTeamJson(dir, "selected-agents.json", { roles });
  return roles;
}
