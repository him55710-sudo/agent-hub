import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeTeamJson } from "./team-feed";
export type PokeSignal = {
  at: string;
  state: "accepted" | "limited" | "auth" | "unavailable";
};
export function readPokeSignal(dir: string): PokeSignal | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, "poke-last-status.json"), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}
export function recordPokeStatus(dir: string, status: number) {
  const state: PokeSignal["state"] =
    status === 429
      ? "limited"
      : status === 401 || status === 403
        ? "auth"
        : status >= 200 && status < 300
          ? "accepted"
          : "unavailable";
  try {
    writeTeamJson(dir, "poke-last-status.json", {
      state,
      at: new Date().toISOString(),
    });
  } catch {
    console.error("Poke 연결 상태 기록 실패");
  }
}
