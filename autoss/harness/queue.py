"""AUTOSS single task queue + campaigns (Threads harness mapping).

One queue for every worker. Campaigns are long-running goals owned by the
human; tasks are units of work dispatched to agents. Important decisions
stay behind a human gate: gated tasks are never dispatched automatically.
"""
from __future__ import annotations
import json, os, sqlite3, time, uuid
from pathlib import Path

DB = Path(os.environ.get("AUTOSS_HARNESS_DB", Path(__file__).with_name("harness.db")))
AGENTS = {"cue","instinct","pally","poke","muse","pickle","vooy","antigravity"}
# Verified channels only; others hold instead of pretending to dispatch.
CHANNELS = {"pally":"mcp:proven","instinct":"email:proven","muse":"vm:proven",
            "antigravity":"cli:proven","vooy":"async:queued","cue":"webhook:waiting",
            "poke":"email:waiting","pickle":"gate:manual"}
CAPABILITY = {"discover":"instinct","evidence":"vooy","personal_ops":"pally",
              "notify":"poke","produce":"muse","code":"antigravity",
              "judge":"cue","gate":"pickle","review":"muse"}
GATED_KINDS = {"submit","payment","public_post","personal_data","final_decision"}

def conn() -> sqlite3.Connection:
    c = sqlite3.connect(DB); c.row_factory = sqlite3.Row
    c.executescript("""
    CREATE TABLE IF NOT EXISTS campaigns(
      id TEXT PRIMARY KEY, title TEXT, goal TEXT, status TEXT DEFAULT 'active',
      priority REAL DEFAULT 1, created REAL, updated REAL);
    CREATE TABLE IF NOT EXISTS tasks(
      id TEXT PRIMARY KEY, campaign_id TEXT, title TEXT, kind TEXT, agent TEXT,
      status TEXT DEFAULT 'queued', priority REAL DEFAULT 1, payload TEXT DEFAULT '{}',
      result TEXT DEFAULT '', attempts INTEGER DEFAULT 0, created REAL, updated REAL,
      deadline REAL);
    CREATE TABLE IF NOT EXISTS events(
      id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, actor TEXT, event TEXT, detail TEXT);
    """)
    return c

def log(c, actor, event, detail=""):
    c.execute("INSERT INTO events(ts,actor,event,detail) VALUES(?,?,?,?)",
              (time.time(), actor, event, detail))

def add_campaign(title, goal, priority=1.0) -> str:
    cid = "camp-" + uuid.uuid4().hex[:8]; now = time.time()
    with conn() as c:
        c.execute("INSERT INTO campaigns VALUES(?,?,?,?,?,?,?)",
                  (cid, title, goal, "active", priority, now, now))
        log(c, "human", "campaign_created", cid)
    return cid

def add_task(title, kind="produce", campaign_id=None, agent=None, priority=1.0,
             payload=None, deadline=None) -> str:
    agent = agent or CAPABILITY.get(kind, "muse")
    assert agent in AGENTS, agent
    status = "blocked_gate" if kind in GATED_KINDS else "queued"
    tid = "task-" + uuid.uuid4().hex[:8]; now = time.time()
    with conn() as c:
        c.execute("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                  (tid, campaign_id, title, kind, agent, status, priority,
                   json.dumps(payload or {}, ensure_ascii=False), "", 0, now, now, deadline))
        log(c, "orchestrator", "task_created", f"{tid}:{agent}:{status}")
    return tid

def claim_next(agent=None):
    """Dispatcher claim: highest priority queued task for a proven channel."""
    with conn() as c:
        rows = c.execute("SELECT * FROM tasks WHERE status='queued' "
                         "ORDER BY priority DESC, created ASC").fetchall()
        for r in rows:
            if agent and r["agent"] != agent:
                continue
            if not CHANNELS[r["agent"]].endswith(":proven"):
                continue  # waiting/async/manual channels hold, never fake-dispatch
            c.execute("UPDATE tasks SET status='running',attempts=attempts+1,updated=? WHERE id=?",
                      (time.time(), r["id"]))
            log(c, "dispatcher", "claimed", r["id"])
            return dict(r)
    return None

def finish(task_id, result, ok=True):
    with conn() as c:
        c.execute("UPDATE tasks SET status=?,result=?,updated=? WHERE id=?",
                  ("done" if ok else "failed", result, time.time(), task_id))
        log(c, "worker", "done" if ok else "failed", task_id)

def approve_gate(task_id):
    """Human-only: release a gated task into the queue."""
    with conn() as c:
        cur = c.execute("UPDATE tasks SET status='queued',updated=? WHERE id=? AND status='blocked_gate'",
                        (time.time(), task_id))
        log(c, "human", "gate_approved", task_id)
        return cur.rowcount == 1

def board() -> dict:
    with conn() as c:
        camps = [dict(r) for r in c.execute("SELECT * FROM campaigns ORDER BY priority DESC")]
        tasks = [dict(r) for r in c.execute("SELECT * FROM tasks ORDER BY created DESC LIMIT 100")]
        counts = {r[0]: r[1] for r in c.execute("SELECT status,COUNT(*) FROM tasks GROUP BY status")}
    return {"campaigns": camps, "tasks": tasks, "counts": counts, "channels": CHANNELS}

if __name__ == "__main__":
    print(json.dumps(board(), ensure_ascii=False, indent=1))
