import { execFile, spawn } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { continuitySample, recordContinuity } from "./Get-HubContinuity.mjs";

const probeInterval = 30_000;
const minimumStall = 90_000;
const recoveryCooldown = 20 * 60_000;
const execute = promisify(execFile);

export function managedAdbTargets(config = { serial: "127.0.0.1:5555" }) {
  const targets = [config, ...["Cue", "Pickle", "Vooy"].map(role => config?.devices?.[role])];
  const addresses = new Set();
  for (const target of targets) {
    const port = /^(?:127\.0\.0\.1):(\d{4,5})$/.exec(target?.serial)?.[1];
    if (target?.runtime !== "desktop" && port && Number(port) >= 1024 && Number(port) <= 65535)
      addresses.add("127.0.0.1:" + Number(port));
  }
  return [...addresses];
}

export async function checkManagedAdb(targets, adb, signal) {
  const ready = await Promise.all(targets.map(async address => {
    const state = () => adb(["-s", address, "get-state"]).catch(() => "");
    try {
      if ((await state()).trim() !== "device" && !signal.aborted) {
        await adb(["connect", address]);
        if ((await state()).trim() !== "device") return;
      }
      if (!signal.aborted && (await adb(["-s", address, "shell", "getprop", "sys.boot_completed"])).trim() === "1")
        return address;
    } catch { /* The next observation will try again once the local device is available. */ }
  }));
  return ready.filter(Boolean);
}

async function monitorAdb(data, marker, adb, signal) {
  const temporary = marker + "." + process.pid;
  const publish = (online, at) => {
    writeFileSync(temporary, JSON.stringify({ online, at }), { mode: 0o600 });
    renameSync(temporary, marker);
  };
  publish([], 0);
  let lastStatus;
  while (!signal.aborted) {
    let targets = [];
    try {
      targets = managedAdbTargets(JSON.parse(readFileSync(join(data, "android-bridge.json"), "utf8")));
    } catch (error) {
      if (error.code === "ENOENT") targets = managedAdbTargets();
    }
    const online = await checkManagedAdb(targets, adb, signal);
    if (!signal.aborted) publish(online, Date.now());
    const status = online.length + "/" + targets.length + " local Android devices booted";
    if (!signal.aborted && status !== lastStatus) console.info("Agent Hub Android supervision: " + status);
    lastStatus = status;
    await sleep(15_000, undefined, { signal });
  }
}

async function monitorContinuity(origin, root, signal) {
  let lastFailure;
  while (!signal.aborted) {
    let health;
    try {
      const reply = await fetch(origin + "/api/operations-health", {
        signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
        redirect: "error",
      });
      if (reply.ok) health = await reply.json();
    } catch { /* A missing observation is recorded as unknown. */ }
    if (signal.aborted) return;
    try {
      recordContinuity(root, continuitySample(health, Date.now()));
      lastFailure = undefined;
    } catch (error) {
      const failure = error.code ?? error.name;
      if (failure !== lastFailure) console.error("Agent Hub continuity log: " + failure);
      lastFailure = failure;
    }
    await sleep(120_000, undefined, { signal });
  }
}

function stalledEngine(health, now) {
  const engine = health?.engine;
  if (health?.ok !== true || health.safeToRestart !== true ||
      engine?.state !== "stale" || engine.busyJobs !== 0 ||
      typeof engine.startedAt !== "string") return;
  const tick = engine.lastSuccessfulTick ?? engine.startedAt;
  if (typeof tick !== "string" || !Number.isFinite(Date.parse(engine.startedAt)) ||
      !(now - Date.parse(tick) >= minimumStall)) return;
  return { startedAt: engine.startedAt, tick };
}

export function assessRecovery(health, previous, now, lastRecoveryAt) {
  const stalled = stalledEngine(health, now);
  if (!stalled) return { observation: undefined, restart: false };
  const sameEngine = previous?.startedAt === stalled.startedAt && previous.tick === stalled.tick;
  const observation = sameEngine ? previous : { ...stalled, observedAt: now };
  const sinceRecovery = now - lastRecoveryAt;
  return {
    observation,
    restart: now - observation.observedAt >= probeInterval &&
      !(sinceRecovery >= 0 && sinceRecovery < recoveryCooldown),
  };
}

