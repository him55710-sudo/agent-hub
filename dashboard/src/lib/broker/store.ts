import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Pool, type PoolClient } from "pg";
import { brokerSchema } from "./schema";
import { localBrokerConfig } from "./config";
import {
  agent, BrokerError, deliveryMode, id, integer, key, object, parsedSend, parsedThread, scopes, taskStates, text,
  type Actor, type AgentId, type Delivery, type Envelope, type Scope, type Send, type Task, type TaskState, type Thread,
} from "./protocol";

type Database = Pool | PoolClient;
type Claims = { agent: AgentId; scopes: Scope[] };
export type StoredMessage = { envelope: Envelope; delivery: Delivery };
export type BridgeClaim = StoredMessage & { lease_id: string; thread: Thread; may_stage: boolean };
export type BridgeReport =
  | { kind: "waiting"; deliveredAt?: string; issue?: string; progress?: string }
  | { kind: "retry"; issue: string }
  | { kind: "failed"; issue: string }
  | { kind: "received"; deliveredAt?: string; providerReceipt: string; reply?: unknown; issue?: string };
type Stored = StoredMessage & { fingerprint: string };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const storedColumns = "to_jsonb(m) - 'fingerprint' AS envelope, to_jsonb(d) - 'lease_id' - 'lease_until' AS delivery, m.fingerprint";
const storedJoin = "hub_broker_messages m JOIN hub_broker_delivery d USING (message_id)";
const eligibleResults = `
  SELECT r.message_id,r.sender_id FROM hub_broker_messages r
  WHERE r.thread_id=$1 AND r.message_type='RESULT'
  AND EXISTS (SELECT 1 FROM hub_broker_messages c WHERE c.reply_to=r.message_id AND c.message_type='CRITIQUE'
    AND c.sender_id<>r.sender_id AND c.payload->>'verdict'='PASS')
  AND NOT EXISTS (SELECT 1 FROM hub_broker_messages c WHERE c.reply_to=r.message_id AND c.message_type='CRITIQUE'
    AND c.sender_id<>r.sender_id AND c.payload->>'verdict'='BLOCK')`;

function fail(code: string, message: string, status = 409): never { throw new BrokerError(code, message, status); }
function visible(thread: Thread | undefined, actor: Actor): Thread {
  if (!thread || (actor !== "owner" && !thread.participants.includes(actor))) fail("unknown_thread", "이 스레드에 접근할 수 없습니다.", 404);
  return thread;
}
const active = (ts: string, now: number) => Date.parse(ts) > now;
const mask = ({ envelope, delivery }: StoredMessage): StoredMessage => ({
  envelope, delivery: { state: delivery.state, attempts: delivery.attempts, offered_at: delivery.offered_at,
    delivered_at: delivery.delivered_at, received_at: delivery.received_at, provider_receipt: delivery.provider_receipt, failure: delivery.failure },
});

export function databaseUrl() {
  const value = process.env.AGENT_HUB_BROKER_DATABASE_URL?.trim() || localBrokerConfig().databaseUrl?.trim();
  if (!value) return;
  try { if (["postgres:", "postgresql:"].includes(new URL(value).protocol)) return value; } catch { /* Report unavailable in the API. */ }
}

export function brokerOwnerToken(authorization: string | null) {
  const configured = process.env.AGENT_HUB_BROKER_ADMIN_TOKEN?.trim();
  const expected = configured && configured.length >= 43 ? hash(configured) : localBrokerConfig().adminDigest;
  const token = authorization?.match(/^Bearer ([A-Za-z0-9_-]{43,128})$/)?.[1];
  return !!expected && !!token && timingSafeEqual(Buffer.from(hash(token), "hex"), Buffer.from(expected, "hex"));
}

export class BrokerStore {
  private schema?: Promise<void>;
  private readonly pool: Pool;
  constructor(pool: Pool) { this.pool = pool; }

  async ready() {
    this.schema ??= this.migrate().catch(error => { this.schema = undefined; throw error; });
    return this.schema;
  }

  private async migrate() {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock(888023011)");
      await db.query(brokerSchema);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { db.release(); }
  }

