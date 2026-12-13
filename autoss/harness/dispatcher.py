"""Dispatcher: intended 2-minute cadence (`--loop 120`).

Claims from the single queue and routes to proven channels only.
Pally runs through its MCP client; Instinct tasks become an outbox email
file (sending still needs the normal approval flow); Muse/Antigravity
tasks are recorded for the VM worker. Pickle tasks go through
pickle_bridge.mjs (the openpickle protocol) when its login session
exists; without a session they stay queued. Waiting channels (Cue/Poke)
and gated tasks (`blocked_gate`) are never auto-dispatched.
"""
from __future__ import annotations
import argparse, json, os, shutil, subprocess, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import queue as q

OUTBOX = Path(__file__).with_name("outbox"); OUTBOX.mkdir(exist_ok=True)
PALLY = Path.home()/"workspace/custom-connectors/custom.pally/bin/client.py"
PICKLE_BRIDGE = Path(__file__).with_name("pickle_bridge.mjs")
NODE = os.environ.get("NODE_BIN", "node")


def pickle_available() -> tuple[bool, str]:
    """Whether the Pickle bridge can deliver: session file, bridge script, node binary."""
    session = q.pickle_session_path()
    if not session.exists():
        return False, f"pickle session missing ({session}) — run: node autoss/harness/pickle_bridge.mjs login --phone +82..."
    if not PICKLE_BRIDGE.exists():
        return False, f"pickle bridge missing ({PICKLE_BRIDGE})"
    if not shutil.which(NODE):
        return False, f"node not found on PATH ({NODE})"
    return True, ""


def pickle_send(text: str, timeout: int = 60, wait: float = 0) -> tuple[bool, str, int]:
    """Send one chat message through pickle_bridge.mjs. Returns (ok, result text, exit code)."""
    args = [NODE, str(PICKLE_BRIDGE), "send", "--json", "--text", text]
    if wait and wait > 0:
        args += ["--wait", "--timeout", str(int(wait))]
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return False, f"pickle_bridge send timed out after {timeout}s", -1
    output = (r.stdout or "").strip() or (r.stderr or "").strip()
    return r.returncode == 0, output[:2000], r.returncode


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
    elif agent == "pickle":
        ready, reason = pickle_available()
        text = f"[AUTOSS {task['id']}] {title}"
        if not execute:
            q.finish(task["id"], f"pickle dry-run: not sent (execute=False); channel {'ready' if ready else 'not ready: ' + reason}", ok=True)
        elif not ready:
            # Nothing went out: keep the task queued instead of claiming a delivery.
            q.defer(task["id"], f"pickle waiting: {reason}")
            task["status"] = "queued"
            task["result"] = reason
        else:
            wait = float(os.environ.get("AUTOSS_PICKLE_WAIT", "0") or 0)
            ok, output, code = pickle_send(text, wait=wait)
            if not ok and code == 3:
                # The bridge found no usable login session (or it just expired). The message did
                # not go out, so the task goes back to the queue instead of being marked failed.
                q.defer(task["id"], f"pickle waiting: {output}")
                task["status"] = "queued"
                task["result"] = output
            else:
                q.finish(task["id"], output, ok=ok)
                task["status"] = "done" if ok else "failed"
    else:
        if not q.channel_ready(agent):
            # Nothing can be delivered on a waiting channel: hold the task instead of recording a
            # completion that never happened (claim_next already filters these, this is the guard
            # for a channel that went away between claim and dispatch).
            q.defer(task["id"], f"{agent} channel not ready ({q.CHANNELS.get(agent, '?')})")
            task["status"] = "queued"
        else:
            q.finish(task["id"], f"queued for {agent} worker ({q.CHANNELS.get(agent)}); "
                                  f"this dispatcher did not send it", ok=True)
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