async function monitor(origin, marker, signal, restart) {
  async function readHealth() {
    const reply = await fetch(origin + "/api/operations-health?view=recovery", {
      signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
      redirect: "error",
    });
    if (reply.ok) return reply.json();
  }

  let observation, issue;
  let lastRecoveryAt = NaN;
  try { lastRecoveryAt = Number(readFileSync(marker, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }

  while (!signal.aborted) {
    await sleep(probeInterval, undefined, { signal });
    const health = await readHealth().catch(() => undefined);
    const decision = assessRecovery(health, observation, Date.now(), lastRecoveryAt);
    observation = decision.observation;
    const status = !health?.ok ? "health response unavailable" :
      health.engine?.state === "stale" ? (health.safeToRestart ? "engine heartbeat stalled" :
        "engine heartbeat stalled, recovery deferred while work may be in flight") : undefined;
    if (status && issue !== status) console.error("Agent Hub supervision: " + status);
    issue = status;
    if (!decision.restart) continue;

    const fresh = await readHealth().catch(() => undefined);
    const confirmed = assessRecovery(fresh, observation, Date.now(), lastRecoveryAt);
    observation = confirmed.observation;
    if (!confirmed.restart || signal.aborted) continue;

    writeFileSync(marker, String(Date.now()) + "\n", { mode: 0o600 });
    console.error("Agent Hub supervision: restarting the stalled engine.");
    restart();
    return;
  }
}

async function main() {
  const port = Number(process.env.AGENT_HUB_LOCAL_PORT ?? 39217);
  const runtime = process.env.RUNTIME_DIRECTORY;
  if (!Number.isInteger(port) || port < 1024 || port > 65533 || !runtime || !isAbsolute(runtime))
    throw new Error("Start Agent Hub through its systemd service and runtime directory.");

  const dashboard = fileURLToPath(new URL("../../dashboard/", import.meta.url));
  const child = spawn(process.execPath, [
    join(dashboard, "node_modules", "next", "dist", "bin", "next"),
    "start", "--hostname", "127.0.0.1", "--port", String(port),
  ], { cwd: dashboard, stdio: "inherit", windowsHide: true });
  const controller = new AbortController();
  const adbPort = process.env.AGENT_HUB_ADB_SERVER_PORT;
  const adbPath = process.env.AGENT_HUB_ADB_PATH;
  const data = process.env.AGENT_HUB_LOCAL_DIR;
  const stateRoot = data && isAbsolute(data) ? dirname(data) : undefined;
  const origin = "http://127.0.0.1:" + port;
  if (stateRoot) void monitorContinuity(origin, stateRoot, controller.signal)
    .catch(error => { if (!controller.signal.aborted) console.error("Agent Hub continuity monitor: " + error.name); });
  if (/^\d{4,5}$/.test(adbPort ?? "") && Number(adbPort) >= 1024 && Number(adbPort) <= 65535 &&
      adbPath && isAbsolute(adbPath) && data && isAbsolute(data)) {
    const adb = async args => (await execute(adbPath, ["-H", "127.0.0.1", "-P", adbPort, ...args], {
      signal: controller.signal, timeout: 4500, maxBuffer: 16 * 1024, windowsHide: true,
    })).stdout;
    void monitorAdb(data, join(runtime, "android-ready.json"), adb, controller.signal)
      .catch(error => { if (!controller.signal.aborted) console.error("Agent Hub Android supervision: " + error.message); });
  }
  let forceStop, recovering = false;
  const stop = () => {
    controller.abort();
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  };
  const recover = () => {
    recovering = true;
    stop();
    forceStop = setTimeout(() => child.kill("SIGKILL"), 20_000);
    forceStop.unref();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  void monitor(origin, join(runtime, "last-recovery"), controller.signal, recover)
    .catch(error => { if (!controller.signal.aborted) console.error("Agent Hub supervision: " + error.message); });
  try {
    const code = await new Promise((done, fail) => {
      child.once("error", fail);
      child.once("exit", (status, signal) => done(status ?? (signal === "SIGTERM" ? 0 : 1)));
    });
    return recovering ? 1 : code;
  } finally {
    controller.abort();
    if (stateRoot) {
      try { recordContinuity(stateRoot, continuitySample(undefined, Date.now(), true)); }
      catch (error) { console.error("Agent Hub continuity log: " + (error.code ?? error.name)); }
    }
    clearTimeout(forceStop);
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
