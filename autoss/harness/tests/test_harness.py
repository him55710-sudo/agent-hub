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


# ---- Pickle bridge (openpickle protocol) --------------------------------

def _clear_tasks():
    with q.conn() as c:
        c.execute("DELETE FROM tasks")


def _with_session(tmpdir):
    """Point the harness at a throwaway Pickle session file."""
    path = os.path.join(tmpdir, "pickle_session.json")
    with open(path, "w") as handle:
        handle.write('{"login_session_token": "ls_test_only"}\n')
    os.environ["PICKLE_SESSION_FILE"] = path
    return path


def _drop_session_env():
    os.environ.pop("PICKLE_SESSION_FILE", None)


def test_pickle_task_holds_while_no_session():
    """Without a login session nothing can be delivered, so the task must stay queued."""
    _clear_tasks()
    tmpdir = tempfile.mkdtemp()
    os.environ["PICKLE_SESSION_FILE"] = os.path.join(tmpdir, "pickle_session.json")
    try:
        tid = q.add_task("Pickle 검수 요청 전달", kind="review", agent="pickle")
        assert not q.channel_ready("pickle")
        assert q.claim_next() is None
        assert dispatcher.dispatch_one(execute=True) is None
        task = next(t for t in q.board()["tasks"] if t["id"] == tid)
        assert task["status"] == "queued"
        assert "pickle" in watchers.queue_watch()["waiting_channels"]
    finally:
        _drop_session_env()


def test_pickle_dry_run_is_recorded_not_sent():
    _clear_tasks()
    _with_session(tempfile.mkdtemp())
    try:
        tid = q.add_task("Pickle에 상태 요약 전달", kind="review", agent="pickle")
        task = dispatcher.dispatch_one(execute=False)
        assert task and task["id"] == tid
        finished = next(t for t in q.board()["tasks"] if t["id"] == tid)
        assert finished["status"] == "done"
        assert "dry-run" in finished["result"]
    finally:
        _drop_session_env()


def test_pickle_execute_sends_through_the_bridge():
    _clear_tasks()
    _with_session(tempfile.mkdtemp())
    sent = []
    original_available, original_send = dispatcher.pickle_available, dispatcher.pickle_send
    dispatcher.pickle_available = lambda: (True, "")
    dispatcher.pickle_send = lambda text, timeout=60, wait=0: sent.append(text) or (True, '{"ok": true, "sent": true}', 0)
    try:
        tid = q.add_task("오늘 공모전 마감 알림", kind="review", agent="pickle")
        task = dispatcher.dispatch_one(execute=True)
        assert task and task["id"] == tid
        assert sent == [f"[AUTOSS {tid}] 오늘 공모전 마감 알림"]
        finished = next(t for t in q.board()["tasks"] if t["id"] == tid)
        assert finished["status"] == "done"
        assert '"sent": true' in finished["result"]
    finally:
        dispatcher.pickle_available, dispatcher.pickle_send = original_available, original_send
        _drop_session_env()


def test_pickle_unready_channel_requeues_honestly():
    _clear_tasks()
    _with_session(tempfile.mkdtemp())
    original_available = dispatcher.pickle_available
    dispatcher.pickle_available = lambda: (False, "node not found on PATH (node)")
    try:
        tid = q.add_task("Pickle 전달", kind="review", agent="pickle")
        task = dispatcher.dispatch_one(execute=True)
        assert task and task["status"] == "queued"
        finished = next(t for t in q.board()["tasks"] if t["id"] == tid)
        assert finished["status"] == "queued"
        assert "node not found" in finished["result"]
    finally:
        dispatcher.pickle_available = original_available
        _drop_session_env()


def test_gated_pickle_task_never_claimed_with_a_session():
    _clear_tasks()
    _with_session(tempfile.mkdtemp())
    try:
        tid = q.add_task("공모전 최종 제출", kind="submit", agent="pickle")  # gated, assigned to Pickle
        assert q.channel_ready("pickle")
        assert q.claim_next() is None
        task = next(t for t in q.board()["tasks"] if t["id"] == tid)
        assert task["status"] == "blocked_gate"
        assert task["agent"] == "pickle"
    finally:
        _drop_session_env()


def test_pickle_dead_session_requeues_instead_of_failing():
    """A bridge that exits 3 (no usable session) did not send anything: the task waits."""
    _clear_tasks()
    _with_session(tempfile.mkdtemp())
    original_available, original_send = dispatcher.pickle_available, dispatcher.pickle_send
    dispatcher.pickle_available = lambda: (True, "")
    dispatcher.pickle_send = lambda text, timeout=60, wait=0: (
        False, '{"ok": false, "reason": "session_dead"}', 3)
    try:
        tid = q.add_task("Pickle 전달", kind="review", agent="pickle")
        task = dispatcher.dispatch_one(execute=True)
        assert task and task["status"] == "queued"
        finished = next(t for t in q.board()["tasks"] if t["id"] == tid)
        assert finished["status"] == "queued"
        assert "session_dead" in finished["result"]
    finally:
        dispatcher.pickle_available, dispatcher.pickle_send = original_available, original_send
        _drop_session_env()
