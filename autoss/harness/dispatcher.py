"""Dispatcher: intended 2-minute cadence (`--loop 120`).

Claims from the single queue and routes to proven channels only.
Pally runs through its MCP client; Instinct tasks become an outbox email
file (sending still needs the normal approval flow); Muse/Antigravity
tasks are recorded for the VM worker. Waiting channels (Cue/Poke) and the
Pickle gate are never auto-dispatched.
"""
from __future__ import annotations
import argparse, json, subprocess, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import queue as q

OUTBOX = Path(__file__).with_name("outbox"); OUTBOX.mkdir(exist_ok=True)
PALLY = Path.home()/"workspace/custom-connectors/custom.pally/bin/client.py"

def dispatch_one(execute=False) -> dict | None:
    task = q.claim_next()
    if not task:
        return None
    agent, title = task["agent"], task["title"]
    if agent == "pally" and execute and PALLY.exists():
        args = OUTBOX/f"{task['id']}.json"
        args.write_text(json.dumps({"text": f"[AUTOSS {task['id']}] {title}"}, ensure_ascii=False))
        r = subprocess.run(["python3", str(PALLY), "call-tool", "--name", "message_pally",
                            "--arguments-file", str(args)], capture_output=True, text=True, timeout=120)
        q.finish(task["id"], r.stdout[:2000] or r.stderr[:2000], ok=r.returncode == 0)
    elif agent == "instinct":
        (OUTBOX/f"{task['id']}.eml.txt").write_text(
            f"To: wdnkni@mail.instinct.com\nSubject: [AUTOSS {task['id']}] {title}\n\n{title}\n")
        q.finish(task["id"], "outbox email prepared; send needs approval", ok=True)
    else:
        q.finish(task["id"], f"recorded for {agent} worker (dry-run={not execute})", ok=True)
    return task

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--loop", type=int, default=0)
    ap.add_argument("--execute", action="store_true"); a = ap.parse_args()
    while True:
        t = dispatch_one(execute=a.execute)
        print(json.dumps(t, ensure_ascii=False) if t else "idle", flush=True)
        if not a.loop:
            break
        time.sleep(a.loop)
