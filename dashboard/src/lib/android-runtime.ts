import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

const execute = promisify(execFile);
export type AndroidRuntime = keyof typeof ANDROID_RUNTIMES;
export const ANDROID_RUNTIMES = {
  desktop: { label: "BlueStacks Desktop · Android 16", folder: "BlueStacks_polar", port: 6610, serverPort: 5038 },
  "app-player": { label: "BlueStacks 5 App Player", folder: "BlueStacks_nxt", port: 5555, serverPort: 5037 },
  sdk: { label: "Google Android Emulator", port: 5557, serverPort: 5039 },
} as const;

export function supportsAndroidUnicode(runtime?: AndroidRuntime) {
  return runtime === "desktop" || runtime === "sdk";
}

function managedAdbPort(runtime: AndroidRuntime) {
  const value = process.env.AGENT_HUB_ADB_SERVER_PORT;
  return runtime === "app-player" && value && /^\d{4,5}$/.test(value) &&
    Number(value) >= 1024 && Number(value) <= 65535 ? value : undefined;
}

export function androidEnvironment(runtime: AndroidRuntime) {
  const managed = managedAdbPort(runtime);
  const environment: NodeJS.ProcessEnv = { ...process.env, ANDROID_ADB_SERVER_PORT: managed || String(ANDROID_RUNTIMES[runtime].serverPort) };
  if (managed || runtime === "sdk") {
    delete environment.ADB_SERVER_SOCKET;
    delete environment.ANDROID_ADB_SERVER_ADDRESS;
  }
  return environment;
}

export function managedAndroidReady(serial: string, runtime: AndroidRuntime, now = Date.now()) {
  if (!managedAdbPort(runtime)) return true;
  const directory = process.env.RUNTIME_DIRECTORY;
  if (!directory || !isAbsolute(directory)) return false;
  try {
    const { online, at } = JSON.parse(readFileSync(join(directory, "android-ready.json"), "utf8"));
    return typeof at === "number" && now - at >= 0 && now - at < 45_000 &&
      Array.isArray(online) && online.includes(serial);
  } catch { return false; }
}

export async function androidExecutable(runtime: AndroidRuntime) {
  if (runtime === "sdk") {
    const { AGENT_HUB_SDK_ADB_PATH, ANDROID_HOME, ANDROID_SDK_ROOT, LOCALAPPDATA } = process.env;
    const binary = process.platform === "win32" ? "adb.exe" : "adb";
    const root = ANDROID_HOME || ANDROID_SDK_ROOT || (LOCALAPPDATA && join(LOCALAPPDATA, "Android", "Sdk"));
    return [AGENT_HUB_SDK_ADB_PATH, root && join(root, "platform-tools", binary)]
      .find(path => path && isAbsolute(path) && existsSync(path));
  }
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
