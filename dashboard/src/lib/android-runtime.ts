import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

const execute = promisify(execFile);
export type AndroidRuntime = "desktop" | "app-player";
export const ANDROID_RUNTIMES = {
  desktop: { label: "BlueStacks Desktop · Android 16", folder: "BlueStacks_polar", port: 6610, serverPort: 5038 },
  "app-player": { label: "BlueStacks 5 App Player", folder: "BlueStacks_nxt", port: 5555, serverPort: 5037 },
} as const;

export function androidEnvironment(runtime: AndroidRuntime) {
  return { ...process.env, ANDROID_ADB_SERVER_PORT: String(ANDROID_RUNTIMES[runtime].serverPort) };
}

export async function androidExecutable(runtime: AndroidRuntime) {
  const override = runtime === "desktop" ? process.env.AGENT_HUB_DESKTOP_ADB_PATH : process.env.AGENT_HUB_ADB_PATH;
  if (override && existsSync(override)) return override;
  const spec = ANDROID_RUNTIMES[runtime];
  let registered = "";
  if (process.platform === "win32") {
    try {
      const result = await execute("reg.exe", ["query", "HKLM\\SOFTWARE\\" + spec.folder, "/v", "InstallDir"], {windowsHide:true,timeout:3000});
      registered = result.stdout.match(/InstallDir\s+REG_\w+\s+([^\r\n]+)/i)?.[1].trim() || "";
    } catch { /* The official default install location remains available. */ }
  }
  return [registered, join(process.env.ProgramFiles || "C:/Program Files",spec.folder)]
    .filter(Boolean).map(folder=>join(folder,"HD-Adb.exe"))
    .find(path=>existsSync(path) && existsSync(join(dirname(path),"HD-Player.exe")));
}

export async function androidRuntimeList() {
  return Promise.all((Object.keys(ANDROID_RUNTIMES) as AndroidRuntime[]).map(async id=>({
    id,label:ANDROID_RUNTIMES[id].label,installed:!!await androidExecutable(id),
  })));
}
