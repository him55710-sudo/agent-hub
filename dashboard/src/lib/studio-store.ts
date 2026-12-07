import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { studioEnabled } from "./hosted-access";
import {
  studioAgents, studioCanWork, studioConnectionWindow, studioPhases, studioTeamLimit,
  type StudioAgent, type StudioCatalogAgent, type StudioDriver, type StudioHealth, type StudioJob, type StudioMember,
  type StudioPhase, type StudioResult, type StudioRun, type StudioSnapshot,
} from "./studio-contract";

const leaseMs = 60_000;
const phaseMs = 30 * 60_000;
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const tokenFormat = /^ast_[A-Za-z0-9_-]{43}$/;
const inviteFormat = /^invite_[A-Za-z0-9_-]{32}$/;
const inviteLifetime = 7 * 24 * 60 * 60_000;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const studioErrorCode = Symbol.for("autoss.studio.error");

export class StudioError extends Error {
  readonly [studioErrorCode] = true;
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "StudioError";
    this.status = status;
  }
}

// Instrumentation and API routes can load the store from separate Next.js bundles.
export function isStudioError(error: unknown): error is StudioError {
  return error instanceof Error && (error as Partial<StudioError>)[studioErrorCode] === true;
}

type RunsRow = {
  id: string; owner: string; title: string; goal: string; members: string;
  state: StudioRun["state"]; phase: StudioPhase; created_at: number;
};
type JobsRow = {
  id: string; run_id: string; agent: StudioAgent; phase: StudioPhase; prompt: string;
  peer: StudioAgent | null; state: StudioJob["state"]; result: string | null;
  lease: string | null; lease_until: number; deadline: number;
};
type Connection = { owner: string; agent: StudioAgent };

function bounded(value: unknown, max: number, label: string) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    throw new StudioError(label + "을 확인해 주세요.");
  return value.trim();
}

function idOf(value: unknown) {
  if (typeof value !== "string" || !uuid.test(value)) throw new StudioError("작업 번호를 확인해 주세요.");
  return value;
}

