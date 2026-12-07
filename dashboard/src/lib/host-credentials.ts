import { readFileSync } from "node:fs";
import { join } from "node:path";

export function readHostCredential(name: "telegram-token" | "poke-api-key" | "gateway-key") {
  const directory = process.env.CREDENTIALS_DIRECTORY;
  if (!directory) return;
  try {
    return readFileSync(join(directory, name), "utf8").trim() || undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      throw new Error("서버의 서비스 자격 증명을 읽지 못했습니다.");
  }
}
