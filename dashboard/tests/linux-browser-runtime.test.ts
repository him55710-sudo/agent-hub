import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { test } from "node:test";

test("browser preparation preserves profile data in a stable extension directory", t => {
  const base = mkdtempSync(join(tmpdir(), "agent-hub-browser-startup "));
  t.after(() => {
    const target = resolve(base);
    assert.ok(target.startsWith(resolve(tmpdir()) + sep));
    assert.ok(target.split(sep).at(-1)?.startsWith("agent-hub-browser-startup "));
    rmSync(target, {recursive:true,force:true});
  });
  const launcher = resolve("../scripts/linux/Run-AgentHubBrowser.mjs");
  const data = join(base, "managed browser");
  const runtime = join(base, "runtime");
  const authority = join(base, "authority");
  mkdirSync(runtime);
  writeFileSync(authority, "fixture");
  const env = {...process.env, AGENT_HUB_BROWSER_DIR:data, AGENT_HUB_CHROMIUM_PATH:process.execPath,
    DISPLAY:":98", XAUTHORITY:authority, RUNTIME_DIRECTORY:runtime};
  function launch(args:string[], overrides?:Partial<NodeJS.ProcessEnv>) {
    return spawnSync(process.execPath, [launcher,...args], {env:{...env,...overrides},encoding:"utf8",timeout:7000});
  }
  const first = launch(["--prepare"]);
  assert.equal(first.status,0,first.stderr);
  const profileState = join(data, "profile", "fixture-session");
  const extensionManifest = join(data, "extension", "manifest.json");
  writeFileSync(profileState, "existing signed-in profile fixture");
  const bytes = readFileSync(extensionManifest);
  assert.equal(launch(["--prepare"]).status,0);
  assert.equal(readFileSync(profileState,"utf8"),"existing signed-in profile fixture");
  assert.deepEqual(readFileSync(extensionManifest),bytes);
  assert.ok(existsSync(join(data,"extension","poke-content.js")));
  const missingDisplay = launch([], {DISPLAY:""});
  assert.equal(missingDisplay.status,1);
  assert.match(missingDisplay.stderr,/private X display/);
  const fakeBrowserExit = launch([]);
  assert.notEqual(fakeBrowserExit.status,0);
  assert.match(fakeBrowserExit.stderr,/--user-data-dir/);
  assert.equal(existsSync(join(runtime,"display")),false);
});
