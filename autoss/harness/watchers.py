"""Watchers: dumb scripts, no LLM. Report facts; orchestrator decides.

`queue_watch` reports the queue as it is, without guessing:
  - `waiting_channels`: agents whose channel cannot deliver, with the queued tasks behind them
    (`waiting_tasks` keeps the ids and age so a stuck channel is visible, not just the name);
  - `overdue`: past-deadline tasks that a worker could still act on; gated tasks have their own
    deadline clock because a human, not a worker, is what they wait for (`overdue_gated`).
"""
from __future__ import annotations
import json, os, subprocess, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import queue as q

def pc_bus_health() -> dict:
    proxy = os.environ.get("HTTPS_PROXY", "")
    if not proxy:
        return {"pc_bus": "unknown", "reason": "no proxy env"}
    tunnel = proxy.rsplit(":", 1)[0] + ":3130"
    r = subprocess.run(["curl", "--proxy", tunnel, "--max-time", "10", "-sS",
                        "http://100.99.112.27:39300/health"],
                       capture_output=True, text=True, timeout=30)
    return {"pc_bus": "ok" if r.returncode == 0 else "down", "detail": r.stdout[:200]}

def queue_watch(now=None) -> dict:
    now = now or time.time(); b = q.board()
    stale = [t["id"] for t in b["tasks"] if t["status"] == "running" and now - t["updated"] > 3600]
    overdue = [t["id"] for t in b["tasks"] if t["deadline"] and t["deadline"] < now
               and t["status"] not in ("done", "blocked_gate")]
    overdue_gated = [t["id"] for t in b["tasks"] if t["deadline"] and t["deadline"] < now
                     and t["status"] == "blocked_gate"]
    gated = [t["id"] for t in b["tasks"] if t["status"] == "blocked_gate"]
    held = [t for t in b["tasks"] if t["status"] == "queued" and not q.channel_ready(t["agent"])]
    waiting = sorted({t["agent"] for t in held})
    waiting_tasks = sorted(
        ({"id": t["id"], "agent": t["agent"], "channel": q.CHANNELS.get(t["agent"], "?"),
          "minutes": round((now - (t["created"] or now)) / 60, 1)} for t in held),
        key=lambda e: -e["minutes"])
    return {"counts": b["counts"], "stale_running": stale, "overdue": overdue,
            "overdue_gated": overdue_gated, "awaiting_human_gate": gated,
            "waiting_channels": waiting, "waiting_tasks": waiting_tasks}

if __name__ == "__main__":
    print(json.dumps({"ts": time.time(), **pc_bus_health(), **queue_watch()},
                     ensure_ascii=False, indent=1))