  private async transaction<T>(perform: (db: PoolClient) => Promise<T>): Promise<T> {
    await this.ready();
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      const result = await perform(db);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      await db.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { db.release(); }
  }

  async close() { await this.pool.end(); }

  async issueToken(input: unknown) {
    const row = object(input, ["agent", "scopes", "expires_in_minutes"]);
    const forAgent = agent(row.agent);
    if (!Array.isArray(row.scopes) || !row.scopes.length || row.scopes.some(scope => !scopes.includes(scope as Scope)) ||
      new Set(row.scopes).size !== row.scopes.length) fail("invalid_scope", "토큰에 필요한 범위만 선택하세요.", 400);
    const expires = integer(row.expires_in_minutes, 10, 43200, 4320);
    const token = "ahb_" + randomBytes(32).toString("base64url"), tokenId = randomUUID();
    await this.ready();
    await this.pool.query("INSERT INTO hub_broker_tokens (token_id,digest,agent,scopes,expires_at) VALUES ($1,$2,$3,$4,now()+make_interval(mins=>$5))",
      [tokenId, hash(token), forAgent, row.scopes, expires]);
    return { token_id: tokenId, token, agent: forAgent, scopes: row.scopes as Scope[] };
  }

  async revokeToken(tokenId: string) {
    await this.ready();
    const q = await this.pool.query("UPDATE hub_broker_tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE token_id=$1", [id(tokenId)]);
    if (!q.rowCount) fail("unknown_token", "등록된 토큰을 찾지 못했습니다.", 404);
  }

  async authenticate(authorization: string | null, scope: Scope, expected?: AgentId): Promise<Claims> {
    const token = authorization?.match(/^Bearer (ahb_[A-Za-z0-9_-]{43})$/)?.[1];
    if (!token) fail("invalid_token", "이 에이전트에 발행한 Bearer 토큰이 필요합니다.", 401);
    await this.ready();
    const result = await this.pool.query<Claims>(
      "UPDATE hub_broker_tokens SET last_seen_at=now() WHERE digest=$1 AND revoked_at IS NULL AND expires_at>now() " +
      "AND ($2::text IS NULL OR agent=$2) RETURNING agent,scopes", [hash(token), expected ?? null]);
    const identity = result.rows[0];
    if (!identity) fail("invalid_token", "에이전트 토큰과 만료 상태를 확인하세요.", 401);
    if (!identity.scopes.includes(scope)) fail("insufficient_scope", "이 동작을 허용한 토큰이 필요합니다.", 403);
    return identity;
  }

  async open(input: unknown, now = Date.now()): Promise<Thread> {
    const draft = parsedThread(input, now);
    return this.transaction(async db => {
      const created = await db.query<{ thread: Thread }>(
        "INSERT INTO hub_broker_threads (thread_id,project_id,title,participants,limits,expires_at) VALUES ($1,$2,$3,$4,$5,$6) " +
        "ON CONFLICT (thread_id) DO NOTHING RETURNING to_jsonb(hub_broker_threads) AS thread",
        [draft.thread_id, draft.project_id, draft.title, draft.participants, JSON.stringify(draft.limits), draft.expires_at]);
      if (created.rows[0]) return created.rows[0].thread;
      const prior = await this.thread(db, draft.thread_id);
      if (prior?.project_id !== draft.project_id || prior.title !== draft.title || !isDeepStrictEqual(prior.participants, draft.participants) ||
        !isDeepStrictEqual(prior.limits, draft.limits)) fail("thread_conflict", "스레드 번호가 이미 다른 내용에 사용됐습니다.");
      return prior;
    });
  }

  private async thread(db: Database, threadId: string, lock = false) {
    const q = await db.query<{ thread: Thread }>(
      "SELECT to_jsonb(t) AS thread FROM hub_broker_threads t WHERE thread_id=$1" + (lock ? " FOR UPDATE" : ""), [threadId]);
    return q.rows[0]?.thread;
  }

  async closeThread(threadId: string) {
    await this.ready();
    const result = await this.pool.query("UPDATE hub_broker_threads SET state='closed' WHERE thread_id=$1", [id(threadId)]);
    if (!result.rowCount) fail("unknown_thread", "스레드를 찾지 못했습니다.", 404);
  }

