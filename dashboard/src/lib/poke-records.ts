import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { cloudId } from "./cloud-poke-protocol";
import { writeTeamJson } from "./team-feed";

export class PokeRecordConflict extends Error {}
function folder(dir: string, scope: string) {
  if (!/^[a-f0-9]{64}$/.test(scope)) throw Error("Invalid storage scope");
  return join(dir, "poke-server-records", scope);
}
function filename(id: string) {
  if (id !== "connection" && !cloudId(id)) throw Error("Invalid record ID");
  return id + ".json";
}
export function readPokeRecord(dir: string, scope: string, id: string) {
  const file = join(folder(dir, scope), filename(id));
  try {
    const bytes = readFileSync(file);
    return { value: JSON.parse(bytes.toString("utf8")), etag: createHash("sha256").update(bytes).digest("hex") };
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}
export function listPokeRecords(dir: string, scope: string) {
  const root = folder(dir, scope);
  if (!existsSync(root)) return [];
  return readdirSync(root).filter(file => cloudId(file.slice(0, -5)) && file.endsWith(".json")).map(file => ({
    id: file.slice(0, -5), uploadedAt: statSync(join(root, file)).mtime.toISOString(),
  }));
}
export function writePokeRecord(dir: string, scope: string, id: string, value: unknown, etag?: string) {
  const root = folder(dir, scope), file = filename(id), bytes = JSON.stringify(value);
  if (!bytes || Buffer.byteLength(bytes) > 512000 || etag !== undefined && !/^[a-f0-9]{64}$/.test(etag)) throw Error("Invalid record");
  if (!value || typeof value !== "object" || (id === "connection" ? !("at" in value) : !("id" in value) || value.id !== id)) throw Error("Invalid record identity");
  mkdirSync(root, { recursive: true });
  // The launcher admits one Hub process. Keep compare-and-write synchronous in
  // that process so simultaneous HTTP handlers cannot interleave, including after restart.
  const current = readPokeRecord(dir, scope, id);
  if (etag ? current?.etag !== etag : Boolean(current)) throw new PokeRecordConflict();
  writeTeamJson(root, file, value);
  return readPokeRecord(dir, scope, id)!;
}
