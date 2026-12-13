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
# `pickle` runs through pickle_bridge.mjs (openpickle protocol). It counts as proven only while a
# login session file exists (see channel_ready), so a task is never "delivered" to a channel that
# would only be waiting for a human sign-in.
CHANNELS = {"pally":"mcp:proven","instinct":"email:proven","muse":"vm:proven",
            "antigravity":"cli:proven","vooy":"async:queued","cue":"webhook:waiting",
            "poke":"email:waiting","pickle":"bridge:proven"}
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

def pickle_session_path() -> Path:
    """Where pickle_bridge.mjs keeps its login session (overridable for tests/other machines)."""
    explicit = os.environ.get("PICKLE_SESSION_FILE")
    if explicit:
        return Path(explicit)
    directory = os.environ.get("PICKLE_STATE_DIR")
    if directory:
        return Path(directory)/"pickle_session.json"
    return Path(__file__).resolve().parents[2]/".autoss_state"/"pickle_session.json"

def channel_ready(agent) -> bool:
    """Can this agent's channel actually deliver right now?"""
    channel = CHANNELS.get(agent, "")
    if channel.endswith(":proven"):
        if agent == "pickle":
            # The bridge is only as ready as its login session; without one nothing can be sent
            # and the task must stay queued instead of being marked done.
            return pickle_session_path().exists()
        return True
    return False

def claim_next(agent=None):
    """Dispatcher claim: highest priority queued task for a proven channel."""
    with conn() as c:
        rows = c.execute("SELECT * FROM tasks WHERE status='queued' "
                         "ORDER BY priority DESC, created ASC").fetchall()
        for r in rows:
            if agent and r["agent"] != agent:
                continue
            if not channel_ready(r["agent"]):
                continue  # waiting/async/manual channels hold, never fake-dispatch
            c.execute("UPDATE tasks SET status='running',attempts=attempts+1,updated=? WHERE id=?",
                      (time.time(), r["id"]))
            log(c, "dispatcher", "claimed", r["id"])
            return dict(r)
    return None


def defer(task_id, reason):
    """Put a claimed task back in the queue with an honest reason (nothing was delivered)."""
    with conn() as c:
        c.execute("UPDATE tasks SET status='queued',result=?,updated=?,attempts=MAX(attempts-1,0) WHERE id=?",
                  (reason, time.time(), task_id))
        log(c, "dispatcher", "deferred", f"{task_id}:{reason[:200]}")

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
