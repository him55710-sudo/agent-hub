import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeTeamJson } from "./team-feed";
import type { Folder } from "./project-library";
import {
  automatic,
  type Preference,
  type Preferences,
} from "./project-lifecycle";

export function readPreferences(dir: string): Preferences {
  try {
    return JSON.parse(readFileSync(join(dir, "project-settings.json"), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw e;
  }
}
export function setPreference(
  dir: string,
  project: string,
  field: string,
  value: string,
) {
  if (
    !(
      field === "status" &&
      ["auto", "active", "scheduled", "closed"].includes(value)
    ) &&
    !(field === "cadence" && ["auto", "ongoing", "finite"].includes(value))
  ) {
    throw Error("진행 상태 또는 운영 유형을 선택하세요.");
  }
  const all = readPreferences(dir);
  all[project] = {
    ...automatic,
    ...all[project],
    [field]: value,
  } as Preference;
  writeTeamJson(dir, "project-settings.json", all);
  return all[project];
}
export function readFolders(dir: string): Folder[] {
  try {
    return JSON.parse(readFileSync(join(dir, "project-folders.json"), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
export function addFolder(
  dir: string,
  id: string,
  title: string,
  known: Folder[],
) {
  const folders = readFolders(dir);
  const prior = folders.find((f) => f.id === id);
  if (prior) {
    if (prior.title !== title)
      throw Error("다른 폴더 이름으로 사용한 요청입니다.");
    return prior;
  }
  if (
    !title ||
    [...folders, ...known].some(
      (f) => f.title.toLowerCase() === title.toLowerCase(),
    )
  )
    throw Error("사용할 새 프로젝트 이름을 입력하세요.");
  const folder = { id, title };
  writeTeamJson(dir, "project-folders.json", [...folders, folder]);
  return folder;
}
