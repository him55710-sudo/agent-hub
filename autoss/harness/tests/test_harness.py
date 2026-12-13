import os, sys, tempfile
os.environ["AUTOSS_HARNESS_DB"] = tempfile.mktemp(suffix=".db")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import queue as q, dispatcher, orchestrator, self_recursion, watchers

def test_gate_never_dispatched():
    tid = q.add_task("최종 제출", kind="submit")
    assert q.claim_next() is None
    assert q.approve_gate(tid)
    claimed = q.claim_next()
    assert claimed and claimed["id"] == tid
    q.finish(tid, "human approved, done")

def test_waiting_channel_holds():
    q.add_task("지휘 판정", kind="judge")  # cue: waiting
    assert q.claim_next() is None

def test_proven_dispatch_and_tick():
    camp = q.add_campaign("공모전 발굴", "매일 후보 스코어링")
    q.add_task("후보 발굴", kind="discover", campaign_id=camp)
    t = dispatcher.dispatch_one()
    assert t and t["agent"] == "instinct"
    snap = orchestrator.tick()
    assert snap["campaigns"] >= 1
    assert watchers.queue_watch()["counts"]
    assert self_recursion.run()["failed"] == 0
