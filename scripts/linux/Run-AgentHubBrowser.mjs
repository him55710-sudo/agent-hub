import { spawn } from "node:child_process";
import { accessSync, constants, cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const extensionSource = fileURLToPath(new URL("../../browser-extension", import.meta.url));
const mode = process.argv[2];
const data = process.env.AGENT_HUB_BROWSER_DIR;

function chromiumPath() {
  const configured = process.env.AGENT_HUB_CHROMIUM_PATH;
  const candidates = configured ? [configured] : ["/snap/bin/chromium", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  for (const candidate of candidates) {
    if (!isAbsolute(candidate)) continue;
    try { accessSync(candidate, constants.X_OK); return candidate; } catch {}
  }
  throw new Error("Install Chromium or set AGENT_HUB_CHROMIUM_PATH to its absolute executable path.");
}

function prepare(profile, extension) {
  accessSync(join(extensionSource, "manifest.json"), constants.R_OK);
  mkdirSync(profile, { recursive:true, mode:0o700 });
  // Chromium's unpacked extension identity depends on the path. This directory
  // is stable even when the Hub source is replaced.
  cpSync(extensionSource, extension, { recursive:true, force:true });
}

async function run(profile, extension) {
  const display = process.env.DISPLAY;
  const authority = process.env.XAUTHORITY;
  const runtime = process.env.RUNTIME_DIRECTORY;
  if (!display || !/^:[0-9]+(?:\.[0-9]+)?$/.test(display) ||
      !authority || !isAbsolute(authority) || !runtime || !isAbsolute(runtime))
    throw new Error("Start Chromium through the Agent Hub browser service and its private X display.");
  accessSync(authority, constants.R_OK);
  accessSync(join(extension, "manifest.json"), constants.R_OK);
  const marker = join(runtime, "display");
  const child = spawn(chromiumPath(), [
    "--user-data-dir=" + profile,
    "--load-extension=" + extension,
    "--restore-last-session",
    "--no-first-run",
    "--no-default-browser-check",
  ], { stdio:"inherit", windowsHide:true });
  const terminate = () => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM"); };
  process.once("SIGTERM", terminate);
  process.once("SIGINT", terminate);
  try {
    return await new Promise((finish, reject) => {
      child.once("spawn", () => {
        try { writeFileSync(marker, display + "\n", { mode:0o600 }); }
        catch (error) { terminate(); reject(error); }
      });
      child.once("error", reject);
      child.once("exit", (code, signal) => finish(code ?? (signal === "SIGTERM" ? 0 : 1)));
    });
  } finally {
    process.off("SIGTERM", terminate);
    process.off("SIGINT", terminate);
    rmSync(marker, { force:true });
  }
}

try {
  if (!data || !isAbsolute(data) || process.argv.length > 3 || (mode !== undefined && mode !== "--prepare"))
    throw new Error("Agent Hub browser data directory and mode must come from the service configuration.");
  const base = resolve(data);
  const profile = join(base, "profile"), extension = join(base, "extension");
  if (mode === "--prepare") prepare(profile, extension);
  else process.exitCode = await run(profile, extension);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
