import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// Regression: NEW-USER-002 — a retired personalized heading prevented every fresh export.
// Found by /qa on 2026-11-30. Report: artifacts/new-user-audit-20261130/report.md
test("a fresh personal installer exports without the operator's identities or credentials", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const output = execFileSync(process.execPath, [join(root, "scripts/prepare-portable.mjs")], {
    cwd: root, encoding: "utf8", timeout: 30_000,
  }).trim();
  const exported = realpathSync(output);
  const insideTemp = relative(realpathSync(tmpdir()), exported);
  assert.ok(!isAbsolute(insideTemp) && insideTemp !== ".." && !insideTemp.startsWith(".." + sep));
  assert.ok(basename(exported).startsWith("autoss-portable-") && !lstatSync(output).isSymbolicLink());
  try {
    assert.ok(readFileSync(join(exported, "README.md"), "utf8").includes("Install-AgentHub.ps1 -Portable"));
    assert.ok(readFileSync(join(exported, "dashboard/src/components/CompanyDesk.tsx"), "utf8").includes("오늘 AI 팀에게"));
    for (const name of ["CueDesktopBridge.cs", "ReadMessengerReplies.cs", "AgentHubLauncher.cs"])
      assert.ok(readFileSync(join(exported, "scripts/windows", name), "utf8").length > 0,
        "The Windows installer must receive the source of every native bridge it compiles.");
    const textFiles: string[] = [];
    const collect = (path: string) => {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        assert.equal(entry.isSymbolicLink(), false);
        const file = join(path, entry.name);
        if (entry.isDirectory()) collect(file);
        else if (/\.(?:ts|tsx|mjs|js|json|md|ps1|cs)$/.test(entry.name)) textFiles.push(file);
      }
    };
    collect(exported);
    for (const file of textFiles) {
      assert.doesNotMatch(readFileSync(file, "utf8"), /him55710|lago366|wdnkni|limhyeonsu2|현수님|BEGIN [A-Z ]*PRIVATE KEY|ghp_[a-z0-9]{30,}/i, relative(exported, file));
    }
  } finally { rmSync(exported, { recursive: true, force: true }); }
});
