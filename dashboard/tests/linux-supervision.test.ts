import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { androidEnvironment, managedAndroidReady } from "../src/lib/android-runtime";

type Observation = { startedAt: string; tick: string; observedAt: number };
const { assessRecovery, managedAdbTargets, checkManagedAdb } = await import(pathToFileURL(resolve("../scripts/linux/Run-AgentHub.mjs")).href) as {
  assessRecovery: (health: unknown, previous: Observation | undefined, now: number, lastRecoveryAt: number) =>
    { observation: Observation | undefined; restart: boolean };
  managedAdbTargets: (config?: unknown) => string[];
  checkManagedAdb: (targets: string[], adb: (args: string[]) => Promise<string>, signal: AbortSignal) => Promise<string[]>;
};
const now = Date.parse("2026-11-28T00:00:00Z");
const startedAt = new Date(now - 3600_000).toISOString();
const tick = new Date(now - 160_000).toISOString();
const stalled = { ok: true, safeToRestart: true, engine: { state: "stale", busyJobs: 0, startedAt, lastSuccessfulTick: tick } };

test("Linux recovery waits for the same stalled engine and respects the post-restart cooldown", () => {
  const first = assessRecovery(stalled, undefined, now, NaN);
  assert.equal(first.restart, false);
  assert.equal(assessRecovery(stalled, first.observation, now + 29_999, NaN).restart, false);
  assert.equal(assessRecovery(stalled, first.observation, now + 30_000, NaN).restart, true);
  assert.equal(assessRecovery(stalled, first.observation, now + 30_000, now).restart, false);
  assert.equal(assessRecovery(stalled, first.observation, now + 20 * 60_000, now).restart, true);
  const replacement = { ...stalled, engine: { ...stalled.engine, startedAt: new Date(now - 120_000).toISOString(), lastSuccessfulTick: null } };
  assert.equal(assessRecovery(replacement, first.observation, now + 30_000, NaN).restart, false);
});

test("Linux recovery requires an idle state and a continuous observation", () => {
  const first = assessRecovery(stalled, undefined, now, NaN);
  const samples = [
    undefined,
    { ...stalled, safeToRestart: false },
    { ...stalled, engine: { ...stalled.engine, busyJobs: 1 } },
    { ...stalled, engine: { ...stalled.engine, state: "running" } },
    { ...stalled, engine: { ...stalled.engine, lastSuccessfulTick: new Date(now).toISOString() } },
    { ...stalled, engine: { ...stalled.engine, lastSuccessfulTick: "not-a-date" } },
  ];
  for (const sample of samples) {
    const interrupted = assessRecovery(sample, first.observation, now + 30_000, NaN);
    assert.equal(interrupted.restart, false);
    assert.equal(interrupted.observation, undefined);
    assert.equal(assessRecovery(stalled, interrupted.observation, now + 60_000, NaN).restart, false);
  }
});

test("VM supervision reattaches only configured loopback Android devices and waits for the boot property", async () => {
  const first = "127.0.0.1:5555", second = "127.0.0.1:15555";
  assert.deepEqual(managedAdbTargets(), [first]);
  const addresses = managedAdbTargets({serial:first,devices:{
    Cue:{serial:first},Pickle:{serial:second},Vooy:{serial:"192.0.2.5:5555"},Poke:{serial:"127.0.0.1:15556"},
  }});
  assert.deepEqual(addresses,[first,second]);
  assert.deepEqual(managedAdbTargets({serial:"127.0.0.1:70000",devices:{
    Cue:{serial:"127.0.0.1:6610",runtime:"desktop"}, Vooy:{serial:"127.0.0.1:1023"},
  }}),[]);
  const connected = new Set<string>([second]), history: string[][] = [];
  const adb = async (args:string[]) => {
    history.push(args);
    if (args[0] === "connect") { connected.add(args[1]); return "connected"; }
    if (args[2] === "get-state") return connected.has(args[1]) ? "device\n" : "offline";
    assert.deepEqual(args.slice(2),["shell","getprop","sys.boot_completed"]);
    return args[1] === first ? "1\r\n" : "";
  };
  assert.deepEqual(await checkManagedAdb(addresses, adb, new AbortController().signal), [first]);
  assert.deepEqual(history.filter(args => args[0] === "connect"), [["connect",first]]);
  assert.equal(history.filter(args => args[1] === first && args[2]==="get-state").length,2);
});

test("native work waits only for a fresh VM device ready marker when the service opts in", () => {
  const directory = mkdtempSync(join(tmpdir(), "agenthub-adb-ready-test-"));
  const keys = ["AGENT_HUB_ADB_SERVER_PORT","RUNTIME_DIRECTORY","ADB_SERVER_SOCKET","ANDROID_ADB_SERVER_ADDRESS"];
  const previous = new Map(keys.map(key => [key,process.env[key]]));
  const address = "127.0.0.1:5555";
  try {
    delete process.env.AGENT_HUB_ADB_SERVER_PORT;
    assert.equal(managedAndroidReady(address,"app-player",now),true);
    assert.equal(androidEnvironment("app-player").ANDROID_ADB_SERVER_PORT,"5037");
    Object.assign(process.env,{AGENT_HUB_ADB_SERVER_PORT:"5039",RUNTIME_DIRECTORY:directory,
      ADB_SERVER_SOCKET:"tcp:fixture.invalid:5037",ANDROID_ADB_SERVER_ADDRESS:"fixture.invalid"});
    const environment = androidEnvironment("app-player");
    assert.equal(environment.ANDROID_ADB_SERVER_PORT,"5039");
    assert.equal(environment.ADB_SERVER_SOCKET,undefined);
    assert.equal(environment.ANDROID_ADB_SERVER_ADDRESS,undefined);
    assert.equal(managedAndroidReady(address,"app-player",now),false);
    writeFileSync(join(directory,"android-ready.json"),JSON.stringify({online:[address],at:now}));
    assert.equal(managedAndroidReady(address,"app-player",now),true);
    assert.equal(managedAndroidReady("127.0.0.1:15555","app-player",now),false);
    assert.equal(managedAndroidReady(address,"app-player",now+45_000),false);
    assert.equal(managedAndroidReady(address,"desktop",now+45_000),true);
  } finally {
    for (const [key,value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    assert.equal(resolve(dirname(directory)),resolve(tmpdir()));
    assert.ok(basename(directory).startsWith("agenthub-adb-ready-test-"));
    rmSync(directory,{recursive:true,force:true});
  }
});
