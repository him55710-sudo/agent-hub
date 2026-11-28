import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { writeTeamJson } from "./team-feed";

const filename = "poke-api-key.json";

function keyDirectory(localDir: string) {
  return join(dirname(localDir), "connections");
}

export function protectKey(value: string, operation: "Protect" | "Unprotect", service: "Poke" | "Instagram" | "Cue" | "Telegram" = "Poke"): Promise<string> {
  const executable = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const input = operation === "Protect"
    ? "[Text.Encoding]::UTF8.GetBytes($value)"
    : "[Convert]::FromBase64String($value)";
  const output = operation === "Protect"
    ? "[Convert]::ToBase64String($result)"
    : "[Text.Encoding]::UTF8.GetString($result)";
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$value = [Console]::In.ReadToEnd()",
    "Add-Type -AssemblyName System.Security",
    "$entropy = [Text.Encoding]::UTF8.GetBytes('Agent Hub "+service+" API v1')",
    `$result = [Security.Cryptography.ProtectedData]::${operation}(${input}, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)`,
    `[Console]::Out.Write(${output})`,
  ].join("\r\n");

  return new Promise((resolve, reject) => {
    const child = execFile(executable, [
      "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64"),
    ], { encoding: "utf8", windowsHide: true, timeout: 8_000, maxBuffer: 16_384 }, (error, result) => {
      if (error || !result) reject(new Error("Windows 키 보관소에 접근하지 못했습니다."));
      else resolve(result);
    });
    child.stdin?.on("error", () => reject(new Error("Windows 키 보관소에 접근하지 못했습니다.")));
    child.stdin?.end(value, "utf8");
  });
}

export function hasSavedPokeKey(localDir: string) {
  return process.platform === "win32" && existsSync(join(keyDirectory(localDir), filename));
}

export async function savePokeKey(localDir: string, key: string) {
  if (process.platform !== "win32") throw new Error("Windows에서 Poke 키를 저장할 수 있습니다.");
  const protectedKey = await protectKey(key, "Protect");
  writeTeamJson(keyDirectory(localDir), filename, { protectedKey });
}

export async function readPokeKey(localDir: string) {
  if (!hasSavedPokeKey(localDir)) return undefined;
  const saved = JSON.parse(readFileSync(join(keyDirectory(localDir), filename), "utf8")) as { protectedKey?: string };
  if (!saved.protectedKey) throw new Error("저장된 Poke 키를 읽지 못했습니다.");
  return protectKey(saved.protectedKey, "Unprotect");
}
