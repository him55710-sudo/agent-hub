import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import type { AndroidApp } from "./android-bridge";

type Artifact = { path: string; className: string };
export function androidInputArtifact(): Artifact | undefined {
  const directory = resolve(process.cwd(), "../scripts/android"), path = join(directory, "agenthub-input.jar"), metadata = join(directory, "agenthub-input.json");
  if (!existsSync(path) && !existsSync(metadata)) return;
  const manifest = JSON.parse(readFileSync(metadata, "utf8").replace(/^\uFEFF/, ""));
  const hash = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
  if (manifest.className !== "app.agenthub.input.SetText" || hash(path) !== manifest.sha256 || hash(join(directory, "SetText.java")) !== manifest.sourceSha256)
    throw Error("Android 원문 입력 도구의 빌드를 확인하세요.");
  return { path, className: manifest.className };
}
export async function pasteAndroidText(dir: string, artifact: Artifact, app: AndroidApp, text: string, maxChars: number | undefined, run: (args: string[]) => Promise<{ stdout: unknown }>, expected = "") {
  const name = "agenthub-input-" + randomUUID(), remote = "/data/local/tmp/" + name, local = join(dir, name + ".json");
  writeFileSync(local, JSON.stringify({ package: app.package, markers: app.requiredMarkers, resource: app.input?.resource, description: app.input?.description, expected, text, ...(maxChars ? { maxChars } : {}) }));
  try {
    await run(["push", artifact.path, remote + ".jar"]);
    await run(["push", local, remote + ".json"]);
    const result = await run(["shell", "uiautomator", "runtest", "/system/framework/android.test.base.jar", remote + ".jar", "-c", artifact.className, "-e", "request", remote + ".json"]);
    const output = String(result.stdout);
    if (!output.includes("AGENT_HUB_INPUT_OK " + text.length) || /FAILURES!!!|Test run aborted|Error in testSetText|Failure in testSetText/.test(output)) throw Error("실제 앱에 원문을 입력했는지 확인하지 못했습니다. 앱 초안을 확인하세요.");
  } finally {
    await run(["shell", "rm", "-f", remote + ".jar", remote + ".json"]).catch(() => {});
    try { unlinkSync(local); } catch { /* No owned request file remains after a successful cleanup. */ }
  }
}