  private async message(db: Database, messageId: string) {
    const result = await db.query<Stored>(
      "SELECT " + storedColumns + " FROM " + storedJoin + " WHERE m.message_id=$1", [messageId]);
    return result.rows[0];
  }

  private async task(db: Database, taskId: string) {
    const result = await db.query<{ task: Task }>("SELECT to_jsonb(w) AS task FROM hub_broker_tasks w WHERE task_id=$1 FOR UPDATE", [taskId]);
    return result.rows[0]?.task;
  }

  private async sendWithin(db: PoolClient, actor: Actor, input: Send, now: number): Promise<StoredMessage> {
    const fingerprint = hash(JSON.stringify(input));
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["hub-broker:" + actor + ":" + input.idempotency_key]);
    const prior = await db.query<Stored>("SELECT " + storedColumns + " FROM " + storedJoin + " WHERE m.sender_id=$1 AND m.idempotency_key=$2",
      [actor, input.idempotency_key]);
    if (prior.rows[0]) {
      if (prior.rows[0].fingerprint !== fingerprint) fail("idempotency_conflict", "같은 키에 기록된 메시지의 내용이 다릅니다.");
      return mask(prior.rows[0]);
    }
    const thread = visible(await this.thread(db, input.thread_id, true), actor);
    if (thread.state !== "open" || !active(thread.expires_at, now)) fail("thread_closed", "스레드가 닫혔거나 기한이 지났습니다.");
    if (input.recipient_id === actor || (input.recipient_id !== "owner" && !thread.participants.includes(input.recipient_id)))
      fail("invalid_recipient", "스레드에 참여하는 다른 수신자를 선택하세요.", 403);

    const stats = await db.query<{ total: number; own: number }>(
      "SELECT count(*)::int AS total,count(*) FILTER (WHERE sender_id=$2)::int AS own FROM hub_broker_messages WHERE thread_id=$1",
      [thread.thread_id, actor]);
    if (stats.rows[0].total >= thread.limits.messages || stats.rows[0].own >= thread.limits.per_agent)
      fail("usage_limit", "이 스레드의 메시지 한도를 사용했습니다.", 429);

    const type = input.message_type, prev = input.reply_to ? (await this.message(db, input.reply_to))?.envelope : undefined;
    if (input.reply_to && (!prev || prev.thread_id !== thread.thread_id))
      fail("invalid_reply", "같은 스레드의 실제 메시지를 회신 대상으로 선택하세요.");
    if (prev && prev.recipient_id !== actor && !(type === "CRITIQUE" && prev.message_type === "RESULT" && prev.sender_id !== actor))
      fail("invalid_reply", "수신한 메시지 또는 스레드의 결과를 회신 대상으로 선택하세요.", 403);
    if (prev && prev.sender_id !== input.recipient_id && type !== "REQUEST" && type !== "VOTE")
      fail("invalid_reply", "회신의 수신자는 원래 발신자여야 합니다.");
    if (type === "CRITIQUE" && prev?.message_type !== "RESULT") fail("invalid_reply", "검토할 결과를 선택하세요.");

