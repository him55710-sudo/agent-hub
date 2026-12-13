"""Orchestrator tick: intended 30-minute cadence.

Reviews campaigns + watcher facts, seeds next tasks, writes a status
snapshot for the dashboard. It never approves its own gated tasks.
"""
from __future__ import annotations
import json, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import queue as q, watchers

SNAPSHOT = Path(__file__).with_name("snapshot.json")

def tick() -> dict:
    b = q.board(); w = watchers.queue_watch()
    open_by_campaign = {}
    for t in b["tasks"]:
        if t["status"] in ("queued", "running", "blocked_gate"):
            open_by_campaign[t["campaign_id"]] = open_by_campaign.get(t["campaign_id"], 0) + 1
    seeded = []
    for camp in b["campaigns"]:
        if camp["status"] == "active" and open_by_campaign.get(camp["id"], 0) == 0:
            seeded.append(q.add_task(f"[{camp['title']}] 다음 단계 발굴·스코어링",
                                     kind="discover", campaign_id=camp["id"],
                                     priority=camp["priority"]))
    snap = {"ts": time.time(), "watchers": w, "seeded": seeded,
            "campaigns": len(b["campaigns"]), "counts": b["counts"],
            "channels": q.CHANNELS}
    SNAPSHOT.write_text(json.dumps(snap, ensure_ascii=False, indent=1))
    return snap

if __name__ == "__main__":
    print(json.dumps(tick(), ensure_ascii=False, indent=1))
