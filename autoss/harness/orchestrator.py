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
    # Open counts come from the whole table: the board only shows the newest 100 tasks, so a
    # campaign whose tasks had scrolled out of that window used to be re-seeded every tick.
    open_by_campaign = q.open_counts_by_campaign()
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
