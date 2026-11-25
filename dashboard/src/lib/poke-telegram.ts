import { execFile } from "node:child_process";
import { join } from "node:path";
import { pokeTelegramDraftUrl } from "./team-channels";

export function openPokeTelegramDraft(message: string): Promise<void> {
  const powershell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$open = New-Object System.Diagnostics.ProcessStartInfo",
    "$open.FileName = [Console]::In.ReadToEnd()",
    "$open.UseShellExecute = $true",
    "[System.Diagnostics.Process]::Start($open) | Out-Null",
  ].join("\r\n");

  return new Promise((resolve, reject) => {
    const child = execFile(powershell, [
      "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64"),
    ], { windowsHide: true, timeout: 8_000 }, (error) => {
      if (error) reject(error);
      else resolve();
    });
    child.stdin?.on("error", reject);
    child.stdin?.end(pokeTelegramDraftUrl(message), "ascii");
  });
}
