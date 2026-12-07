import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Pool, type PoolClient } from "pg";
import { studioEnabled } from "./hosted-access";
import { getStudioStore, StudioError, StudioStore } from "./studio-store";

type StoredWorkspace = ReturnType<StudioStore["exportWorkspace"]>;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const databaseUrl = () => process.env.AUTOSS_STUDIO_DATABASE_URL?.trim() ||
  process.env.AUTOSS_STUDIO_DATABASE_DATABASE_URL?.trim() || process.env.AUTOSS_STUDIO_DATABASE_POSTGRES_URL?.trim() ||
  process.env.DATABASE_URL?.trim();
const runtime = globalThis as typeof globalThis & { studioDatabase?: { url: string; pool: Pool; schema: Promise<void> } };

export function studioDatabaseReady() {
  const url = databaseUrl();
  if (!studioEnabled() || process.env.AGENT_HUB_LOCAL_DIR?.trim()) return false;
  if (url) {
    try { return ["postgres:", "postgresql:"].includes(new URL(url).protocol); } catch { return false; }
  }
  return process.env.VERCEL !== "1" && Boolean(process.env.AUTOSS_STUDIO_DB?.trim());
}

async function postgres() {
  const url = databaseUrl();
  if (!url || !studioDatabaseReady()) throw new StudioError("작업실 저장소 연결을 준비하고 있습니다.", 503);
  if (runtime.studioDatabase?.url === url) {
    await runtime.studioDatabase.schema;
    return runtime.studioDatabase.pool;
  }
  const pool = new Pool({ connectionString: url, max: 3, idleTimeoutMillis: 15_000, connectionTimeoutMillis: 10_000 });
  const schema = pool.query(`
    CREATE TABLE IF NOT EXISTS autoss_studio_workspaces (
      owner TEXT PRIMARY KEY,
      state JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS autoss_studio_runner_tokens (
      digest TEXT PRIMARY KEY,
      owner TEXT NOT NULL REFERENCES autoss_studio_workspaces(owner) ON DELETE CASCADE,
      agent TEXT NOT NULL,
      UNIQUE(owner, agent)
    );
  `).then(() => {});
  runtime.studioDatabase = { url, pool, schema };
  try { await schema; } catch (error) { delete runtime.studioDatabase; await pool.end(); throw error; }
  return pool;
}

const emptyWorkspace = (): StoredWorkspace => ({ version: 1, tables: {} });
const tokens = (state: StoredWorkspace) => (state.tables.studio_connections ?? []) as { digest: string; agent: string }[];

async function saveWorkspace(client: PoolClient, owner: string, before: StoredWorkspace, after: StoredWorkspace) {
  const serialized = JSON.stringify(after);
  if (isDeepStrictEqual(JSON.parse(serialized), before)) return;
  if (Buffer.byteLength(serialized) > 16 * 1024 * 1024)
    throw new StudioError("작업실 기록 용량을 초과했습니다. 완료한 작업을 정리한 뒤 다시 시도해 주세요.", 413);
  await client.query("UPDATE autoss_studio_workspaces SET state = $1::jsonb, updated_at = NOW() WHERE owner = $2", [serialized, owner]);
  const index = (state: StoredWorkspace) => tokens(state).map(t => t.agent + ":" + t.digest).sort().join("|");
  if (index(before) === index(after)) return;
  await client.query("DELETE FROM autoss_studio_runner_tokens WHERE owner = $1", [owner]);
  for (const token of tokens(after))
    await client.query("INSERT INTO autoss_studio_runner_tokens (digest, owner, agent) VALUES ($1, $2, $3)", [token.digest, owner, token.agent]);
}

/** Each account has a transactional Postgres row; no local file is a production data store. */
export async function withStudioWorkspace<T>(owner: string, operation: (store: StudioStore) => T): Promise<T> {
  if (!studioEnabled() || process.env.AGENT_HUB_LOCAL_DIR?.trim()) throw new StudioError("작업실을 찾을 수 없습니다.", 404);
  if (!databaseUrl()) {
    const store = getStudioStore();
    store.expire();
    return operation(store);
  }
  const pool = await postgres();
  const client = await pool.connect();
  const store = new StudioStore(":memory:");
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '8s'");
    await client.query("SET LOCAL statement_timeout = '10s'");
    await client.query("INSERT INTO autoss_studio_workspaces (owner, state) VALUES ($1, $2::jsonb) ON CONFLICT (owner) DO NOTHING", [owner, JSON.stringify(emptyWorkspace())]);
    const result = await client.query("SELECT state FROM autoss_studio_workspaces WHERE owner = $1 FOR UPDATE", [owner]);
    const before = result.rows[0].state as StoredWorkspace;
    store.restoreWorkspace(owner, before);
    store.expire();
    const value = operation(store);
    await saveWorkspace(client, owner, before, store.exportWorkspace(owner));
    await client.query("COMMIT");
    return value;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { store.close(); client.release(); }
}

export async function withStudioRunner<T>(token: string, operation: (store: StudioStore) => T): Promise<T> {
  if (!/^ast_[A-Za-z0-9_-]{43}$/.test(token)) throw new StudioError("실행기 연결 코드를 확인해 주세요.", 401);
  if (!databaseUrl()) return operation(getStudioStore());
  const pool = await postgres();
  const result = await pool.query("SELECT owner FROM autoss_studio_runner_tokens WHERE digest = $1", [digest(token)]);
  const owner = result.rows[0]?.owner;
  if (typeof owner !== "string") throw new StudioError("실행기 연결 코드가 만료되었거나 해제됐습니다.", 401);
  // The store checks the token again while this account's row is locked, including after rotation.
  return withStudioWorkspace(owner, operation);
}
