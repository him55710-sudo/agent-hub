import { appendFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const path = process.env.HUB_BROKER_SOAK_LOG;
const url = new URL(process.env.HUB_BROKER_SOAK_URL ?? "http://127.0.0.1:39217/api/agent-broker");
const intervalSeconds = Number(process.env.HUB_BROKER_SOAK_INTERVAL ?? 60);
const durationSeconds = Number(process.env.HUB_BROKER_SOAK_DURATION ?? 86400);
if (!path || url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.pathname !== "/api/agent-broker" ||
    !Number.isInteger(intervalSeconds) || !Number.isInteger(durationSeconds) || intervalSeconds < 2 ||
    durationSeconds < intervalSeconds || durationSeconds > 86400) {
  throw Error("Use the loopback broker status URL, a new log path, and valid timing.");
}
const append = async record => appendFile(path, JSON.stringify({ at: new Date().toISOString(), ...record }) + "\n");
const start = performance.now();
await writeFile(path, JSON.stringify({ at: new Date().toISOString(), status: "running", duration_seconds: durationSeconds,
  sampling_seconds: intervalSeconds, kind: "local-broker-status" }) + "\n", { flag: "wx", mode: 0o600 });
let samples = 0, failures = 0, continuityGaps = 0, previous = start, previousWall = Date.now();
for (;;) {
  const monotonic = performance.now(), wall = Date.now();
  if (Math.max(monotonic - previous, wall - previousWall) > (intervalSeconds + 20) * 1000) continuityGaps++;
  previous = monotonic;
  previousWall = wall;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: "error" });
    const body = await response.json();
    const ready = response.ok && body.configured === true;
    if (!ready) failures++;
    await append({ ready, http: response.status, threads: body.threads?.length ?? null });
  } catch (error) {
    failures++;
    await append({ ready: false, category: error.name });
  }
  samples++;
  const elapsed = performance.now() - start;
  if (elapsed >= durationSeconds * 1000) {
    await append({ status: failures || continuityGaps ? "failed" : "passed",
      elapsed_seconds: Math.floor(elapsed / 1000), samples, failures, continuity_gaps: continuityGaps,
      full_24_hours: durationSeconds === 86400 });
    if (failures || continuityGaps) process.exitCode = 1;
    break;
  }
  await delay(Math.min(intervalSeconds * 1000, durationSeconds * 1000 - elapsed));
}
