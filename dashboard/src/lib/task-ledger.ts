import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { BusState } from "./agent-message-bus";

export const ledgerFile = "agent-work-ledger.sqlite";
export const hasTaskLedger = (dir: string) => existsSync(join(dir, ledgerFile));
function open(dir: string) {
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, ledgerFile));
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS runtime_state (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS task_events (seq INTEGER PRIMARY KEY, message_id TEXT NOT NULL, project_id TEXT NOT NULL,
      session_id TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, hash TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS task_events_project ON task_events(project_id,seq);
    CREATE TABLE IF NOT EXISTS runtime_migrations (id TEXT PRIMARY KEY, at TEXT NOT NULL, source_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS artifact_versions (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, session_id TEXT NOT NULL,
      task_id TEXT NOT NULL, source_message_id TEXT NOT NULL, agent TEXT NOT NULL, at TEXT NOT NULL, text TEXT NOT NULL,
      sha256 TEXT NOT NULL, status TEXT NOT NULL, UNIQUE(task_id,sha256));`);
  return db;
}
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
function archiveOutputs(db:DatabaseSync,state:BusState) {
  const insert=db.prepare("INSERT OR IGNORE INTO artifact_versions VALUES(?,?,?,?,?,?,?,?,?,?)");
  for(const task of state.messages)if(task.id===task.taskId&&!task.parentTaskId&&task.work==='done'&&task.answer&&!task.stopped){
    const source=state.messages.findLast(m=>m.taskId===task.id&&m.to===task.to&&m.receipt&&m.work==='done')||task;
    if(!source.receipt)continue;
    const digest=hash(task.answer),id=hash(task.id+':'+digest);
    insert.run(id,task.projectId,task.sessionId,task.id,source.id,task.to,source.receivedAt||task.at,task.answer,digest,'received');
  }
}
function validate(value: BusState) {
  if (value.version !== 1 || !Array.isArray(value.sessions) || !Array.isArray(value.messages)) throw Error("Invalid task ledger state");
  return value;
}
export function initializeTaskLedger(dir: string, source: BusState) {
  validate(source);
  const db = open(dir);
  try {
    db.exec("BEGIN IMMEDIATE");
    if (!db.prepare("SELECT id FROM runtime_state WHERE id=1").get()) {
      const body = JSON.stringify(source);
      db.prepare("INSERT INTO runtime_state VALUES(1,1,?)").run(body);
      db.prepare("INSERT INTO runtime_migrations VALUES('json-bus-v1',?,?)").run(new Date().toISOString(), hash(body));
      archiveOutputs(db,source);
    }
    db.exec("COMMIT");
  } catch (error) { if (db.isTransaction) db.exec("ROLLBACK"); throw error; }
  finally { db.close(); }
}
export function readTaskLedger(dir: string): BusState {
  const db = open(dir);
  try {
    const row = db.prepare("SELECT body FROM runtime_state WHERE id=1").get();
    if (!row) throw Error("작업 원장의 초기 상태가 없습니다. 기존 원문으로 복원을 확인하세요.");
    return validate(JSON.parse(row.body as string));
  } finally { db.close(); }
}
export function editTaskLedger<T>(dir: string, change: (state: BusState) => T): T {
  const db = open(dir);
  try {
    db.exec("BEGIN IMMEDIATE");
    const row = db.prepare("SELECT body FROM runtime_state WHERE id=1").get();
    if (!row) throw Error("Missing task ledger state");
    const state = validate(JSON.parse(row.body as string));
    const before = new Map(state.messages.map(m => [m.id, JSON.stringify(m)]));
    const result = change(state), body = JSON.stringify(state);
    if (body !== row.body) {
      db.prepare("UPDATE runtime_state SET version=version+1,body=? WHERE id=1").run(body);
      const add = db.prepare("INSERT INTO task_events(message_id,project_id,session_id,at,kind,body,hash) VALUES(?,?,?,?,?,?,?)");
      for (const message of state.messages) {
        const text = JSON.stringify(message);
        if (before.get(message.id) !== text) add.run(message.id, message.projectId, message.sessionId,
          new Date().toISOString(), before.has(message.id) ? "task.changed" : "task.created", text, hash(text));
      }
      for (const session of state.sessions) {
        const previous = (JSON.parse(row.body as string) as BusState).sessions.find(s => s.id === session.id);
        const text = JSON.stringify(session);
        if (text !== JSON.stringify(previous)) add.run(session.id, session.projectId, session.id,
          new Date().toISOString(), "session.changed", text, hash(text));
      }
      archiveOutputs(db,state);
    }
    db.exec("COMMIT");
    return result;
  } catch (error) { if (db.isTransaction) db.exec("ROLLBACK"); throw error; }
  finally { db.close(); }
}
export function taskLedgerEvents(dir: string, project: string) {
  const db = open(dir);
  try { return db.prepare("SELECT seq,message_id,at,kind,hash FROM task_events WHERE project_id=? ORDER BY seq DESC LIMIT 100").all(project); }
  finally { db.close(); }
}
export type TaskArtifact={id:string;project_id:string;session_id:string;task_id:string;source_message_id:string;agent:string;at:string;text:string;sha256:string;status:'received'};
export function taskArtifacts(dir:string,sessionId:string):TaskArtifact[] {
  if(!hasTaskLedger(dir))return [];
  const db=open(dir);
  try{return db.prepare("SELECT * FROM artifact_versions WHERE session_id=? ORDER BY at DESC LIMIT 50").all(sessionId) as TaskArtifact[];}
  finally{db.close();}
}
export function readTaskArtifact(dir:string,id:string):TaskArtifact|undefined {
  if(!/^[a-f0-9]{64}$/.test(id)||!hasTaskLedger(dir))return;
  const db=open(dir);try{return db.prepare("SELECT * FROM artifact_versions WHERE id=?").get(id) as TaskArtifact|undefined;}finally{db.close();}
}