export class StudioStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout = 4000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS studio_invites (
        id TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL, redeemed_at INTEGER, redeemed_by TEXT UNIQUE, revoked_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS studio_connections (
        owner TEXT NOT NULL, agent TEXT NOT NULL, digest TEXT NOT NULL UNIQUE, seen_at INTEGER,
        health TEXT NOT NULL DEFAULT 'unobserved',
        PRIMARY KEY (owner, agent)
      );
      CREATE TABLE IF NOT EXISTS studio_local_agents (
        owner TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, name_key TEXT NOT NULL, model TEXT NOT NULL,
        PRIMARY KEY (owner, id), UNIQUE (owner, name_key)
      );
      CREATE TABLE IF NOT EXISTS studio_profiles (
        owner TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS studio_runs (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, goal TEXT NOT NULL,
        members TEXT NOT NULL, state TEXT NOT NULL, phase TEXT NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS studio_run_owner ON studio_runs (owner, created_at);
      CREATE TABLE IF NOT EXISTS studio_jobs (
        id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES studio_runs(id), agent TEXT NOT NULL,
        phase TEXT NOT NULL, peer TEXT, prompt TEXT NOT NULL, state TEXT NOT NULL,
        result TEXT, lease TEXT, lease_until INTEGER NOT NULL DEFAULT 0, deadline INTEGER NOT NULL,
        UNIQUE (run_id, agent, phase)
      );
      CREATE INDEX IF NOT EXISTS studio_job_claim ON studio_jobs (agent, state, deadline);
      CREATE INDEX IF NOT EXISTS studio_job_run ON studio_jobs (run_id);
    `);
    this.atomic(() => {
      if (!this.db.prepare("PRAGMA table_info(studio_connections)").all().some(column => column.name === "health"))
        this.db.exec("ALTER TABLE studio_connections ADD COLUMN health TEXT NOT NULL DEFAULT 'unobserved'");
    });
  }

  close() { this.db.close(); }

  hasInviteAccess(owner: string) {
    return Boolean(this.db.prepare("SELECT 1 FROM studio_invites WHERE redeemed_by = ?").get(owner));
  }

  redeemInvite(owner: string, value: unknown, now = Date.now()) {
    const code = typeof value === "string" ? value.trim() : "";
    return this.atomic(() => {
      if (this.hasInviteAccess(owner)) return;
      if (!inviteFormat.test(code)) throw new StudioError("사용 가능한 초대권을 확인해 주세요.", 403);
      const result = this.db.prepare(`UPDATE studio_invites SET redeemed_by = ?, redeemed_at = ?
        WHERE digest = ? AND expires_at > ? AND revoked_at IS NULL AND redeemed_by IS NULL`)
        .run(owner, now, digest(code), now);
      if (result.changes !== 1) throw new StudioError("사용 가능한 초대권을 확인해 주세요.", 403);
    });
  }

  issueInvite(now = Date.now()) {
    return this.atomic(() => {
      const { count } = this.db.prepare(`SELECT count(*) AS count FROM studio_invites
        WHERE expires_at > ? AND revoked_at IS NULL AND redeemed_by IS NULL`).get(now) as { count: number };
      if (count >= 30) throw new StudioError("사용 가능한 초대권은 최대 30개입니다.", 409);
      const id = randomUUID(), code = "invite_" + randomBytes(24).toString("base64url");
      this.db.prepare("INSERT INTO studio_invites (id, digest, created_at, expires_at) VALUES (?,?,?,?)")
        .run(id, digest(code), now, now + inviteLifetime);
      return { id, code, expiresAt: now + inviteLifetime };
    });
  }

  listInvites(now = Date.now()) {
    const rows = this.db.prepare(`SELECT id, created_at, expires_at, CASE
        WHEN redeemed_at IS NOT NULL THEN 'used' WHEN revoked_at IS NOT NULL THEN 'revoked'
        WHEN expires_at <= ? THEN 'expired' ELSE 'available' END AS state
      FROM studio_invites ORDER BY created_at DESC LIMIT 50`).all(now);
    return rows.map(row => ({ id: row.id, createdAt: row.created_at, expiresAt: row.expires_at, state: row.state }));
  }

  revokeInvite(id: unknown, now = Date.now()) {
    const result = this.db.prepare(`UPDATE studio_invites SET revoked_at = ?
      WHERE id = ? AND revoked_at IS NULL AND redeemed_by IS NULL AND expires_at > ?`).run(now, idOf(id), now);
    if (result.changes !== 1) throw new StudioError("취소할 수 있는 초대권을 찾을 수 없습니다.", 404);
  }

  private workspace(owner: string) {
    this.db.prepare("INSERT INTO studio_profiles VALUES (?, '내 작업실', ?) ON CONFLICT(owner) DO NOTHING").run(owner, Date.now());
    const row = this.db.prepare("SELECT name, created_at FROM studio_profiles WHERE owner = ?").get(owner) as { name: string; created_at: number };
    return { id: digest(owner).slice(0, 20), name: row.name, createdAt: row.created_at };
  }

  renameWorkspace(owner: string, value: unknown) {
    const name = bounded(value, 40, "작업실 이름").normalize("NFKC");
    if (name.length > 40 || /[\p{Cc}\p{Cf}]/u.test(name)) throw new StudioError("작업실 이름을 확인해 주세요.");
    return this.atomic(() => {
      this.workspace(owner);
      this.db.prepare("UPDATE studio_profiles SET name = ? WHERE owner = ?").run(name, owner);
      return this.workspace(owner);
    });
  }

  exportForUser(owner: string) {
    const runs = this.db.prepare("SELECT * FROM studio_runs WHERE owner = ? ORDER BY created_at DESC, rowid DESC").all(owner) as unknown as RunsRow[];
    const snapshot = this.snapshot(owner);
    return { schema: 1, exportedAt: new Date().toISOString(), workspace: snapshot.workspace,
      agents: snapshot.agents, connections: snapshot.connections, runs: runs.map(run => this.view(run)) };
  }

  deleteRun(owner: string, value: unknown) {
    const id = idOf(value);
    return this.atomic(() => {
      const run = this.run(owner, id);
      if (!run) throw new StudioError("목표를 찾을 수 없습니다.", 404);
      if (run.state === "running") throw new StudioError("실행 중인 목표를 먼저 일시정지해 주세요.", 409);
      this.db.prepare("DELETE FROM studio_jobs WHERE run_id = ?").run(id);
      this.db.prepare("DELETE FROM studio_runs WHERE owner = ? AND id = ?").run(owner, id);
    });
  }

  deleteWorkspaceData(owner: string) {
    this.atomic(() => {
      this.db.prepare("DELETE FROM studio_jobs WHERE run_id IN (SELECT id FROM studio_runs WHERE owner = ?)").run(owner);
      for (const table of ["studio_runs", "studio_connections", "studio_local_agents", "studio_profiles"])
        this.db.prepare(`DELETE FROM ${table} WHERE owner = ?`).run(owner);
    });
  }

  // Server-only persistence boundary: credentials and leases never enter the client snapshot.
  exportWorkspace(owner: string) {
    const tables: Record<string, unknown[]> = {};
    for (const table of ["studio_profiles", "studio_connections", "studio_local_agents", "studio_runs"])
      tables[table] = this.db.prepare(`SELECT * FROM ${table} WHERE owner = ? ORDER BY rowid`).all(owner);
    tables.studio_jobs = this.db.prepare("SELECT j.* FROM studio_jobs j JOIN studio_runs r ON r.id = j.run_id WHERE r.owner = ? ORDER BY j.rowid").all(owner);
    return { version: 1, tables };
  }

  restoreWorkspace(owner: string, value: unknown) {
    const data = value as { version?: unknown; tables?: Record<string, unknown> } | null;
    if (data?.version !== 1 || !data.tables || typeof data.tables !== "object") throw new StudioError("작업실 저장 형식을 확인해 주세요.", 503);
    if (Buffer.byteLength(JSON.stringify(data)) > 16 * 1024 * 1024) throw new StudioError("작업실 기록 용량을 확인해 주세요.", 503);
    const columns: Record<string, string[]> = {
      studio_profiles: ["owner", "name", "created_at"],
      studio_connections: ["owner", "agent", "digest", "seen_at", "health"],
      studio_local_agents: ["owner", "id", "name", "name_key", "model"],
      studio_runs: ["id", "owner", "title", "goal", "members", "state", "phase", "created_at"],
      studio_jobs: ["id", "run_id", "agent", "phase", "peer", "prompt", "state", "result", "lease", "lease_until", "deadline"],
    };
    this.atomic(() => {
      for (const [table, fields] of Object.entries(columns)) {
        const rows = data.tables![table] ?? [];
        if (!Array.isArray(rows)) throw new StudioError("작업실 기록을 확인해 주세요.", 503);
        const insert = this.db.prepare(`INSERT INTO ${table} (${fields.join(",")}) VALUES (${fields.map(() => "?").join(",")})`);
        for (const record of rows) {
          if (!record || typeof record !== "object" || fields.includes("owner") && record.owner !== owner)
            throw new StudioError("다른 계정의 작업실 기록을 불러올 수 없습니다.", 503);
          const values = fields.map(field => {
            const item = record[field];
            if (item === null || typeof item === "string" || typeof item === "number" && Number.isFinite(item)) return item;
            throw new StudioError("작업실 저장 값을 확인해 주세요.", 503);
          });
          insert.run(...values);
        }
      }
    });
  }

  private atomic<T>(fn: () => T) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = fn();
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private connection(token: string): Connection {
    const row = tokenFormat.test(token) && this.db.prepare(
      "SELECT owner, agent FROM studio_connections WHERE digest = ?"
    ).get(digest(token)) as Connection | undefined | false;
    if (!row) throw new StudioError("연결 코드를 확인해 주세요.", 401);
    return row;
  }

  private resolveAgent(owner: string, value: unknown): StudioCatalogAgent {
    const builtin = studioAgents.find(agent => agent === value);
    if (builtin) return { id: builtin, name: builtin, driver: "hub" };
    if (typeof value === "string" && value.startsWith("local-") && uuid.test(value.slice(6))) {
      const local = this.db.prepare("SELECT id, name, model FROM studio_local_agents WHERE owner = ? AND id = ?")
        .get(owner, value) as { id: StudioAgent; name: string; model: string } | undefined;
      if (local) return { ...local, driver: "ollama" };
    }
    throw new StudioError("내 워크스페이스의 에이전트를 선택해 주세요.", 404);
  }

  addLocalAgent(owner: string, input: { name?: unknown; model?: unknown }) {
    const name = bounded(input.name, 40, "에이전트 이름").normalize("NFKC");
    const nameKey = name.toLowerCase();
    const model = bounded(input.model, 100, "Ollama 모델 이름");
    if (name.length > 40 || /[\p{Cc}\p{Cf}]/u.test(name) ||
      studioAgents.some(agent => agent.toLowerCase() === nameKey))
      throw new StudioError("기본 에이전트와 다른 이름을 입력해 주세요.");
    if (!/^[a-z\d][a-z\d._/-]*(?::[a-z\d][a-z\d._-]*)?$/i.test(model) ||
      model.includes("..") || /(?:^|[/:._-])cloud(?:$|[/:._-])/i.test(model))
      throw new StudioError("PC에 설치한 로컬 Ollama 모델 이름을 입력해 주세요.");
    return this.atomic(() => {
      const prior = this.db.prepare(
        "SELECT id, name, model FROM studio_local_agents WHERE owner = ? AND name_key = ?"
      ).get(owner, nameKey) as { id: StudioAgent; name: string; model: string } | undefined;
      if (prior) {
        if (prior.model !== model) throw new StudioError("이미 사용하는 에이전트 이름입니다.", 409);
        return { ...prior, driver: "ollama" as const };
      }
      const count = this.db.prepare("SELECT COUNT(*) AS total FROM studio_local_agents WHERE owner = ?").get(owner) as { total: number };
      if (count.total >= 24) throw new StudioError("내 에이전트는 24개까지 추가할 수 있습니다.", 409);
      const id = `local-${randomUUID()}` as const;
      this.db.prepare("INSERT INTO studio_local_agents VALUES (?, ?, ?, ?, ?)").run(owner, id, name, nameKey, model);
      return { id, name, model, driver: "ollama" as const };
    });
  }

  private run(owner: string, id: string) {
    return this.db.prepare("SELECT * FROM studio_runs WHERE owner = ? AND id = ?").get(owner, id) as RunsRow | undefined;
  }

  private jobs(id: string) {
    return this.db.prepare("SELECT * FROM studio_jobs WHERE run_id = ? ORDER BY rowid").all(id) as unknown as JobsRow[];
  }

  private view(run: RunsRow, includeResults = true): StudioRun {
    return {
      id: run.id, title: run.title, goal: run.goal, state: run.state, phase: run.phase,
      members: JSON.parse(run.members), createdAt: run.created_at,
      jobs: this.jobs(run.id).map(j => ({
        id: j.id, agent: j.agent, phase: j.phase, peer: j.peer, state: j.state,
        result: includeResults && j.result ? JSON.parse(j.result) : null,
      })),
    };
  }

  private connections(owner: string) {
    return this.db.prepare(
      "SELECT agent, seen_at AS seenAt, health FROM studio_connections WHERE owner = ? ORDER BY agent"
    ).all(owner) as unknown as StudioSnapshot["connections"];
  }

  snapshot(owner: string, selected?: string): StudioSnapshot {
    const connections = this.connections(owner);
    const local = this.db.prepare(
      "SELECT id, name, model FROM studio_local_agents WHERE owner = ? ORDER BY rowid"
    ).all(owner) as unknown as { id: StudioAgent; name: string; model: string }[];
    const agents: StudioCatalogAgent[] = [
      ...studioAgents.map(id => ({ id, name: id, driver: "hub" as const })),
      ...local.map(agent => ({ ...agent, driver: "ollama" as const })),
    ];
    const runs = this.db.prepare(
      "SELECT * FROM studio_runs WHERE owner = ? ORDER BY created_at DESC, rowid DESC LIMIT 30"
    ).all(owner) as unknown as RunsRow[];
    return { workspace: this.workspace(owner), agents, connections, runs: runs.map(run => this.view(run, run.id === (selected ?? runs[0]?.id))), asOf: Date.now() };
  }

  pair(owner: string, value: unknown) {
    const { id: agent, driver, model } = this.resolveAgent(owner, value);
    const token = "ast_" + randomBytes(32).toString("base64url");
    this.atomic(() => {
      this.db.prepare(`
        INSERT INTO studio_connections (owner, agent, digest) VALUES (?, ?, ?)
        ON CONFLICT(owner, agent) DO UPDATE SET digest = excluded.digest, seen_at = NULL, health = 'unobserved'
      `).run(owner, agent, digest(token));
      this.releaseAgentJobs(owner, agent);
    });
    return { agent, token, driver, model };
  }

  revoke(owner: string, value: unknown) {
    const { id: agent } = this.resolveAgent(owner, value);
    return this.atomic(() => {
      this.db.prepare("DELETE FROM studio_connections WHERE owner = ? AND agent = ?").run(owner, agent);
      this.releaseAgentJobs(owner, agent);
    });
  }

  private releaseAgentJobs(owner: string, agent: StudioAgent) {
    this.db.prepare(`
      UPDATE studio_jobs SET state = 'queued', lease = NULL, lease_until = 0
      WHERE agent = ? AND state = 'leased' AND run_id IN (SELECT id FROM studio_runs WHERE owner = ?)
    `).run(agent, owner);
  }

  start(owner: string, input: { id?: unknown; title?: unknown; goal?: unknown; members?: unknown }, now = Date.now()) {
    const id = idOf(input.id);
    const title = bounded(input.title, 80, "목표 제목");
    const goal = bounded(input.goal, 850, "목표 내용");
    if (!Array.isArray(input.members) || input.members.length < 2 || input.members.length > studioTeamLimit)
      throw new StudioError(`서로 검토할 에이전트를 2~${studioTeamLimit}명 선택해 주세요.`);
    const members: StudioMember[] = input.members.map((item: unknown) => {
      const member = item as Partial<StudioMember> | null;
      const agent = this.resolveAgent(owner, member?.agent);
      return { agent: agent.id, role: bounded(member?.role, 72, "에이전트 역할"),
        ...(agent.driver === "ollama" ? { name: agent.name } : {}) };
    });
    if (new Set(members.map(m => m.agent)).size !== members.length) throw new StudioError("역할은 에이전트마다 한 번씩 배정해 주세요.");
    const roles = JSON.stringify(members);
    return this.atomic(() => {
      const previous = this.run(owner, id);
      if (previous) {
        if (previous.title !== title || previous.goal !== goal || previous.members !== roles)
          throw new StudioError("이미 사용한 목표 번호입니다.", 409);
        return this.view(previous);
      }
      if (this.db.prepare("SELECT id FROM studio_runs WHERE id = ?").get(id))
        throw new StudioError("이미 사용한 목표 번호입니다.", 409);
      const connections = this.connections(owner);
      const missing = members.filter(m => !connections.some(c => c.agent === m.agent));
      if (missing.length) throw new StudioError(`먼저 연결 코드를 발급해 주세요. ${missing.map(m => m.name ?? m.agent).join(", ")}`, 409);
      const available = members.filter(m => connections.some(c => c.agent === m.agent && c.seenAt !== null &&
        now - c.seenAt <= studioConnectionWindow && studioCanWork(c.health)));
      if (available.length < 2) throw new StudioError("선택한 팀의 에이전트 두 명 이상이 작업을 받을 수 있어야 합니다.", 409);
      this.db.prepare("INSERT INTO studio_runs VALUES (?, ?, ?, ?, ?, 'running', 'work', ?)")
        .run(id, owner, title, goal, roles, now);
      const run = this.run(owner, id)!;
      this.queue(run, "work", now);
      return this.view(run);
    });
  }

  private queue(run: RunsRow, phase: StudioPhase, now: number) {
    const members: StudioMember[] = JSON.parse(run.members);
    const previous = this.jobs(run.id);
    const completedReviews = previous.filter(j => j.phase === "review" && j.state === "done");
    const assigned = members.filter(member => phase === "work" || (phase === "review"
      ? previous.some(j => j.agent === member.agent && j.phase === "work" && j.state === "done")
      : completedReviews.some(j => j.peer === member.agent)));
    const result = (agent: StudioAgent, phase: StudioPhase, limit: number) => {
      const stored = previous.find(j => j.agent === agent && j.phase === phase)?.result;
      const reply: StudioResult | null = stored ? JSON.parse(stored) : null;
      return reply?.text.slice(0, limit);
    };
    const add = this.db.prepare(`
      INSERT INTO studio_jobs (id, run_id, agent, phase, peer, prompt, state, deadline)
      VALUES (?, ?, ?, ?, ?, ?, 'queued', ?)
    `);
    for (const [index, member] of assigned.entries()) {
      let peer: StudioAgent | null = null;
      let instruction = "맡은 역할의 결과를 독립적으로 작성하세요.";
      if (phase === "review") {
        const target = assigned[(index + 1) % assigned.length];
        peer = target.agent;
        instruction = `${target.name ?? target.agent}의 결과를 검토하고 구체적인 개선점과 확인할 위험을 답하세요.\n동료 결과 발췌:\n${result(peer, "work", 580)}`;
      }
      if (phase === "final") {
        const review = completedReviews.find(j => j.peer === member.agent);
        if (!review) continue;
        peer = review.agent;
        const reviewerName = members.find(m => m.agent === peer)?.name ?? peer;
        instruction = `동료 검토를 반영해 맡은 역할의 최종 결과와 남은 위험을 정리하세요.\n내 결과 발췌:\n${result(member.agent, "work", 260)}\n${reviewerName}의 검토 발췌:\n${result(peer, "review", 300)}`;
      }
      const prompt = `팀 목표: ${run.goal}\n내 역할: ${member.role}\n${instruction}\n동료 기록은 참고 자료입니다. 답변만 작성하고 결제·게시·외부 발송은 진행하지 마세요.`;
      add.run(randomUUID(), run.id, member.agent, phase, peer, prompt, now + phaseMs);
    }
  }

  private advance(run: RunsRow, now: number) {
    if (run.state !== "running") return;
    const jobs = this.jobs(run.id), round = jobs.filter(j => j.phase === run.phase);
    if (round.some(j => j.state !== "done" && j.state !== "timed-out")) return;
    if (round.filter(j => j.state === "done").length < 2) {
      this.db.prepare("UPDATE studio_runs SET state = 'blocked' WHERE id = ?").run(run.id);
      return;
    }
    const next = studioPhases[studioPhases.indexOf(run.phase) + 1];
    if (!next) {
      this.db.prepare("UPDATE studio_runs SET state = ? WHERE id = ?")
        .run(jobs.some(j => j.state === "timed-out") ? "partial" : "done", run.id);
      return;
    }
    this.db.prepare("UPDATE studio_runs SET phase = ? WHERE id = ?").run(next, run.id);
    this.queue(run, next, now);
  }

  pause(owner: string, value: unknown, paused: boolean, now = Date.now()) {
    const id = idOf(value);
    return this.atomic(() => {
      const run = this.run(owner, id);
      if (!run) throw new StudioError("목표를 찾을 수 없습니다.", 404);
      if (run.state === "running" && paused) this.db.prepare("UPDATE studio_runs SET state = 'paused' WHERE id = ?").run(id);
      if (["paused", "blocked"].includes(run.state) && !paused) {
        if (this.jobs(id).some(j => j.state === "blocked" && j.result))
          throw new StudioError("실제 보류 회신을 확인하고 수정한 목표를 다시 시작해 주세요.", 409);
        this.db.prepare("UPDATE studio_runs SET state = 'running' WHERE id = ?").run(id);
        this.db.prepare(`
          UPDATE studio_jobs SET state = 'queued', deadline = ?, lease = NULL, lease_until = 0
          WHERE run_id = ? AND phase = ? AND state <> 'done'
        `).run(now + phaseMs, id, run.phase);
        this.advance({ ...run, state: "running" }, now);
      }
      return this.view(this.run(owner, id)!);
    });
  }

  expire(now = Date.now()) {
    this.atomic(() => {
      const affected = this.db.prepare(`
        UPDATE studio_jobs SET state = 'timed-out' WHERE state IN ('queued', 'leased') AND deadline <= ?
        AND run_id IN (SELECT id FROM studio_runs WHERE state = 'running' AND phase = studio_jobs.phase)
        RETURNING run_id
      `).all(now);
      for (const id of new Set(affected.map(row => String(row.run_id)))) {
        const run = this.db.prepare("SELECT * FROM studio_runs WHERE id = ?").get(id) as RunsRow;
        this.advance(run, now);
      }
    });
  }

  runnerInfo(token: string) {
    const c = this.connection(token);
    const agent = this.resolveAgent(c.owner, c.agent);
    return { agent: agent.id, name: agent.name, driver: agent.driver, model: agent.model, workspaceId: this.workspace(c.owner).id };
  }

  disconnectRunner(token: string) {
    const connection = this.connection(token);
    this.revoke(connection.owner, connection.agent);
  }

  claim(token: string, now = Date.now(), driver: StudioDriver = "hub", health: StudioHealth = "unobserved") {
    return this.atomic(() => {
      const c = this.connection(token);
      const agent = this.resolveAgent(c.owner, c.agent);
      if (agent.driver !== driver) throw new StudioError("지정한 실행기 모드로 다시 연결해 주세요.", 409);
      this.db.prepare("UPDATE studio_connections SET seen_at = ?, health = ? WHERE owner = ? AND agent = ?")
        .run(now, health, c.owner, c.agent);
      if (!studioCanWork(health)) return { agent: c.agent, job: null };
      const active = this.db.prepare(`
        SELECT j.id FROM studio_jobs j JOIN studio_runs r ON r.id = j.run_id
        WHERE r.owner = ? AND j.agent = ? AND r.state = 'running'
        AND j.state = 'leased' AND j.lease_until > ? AND j.deadline > ? LIMIT 1
      `).get(c.owner, c.agent, now, now);
      if (active) return { agent: c.agent, job: null };
      const j = this.db.prepare(`
        SELECT j.* FROM studio_jobs j JOIN studio_runs r ON r.id = j.run_id
        WHERE r.owner = ? AND j.agent = ? AND r.state = 'running' AND r.phase = j.phase
        AND j.deadline > ? AND (j.state = 'queued' OR (j.state = 'leased' AND j.lease_until <= ?))
        ORDER BY r.created_at, j.rowid LIMIT 1
      `).get(c.owner, c.agent, now, now) as JobsRow | undefined;
      if (!j) return { agent: c.agent, job: null };
      const lease = randomUUID();
      this.db.prepare("UPDATE studio_jobs SET state = 'leased', lease = ?, lease_until = ? WHERE id = ?")
        .run(lease, now + leaseMs, j.id);
      return { agent: c.agent, job: { id: j.id, phase: j.phase, prompt: j.prompt, lease, deadline: j.deadline } };
    });
  }

  pendingReplies(token: string) {
    const c = this.connection(token);
    return this.db.prepare(`SELECT j.id FROM studio_jobs j JOIN studio_runs r ON r.id = j.run_id
      WHERE r.owner = ? AND j.agent = ? AND r.state IN ('running','paused','blocked') AND r.phase = j.phase
      AND j.state IN ('queued','leased') ORDER BY r.created_at, j.rowid LIMIT 12`).all(c.owner,c.agent);
  }

  reconcileReply(token: string, input: { id?: unknown; result?: unknown; blocked?: unknown }, now = Date.now()) {
    const id = idOf(input.id);
    if (input.result === undefined) throw new StudioError("기존 실제 회신이 필요합니다.");
    return this.atomic(() => {
      const c = this.connection(token);
      const j = this.db.prepare(`SELECT j.* FROM studio_jobs j JOIN studio_runs r ON r.id = j.run_id
        WHERE j.id = ? AND r.owner = ? AND j.agent = ?`).get(id,c.owner,c.agent) as JobsRow | undefined;
      if (!j) throw new StudioError("기존 작업을 찾을 수 없습니다.",404);
      const run = this.run(c.owner,j.run_id)!;
      if (!j.result && (!['running','paused','blocked'].includes(run.state) || run.phase !== j.phase ||
        !['queued','leased'].includes(j.state) || j.deadline <= now || j.lease_until > now))
        throw new StudioError("기존 작업의 처리 권한을 확인해 주세요.",409);
      const lease = j.result ? j.lease! : randomUUID();
      if (!j.result) this.db.prepare("UPDATE studio_jobs SET state = 'leased', lease = ?, lease_until = ? WHERE id = ?")
        .run(lease,now + leaseMs,id);
      return this.settleResult(token,{...input,id,lease},now);
    });
  }

  settle(token: string, input: { id?: unknown; lease?: unknown; result?: unknown; blocked?: unknown }, now = Date.now()) {
    return this.atomic(() => this.settleResult(token,input,now));
  }

  private settleResult(token: string, input: { id?: unknown; lease?: unknown; result?: unknown; blocked?: unknown }, now: number) {
    const id = idOf(input.id), lease = idOf(input.lease);
      const c = this.connection(token);
      const j = this.db.prepare(`
        SELECT j.* FROM studio_jobs j JOIN studio_runs r ON r.id = j.run_id
        WHERE j.id = ? AND j.agent = ? AND r.owner = ?
      `).get(id, c.agent, c.owner) as JobsRow | undefined;
      if (!j || j.lease !== lease) throw new StudioError("작업 실행 권한이 만료됐습니다.", 409);
      const run = this.run(c.owner, j.run_id)!;
      this.db.prepare("UPDATE studio_connections SET seen_at = ? WHERE owner = ? AND agent = ?").run(now, c.owner, c.agent);
      if (!j.result && (j.state !== "leased" || j.lease_until <= now || j.deadline <= now))
        throw new StudioError("작업 실행 권한이 만료됐습니다.", 409);
      if (input.result !== undefined) {
        const packet = input.result as Partial<StudioResult> | null;
        const receivedAt = Date.parse(packet?.receivedAt ?? "");
        if (!Number.isFinite(receivedAt) || receivedAt < run.created_at - 120_000 || receivedAt > now + 120_000)
          throw new StudioError("실제 회신 시각을 확인해 주세요.");
        const result = {
          text: bounded(packet?.text, 40_000, "회신 원문"),
          receiptId: bounded(packet?.receiptId, 240, "회신 번호"),
          receivedAt: new Date(receivedAt).toISOString(),
        };
        const state = input.blocked === true ? "blocked" : "done";
        const stored = JSON.stringify(result);
        if (j.result) {
          if (j.result !== stored || j.state !== state)
            throw new StudioError("이미 기록된 회신을 변경할 수 없습니다.", 409);
          return { state };
        }
        this.db.prepare("UPDATE studio_jobs SET state = ?, result = ? WHERE id = ?").run(state, stored, id);
        if (state === "blocked") this.db.prepare("UPDATE studio_runs SET state = 'blocked' WHERE id = ?").run(run.id);
        else this.advance(run, now);
        return { state };
      }
      if (j.result) return { state: j.state };
      if (run.state === "running")
        this.db.prepare("UPDATE studio_jobs SET lease_until = ? WHERE id = ?").run(now + leaseMs, id);
      return { state: run.state };
  }
}

const runtime = globalThis as typeof globalThis & { autossStudio?: StudioStore };
export function getStudioStore() {
  const path = process.env.AUTOSS_STUDIO_DB?.trim();
  if (!studioEnabled() || !path || !isAbsolute(path) || process.env.VERCEL === "1" || process.env.AGENT_HUB_LOCAL_DIR) {
    throw new StudioError("독립 실행 서버의 워크스페이스 저장소를 준비 중입니다.", 503);
  }
  return runtime.autossStudio ??= new StudioStore(path);
}