    const left = Date.parse(thread.expires_at);
    let expiry = Math.min(left, now + thread.limits.task_minutes * 60_000);
    if (input.expires_at) {
      const at = Date.parse(input.expires_at);
      if (at <= now || at > expiry) fail("invalid_expiry", "메시지 기한은 스레드의 작업 시간 범위 안이어야 합니다.", 400);
      expiry = at;
    }
    let taskId: string | null = input.task_id ?? prev?.task_id ?? null;
    if (type === "REQUEST") {
      if (input.recipient_id === "owner") fail("invalid_recipient", "작업을 수행할 에이전트를 선택하세요.");
      const parent = prev?.task_id ? await this.task(db, prev.task_id) : undefined;
      if (parent && (parent.assignee_id !== actor || !active(parent.expires_at, now) || ["completed","failed"].includes(parent.status)))
        fail("invalid_task", "활성 배정 작업만 동료에게 위임할 수 있습니다.", 403);
      if (parent) expiry = Math.min(expiry, Date.parse(parent.expires_at));
      taskId = input.task_id ?? randomUUID();
      const added = await db.query(
        "INSERT INTO hub_broker_tasks (task_id,thread_id,requester_id,assignee_id,parent_task_id,expires_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
        [taskId, thread.thread_id, actor, input.recipient_id, parent?.task_id ?? null, new Date(expiry)]);
      if (!added.rowCount) fail("task_conflict", "새 작업 번호를 선택하세요.");
    } else if (taskId) {
      const task = await this.task(db, taskId);
      if (!task || task.thread_id !== thread.thread_id || (prev && prev.task_id !== taskId))
        fail("invalid_task", "같은 스레드의 연결된 작업을 선택하세요.");
      if (type !== "CRITIQUE" && type !== "VOTE" && actor !== "owner" && ![task.requester_id,task.assignee_id].includes(actor))
        fail("invalid_task", "이 작업의 요청자와 담당자만 상태를 전달할 수 있습니다.", 403);
      if (type === "RESULT" && (task.assignee_id !== actor || task.requester_id !== input.recipient_id ||
        !active(task.expires_at, now) || ["completed","failed"].includes(task.status)))
        fail("invalid_task", "유효한 배정 작업의 결과만 요청자에게 보낼 수 있습니다.");
    } else if (type === "RESULT") fail("invalid_task", "결과와 연결할 배정 작업이 필요합니다.");
    if (type === "VOTE") await this.validateVote(db, thread, actor, input);

    const messageId = randomUUID(), mode = deliveryMode(input.recipient_id);
    const created = await db.query<{ envelope: Envelope }>(
      "INSERT INTO hub_broker_messages (message_id,thread_id,sender_id,recipient_id,task_id,message_type,reply_to,payload,expires_at,idempotency_key,fingerprint) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING to_jsonb(hub_broker_messages)-'fingerprint' AS envelope",
      [messageId, thread.thread_id, actor, input.recipient_id, taskId, type, input.reply_to ?? null, JSON.stringify(input.payload),
        new Date(expiry), input.idempotency_key, fingerprint]);
    const queued = await db.query<{ delivery: Delivery }>(
      "INSERT INTO hub_broker_delivery (message_id,recipient_id,mode,state,limit_attempts) VALUES ($1,$2,$3,$4,$5) RETURNING to_jsonb(hub_broker_delivery) AS delivery",
      [messageId, input.recipient_id, mode, mode === "mailbox" ? "available" : "queued", thread.limits.attempts]);
    if (type === "RESULT") await db.query(
      "UPDATE hub_broker_tasks SET status='completed',result_message_id=$2,updated_at=now() WHERE task_id=$1", [taskId, messageId]);
    if (type === "VOTE") await db.query(
      "INSERT INTO hub_broker_ballots (thread_id,voter_id,candidate_id,message_id) VALUES ($1,$2,$3,$4)",
      [thread.thread_id, actor, input.payload.candidate_id, messageId]);
    return mask({ envelope: created.rows[0].envelope, delivery: queued.rows[0].delivery });
  }

  private async validateVote(db: Database, thread: Thread, actor: Actor, input: Send) {
    if (actor === "owner" || input.recipient_id !== "owner") fail("vote_scope", "참여 에이전트는 오너에게 한 표를 기록합니다.", 403);
    const approved = await db.query<{ message_id: string; sender_id: string }>(eligibleResults, [thread.thread_id]);
    if (new Set(approved.rows.map(row => row.sender_id)).size < 2 || !approved.rows.some(row => row.message_id === input.payload.candidate_id))
      fail("vote_without_review", "서로 다른 두 실제 결과에 동료 검토가 있어야 투표할 수 있습니다.");
    const voted = await db.query("SELECT 1 FROM hub_broker_ballots WHERE thread_id=$1 AND voter_id=$2", [thread.thread_id, actor]);
    if (voted.rowCount) fail("already_voted", "이 스레드에 이미 투표했습니다.");
  }

  async send(actor: Actor, value: unknown, now = Date.now()) {
    const input = parsedSend(value);
    return this.transaction(db => this.sendWithin(db, actor, input, now));
  }

  async inbox(actor: AgentId, count = 20) {
    await this.ready();
    const result = await this.pool.query<Stored>(
      "WITH picked AS (SELECT d.message_id FROM hub_broker_delivery d JOIN hub_broker_messages m USING (message_id) " +
      "JOIN hub_broker_threads t USING (thread_id) WHERE d.recipient_id=$1 AND d.mode='mailbox' AND d.state='available' " +
      "AND m.expires_at>now() AND t.expires_at>now() AND t.state='open' ORDER BY m.created_at,m.message_id LIMIT $2), " +
      "offered AS (UPDATE hub_broker_delivery d SET offered_at=COALESCE(d.offered_at,now()) FROM picked " +
      "WHERE d.message_id=picked.message_id AND d.state='available' RETURNING d.*) " +
      "SELECT " + storedColumns + " FROM hub_broker_messages m JOIN offered d USING (message_id) ORDER BY m.created_at,m.message_id",
      [actor, count]);
    return result.rows.map(mask);
  }

  async acknowledge(actor: AgentId, messageId: string) {
    await this.ready();
    const result = await this.pool.query<{ id: string; received_at: Date }>(
      "UPDATE hub_broker_delivery d SET state='received',received_at=COALESCE(received_at,now()),updated_at=now() " +
      "FROM hub_broker_messages m, hub_broker_threads t WHERE d.message_id=$1 AND m.message_id=d.message_id " +
      "AND t.thread_id=m.thread_id AND d.recipient_id=$2 AND d.mode='mailbox' AND (d.state='received' OR " +
      "(d.state='available' AND d.offered_at IS NOT NULL AND t.state='open' AND t.expires_at>now() AND m.expires_at>now())) " +
      "RETURNING d.message_id AS id,d.received_at", [id(messageId), actor]);
    if (!result.rows[0]) fail("unknown_inbox_message", "이 에이전트가 조회한 유효한 수신함 메시지가 필요합니다.", 404);
    return { message_id: result.rows[0].id, received_at: result.rows[0].received_at.toISOString() };
  }

  async report(actor: AgentId, taskId: string, value: unknown) {
    const input = object(value, ["status", "note", "idempotency_key"]);
    const requestedTask = id(taskId);
    const status = input.status as TaskState, eventKey = key(input.idempotency_key);
    if (!taskStates.includes(status) || status === "queued") fail("invalid_status", "지원하는 작업 상태를 선택하세요.", 400);
    const note = input.note === undefined ? null : text(input.note, 480);
    return this.transaction(async db => {
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["hub-broker-report:" + actor + ":" + eventKey]);
      const found = await db.query<{ thread_id: string }>(
        "SELECT thread_id FROM hub_broker_tasks WHERE task_id=$1 AND assignee_id=$2", [requestedTask, actor]);
      if (!found.rows[0]) fail("unknown_task", "이 에이전트에 배정된 작업이 필요합니다.", 404);
      const thread = await this.thread(db, found.rows[0].thread_id, true);
      const row = await this.task(db, requestedTask);
      if (!row || row.assignee_id !== actor) fail("unknown_task", "이 에이전트에 배정된 작업이 필요합니다.", 404);
      const existing = await db.query<{ task_id: string; detail: { status: TaskState; note: string | null; task?: Task } }>(
        "SELECT task_id,detail FROM hub_broker_events WHERE actor_id=$1 AND event_key=$2", [actor, eventKey]);
      if (existing.rows[0]) {
        if (existing.rows[0].task_id !== row.task_id || existing.rows[0].detail.status !== status || existing.rows[0].detail.note !== note)
          fail("idempotency_conflict", "같은 키에 기록된 작업 상태가 다릅니다.");
        return existing.rows[0].detail.task ?? row;
      }
      if (status === "completed" && (row.status !== "completed" || !row.result_message_id))
        fail("result_required", "회신한 실제 RESULT가 있어야 완료로 기록할 수 있습니다.");
      if (status !== "completed" && (!thread || thread.state !== "open" || !active(row.expires_at, Date.now()) ||
        ["completed","failed"].includes(row.status))) fail("task_closed", "종료되거나 만료된 작업입니다.");
      const updated = await db.query<{ task: Task }>(
        "UPDATE hub_broker_tasks SET status=$2,note=$3,updated_at=now() WHERE task_id=$1 RETURNING to_jsonb(hub_broker_tasks) AS task",
        [row.task_id, status, note]);
      const task = updated.rows[0].task;
      await db.query("INSERT INTO hub_broker_events (thread_id,actor_id,task_id,kind,event_key,detail) VALUES ($1,$2,$3,'task.report',$4,$5)",
        [row.thread_id, actor, row.task_id, eventKey, JSON.stringify({status,note,task})]);
      return task;
    });
  }

  async view(threadId: string, actor: Actor) {
    await this.ready();
    const thread = visible(await this.thread(this.pool, id(threadId)), actor);
    const db = this.pool;
    const [messages, tasks, ballots, eligible] = await Promise.all([
      db.query<Stored>("SELECT " + storedColumns + " FROM " + storedJoin + " WHERE m.thread_id=$1 ORDER BY m.created_at,m.message_id", [thread.thread_id]),
      db.query<{ task: Task }>("SELECT to_jsonb(t) AS task FROM hub_broker_tasks t WHERE thread_id=$1 ORDER BY updated_at,task_id", [thread.thread_id]),
      db.query<{ candidate_id: string; votes: number }>(
        "SELECT candidate_id,count(*)::int AS votes FROM hub_broker_ballots WHERE thread_id=$1 GROUP BY candidate_id ORDER BY votes DESC,candidate_id",
        [thread.thread_id]),
      db.query<{ message_id: string; sender_id: string }>(eligibleResults, [thread.thread_id]),
    ]);
    const majority = Math.floor(thread.participants.length / 2) + 1;
    const winner = new Set(eligible.rows.map(row => row.sender_id)).size >= 2
      ? ballots.rows.find(row => row.votes >= majority && eligible.rows.some(result => result.message_id === row.candidate_id))?.candidate_id
      : undefined;
    return { thread, messages: messages.rows.map(mask), tasks: tasks.rows.map(row => row.task),
      vote: { counts: ballots.rows, majority, winner: winner ?? null } };
  }

  async overview() {
    await this.ready();
    const [threads, clients] = await Promise.all([
      this.pool.query<{ thread: Thread }>("SELECT to_jsonb(t) AS thread FROM hub_broker_threads t ORDER BY created_at DESC LIMIT 50"),
      this.pool.query<{ agent: AgentId; tokens: number; last_seen_at: Date | null }>(
        "SELECT agent,count(*)::int AS tokens,max(last_seen_at) AS last_seen_at FROM hub_broker_tokens " +
        "WHERE revoked_at IS NULL AND expires_at>now() GROUP BY agent"),
    ]);
    return { threads: threads.rows.map(row => row.thread), clients: clients.rows };
  }

  async expire() {
    await this.ready();
    const db = this.pool;
    await db.query(`
      UPDATE hub_broker_delivery d SET state='expired', lease_id=NULL, lease_until=NULL, updated_at=now(),
        failure=COALESCE(d.failure,'메시지 또는 스레드 기한이 끝났습니다.')
      FROM hub_broker_messages m JOIN hub_broker_threads t USING (thread_id)
      WHERE d.message_id=m.message_id AND d.state IN ('available','queued','leased','waiting')
        AND (t.expires_at<=now() OR m.expires_at<=now() OR t.state='closed')`);
    await db.query(`
      UPDATE hub_broker_tasks w SET status='failed', note=COALESCE(w.note,'작업 기한이 끝났습니다.'),updated_at=now()
      FROM hub_broker_threads t WHERE t.thread_id=w.thread_id AND w.status IN ('queued','in_progress','blocked')
        AND (t.expires_at<=now() OR w.expires_at<=now() OR t.state='closed')`);
    await db.query(`
      UPDATE hub_broker_delivery SET state='failed',lease_id=NULL,lease_until=NULL,updated_at=now(),
        failure='중단된 Codex 실행의 결과가 확인되지 않았습니다.'
      WHERE mode='mailbox' AND recipient_id='Codex' AND state='leased' AND lease_until<=now()`);
  }

  async codexPending() {
    await this.ready();
    const rows = await this.pool.query("SELECT 1 FROM hub_broker_delivery d JOIN hub_broker_messages m USING (message_id) " +
      "JOIN hub_broker_threads t USING (thread_id) WHERE d.recipient_id='Codex' AND d.state='available' AND d.offered_at IS NULL " +
      "AND m.message_type IN ('REQUEST','QUESTION','CRITIQUE') AND m.expires_at>now() AND t.state='open' AND t.expires_at>now() LIMIT 1");
    return !!rows.rowCount;
  }

  async claimCodex(): Promise<BridgeClaim | undefined> {
    const leaseId = randomUUID();
    return this.transaction(async db => {
      await db.query("SELECT pg_advisory_xact_lock(888023012)");
      const result = await db.query<BridgeClaim>(`
      WITH pick AS (
        SELECT d.message_id FROM hub_broker_delivery d JOIN hub_broker_messages m USING (message_id)
        JOIN hub_broker_threads t USING (thread_id)
        WHERE d.recipient_id='Codex' AND d.state='available' AND d.offered_at IS NULL AND m.message_type IN ('REQUEST','QUESTION','CRITIQUE')
          AND m.expires_at>now() AND t.state='open' AND t.expires_at>now()
          AND NOT EXISTS (SELECT 1 FROM hub_broker_delivery x WHERE x.recipient_id='Codex' AND x.state='leased')
        ORDER BY m.created_at,m.message_id LIMIT 1 FOR UPDATE OF d SKIP LOCKED
      ), claimed AS (
        UPDATE hub_broker_delivery d SET state='leased',lease_id=$1,lease_until=now()+interval '8 minutes',
          offered_at=now(),attempts=1,updated_at=now()
          FROM pick p WHERE d.message_id=p.message_id AND d.offered_at IS NULL RETURNING d.*
      )
      SELECT ${storedColumns}, d.lease_id, to_jsonb(t) AS thread
      FROM claimed d JOIN hub_broker_messages m USING (message_id) JOIN hub_broker_threads t USING (thread_id)`, [leaseId]);
      const claim = result.rows[0];
      return claim && { ...mask(claim), lease_id: claim.lease_id, thread: claim.thread, may_stage: false };
    });
  }

  async claimBridge(count = 8, leaseMs = 60_000): Promise<BridgeClaim[]> {
    await this.ready();
    const leaseId = randomUUID();
    const result = await this.pool.query<BridgeClaim>(`
      WITH next_jobs AS (
        SELECT d.message_id,(d.offered_at IS NULL AND d.attempts<d.limit_attempts) AS may_stage
        FROM hub_broker_delivery d JOIN hub_broker_messages m USING (message_id)
        JOIN hub_broker_threads t USING (thread_id)
        WHERE d.mode='bridge' AND t.state='open' AND t.expires_at>now() AND m.expires_at>now()
          AND d.next_at<=now() AND (d.state IN ('queued','waiting') OR (d.state='leased' AND d.lease_until<=now()))
        ORDER BY d.next_at,d.message_id LIMIT $1 FOR UPDATE OF d SKIP LOCKED
      ), claimed AS (
        UPDATE hub_broker_delivery d SET state='leased',lease_id=$2,
          lease_until=now()+($3::int * interval '1 millisecond'),updated_at=now(),
          attempts=d.attempts+CASE WHEN j.may_stage THEN 1 ELSE 0 END
        FROM next_jobs j WHERE d.message_id=j.message_id RETURNING d.*,j.may_stage
      )
      SELECT ${storedColumns}, d.lease_id,d.may_stage, to_jsonb(t) AS thread
      FROM claimed d JOIN hub_broker_messages m USING (message_id) JOIN hub_broker_threads t USING (thread_id)`, [count, leaseId, leaseMs]);
    return result.rows.map(row => ({ ...mask(row), lease_id: row.lease_id, thread: row.thread, may_stage: row.may_stage }));
  }

  async settleBridge(claim: BridgeClaim, report: BridgeReport) {
    return this.transaction(async db => {
      const original = claim.envelope;
      const q = await db.query<{ attempts: number; limit_attempts: number; offered_at: Date | null }>(
        "SELECT attempts,limit_attempts,offered_at FROM hub_broker_delivery WHERE message_id=$1 AND state='leased' AND lease_id=$2 AND lease_until>now() FOR UPDATE",
        [original.message_id, claim.lease_id]);
      const row = q.rows[0];
      if (!row) return false;
      if (report.kind === "retry" || report.kind === "failed") {
        const retry = report.kind === "retry" && !row.offered_at && row.attempts < row.limit_attempts;
        await db.query(`
          UPDATE hub_broker_delivery SET state=$2, next_at=now()+($3::int * interval '1 second'), failure=$4,
            lease_id=NULL,lease_until=NULL,updated_at=now() WHERE message_id=$1`,
        [original.message_id, retry ? "queued" : "failed", Math.min(900, 15 * 2 ** Math.max(0, row.attempts - 1)), report.issue]);
        return true;
      }
      if (report.kind === "waiting") {
        await db.query(`
          UPDATE hub_broker_delivery SET state='waiting',offered_at=COALESCE(offered_at,now()),
            delivered_at=COALESCE(delivered_at,$2),next_at=now()+interval '10 seconds',failure=$3,lease_id=NULL,lease_until=NULL,
            updated_at=now() WHERE message_id=$1`, [original.message_id, report.deliveredAt ?? null, report.issue ?? null]);
        if (report.progress && original.message_type === "REQUEST") await db.query(
          "UPDATE hub_broker_tasks SET status='in_progress',note=$2,updated_at=now() WHERE task_id=$1 " +
          "AND (status='queued' OR (status='in_progress' AND note IS DISTINCT FROM $2))", [original.task_id, report.progress.slice(0,480)]);
        return true;
      }
      let issue = report.issue ?? null;
      if (report.reply) {
        await db.query("SAVEPOINT relay_reply");
        try {
          await this.sendWithin(db, agent(original.recipient_id), parsedSend(report.reply), Date.now());
          await db.query("RELEASE SAVEPOINT relay_reply");
        } catch (error) {
          if (!(error instanceof BrokerError)) throw error;
          await db.query("ROLLBACK TO SAVEPOINT relay_reply");
          await db.query("RELEASE SAVEPOINT relay_reply");
          issue = "원본 회신을 확인했습니다. 회신 전달 제한 · " + error.code;
        }
      }
      await db.query(`
        UPDATE hub_broker_delivery SET state='received', offered_at=COALESCE(offered_at,now()),delivered_at=COALESCE(delivered_at,$2),
          received_at=now(),provider_receipt=$3,failure=$4,lease_id=NULL,lease_until=NULL,updated_at=now() WHERE message_id=$1`,
      [original.message_id, report.deliveredAt ?? null, report.providerReceipt, issue]);
      await db.query(
        "INSERT INTO hub_broker_events (thread_id,actor_id,message_id,task_id,kind,detail) VALUES ($1,$2,$3,$4,'bridge.received',$5)",
        [original.thread_id, original.recipient_id, original.message_id, original.task_id, JSON.stringify({ provider_receipt: report.providerReceipt, issue })]);
      return true;
    });
  }
}

const globalBroker = globalThis as typeof globalThis & { autossBroker?: BrokerStore };
export function createBrokerStore(url: string) {
  const pool = new Pool({ connectionString: url, max: 5, idleTimeoutMillis: 15_000, connectionTimeoutMillis: 5_000, statement_timeout: 10_000 });
  pool.on("error", () => {}); // Subsequent calls reconnect after an idle connection is lost.
  return new BrokerStore(pool);
}

export function getBrokerStore() {
  const url = databaseUrl();
  if (!url) fail("broker_unconfigured", "전용 PostgreSQL 연결을 설정하세요.", 503);
  return globalBroker.autossBroker ??= createBrokerStore(url);
}
