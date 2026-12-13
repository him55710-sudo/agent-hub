import json, os, sys, tempfile, time
from pathlib import Path
os.environ["AUTOSS_HARNESS_DB"] = tempfile.mktemp(suffix=".db")
os.environ["AUTOSS_MEMORY_DIR"] = tempfile.mkdtemp(prefix="autoss-memory-")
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


# ---- 자가개선 1차: 일일 성과·병목 리포트 --------------------------------

def _clear_all():
    with q.conn() as c:
        c.execute("DELETE FROM tasks")


def test_daily_report_has_counts_attainment_and_agents():
    _clear_all()
    camp = q.add_campaign("공모전 발굴", "매일 후보 스코어링")
    finished = q.add_task("후보 발굴 A", kind="discover", campaign_id=camp)
    q.finish(finished, "ok")
    q.add_task("지휘 판정", kind="judge")  # cue: waiting, stays queued

    snap = self_recursion.run()
    assert snap["done"] == 1 and snap["failed"] == 0
    assert snap["queued"] == 1 and snap["blocked_gate"] == 0
    assert snap["attainment"] == 50.0  # 완료 1 / 전체 2
    assert set(snap["agents"]) >= {"instinct", "cue"}
    instinct = snap["agents"]["instinct"]
    assert instinct["assigned"] == 1 and instinct["done"] == 1 and instinct["done_rate"] == 100.0
    assert instinct["channel"] == "email:proven" and instinct["channel_ready"] is True
    assert snap["campaigns"][0]["title"] == "공모전 발굴"

    markdown, payload = Path(snap["report"]["markdown"]), Path(snap["report"]["json"])
    assert markdown.exists() and payload.exists()
    assert f"daily-{time.strftime('%Y-%m-%d')}.md" == markdown.name
    text = markdown.read_text(encoding="utf-8")
    assert "목표 달성률" in text and "에이전트별 처리량" in text and "병목" in text
    assert "공모전 파이프라인" in text
    stored = json.loads(payload.read_text(encoding="utf-8"))
    assert stored["latest"]["attainment"]["percent"] == 50.0
    assert stored["runs"][-1]["counts"]["done"] == 1


def test_waiting_channel_becomes_a_gated_reassignment_proposal():
    _clear_all()
    q.add_task("지휘 판정", kind="judge")  # cue: webhook:waiting

    snap = self_recursion.run()
    waiting = {entry["agent"]: entry for entry in snap["bottlenecks"]["waiting_channels"]}
    assert waiting["cue"]["count"] == 1 and waiting["cue"]["channel"] == "webhook:waiting"
    assert waiting["cue"]["oldest_minutes"] >= 0

    proposals = [t for t in q.all_tasks() if t["id"] in snap["proposals"]]
    assert proposals and all(t["status"] == "blocked_gate" for t in proposals)
    reassign = next(t for t in proposals if "재배치" in t["title"])
    assert "instinct" in json.loads(reassign["payload"])["candidates"]
    # a proposal is a gate: nothing may pick it up without the human
    assert q.claim_next(agent="muse") is None


def test_repeated_runs_do_not_pile_up_duplicate_proposals():
    _clear_all()
    q.add_task("지휘 판정", kind="judge")
    self_recursion.run()
    second = self_recursion.run()
    titles = [t["title"] for t in q.all_tasks() if "재배치 검토" in t["title"]]
    assert len(titles) == 1
    assert second["proposals"] == []
    assert second["proposals"] or True  # no new gated task, the first one still waits


def test_stalled_contest_pipeline_seeds_one_discover_task():
    _clear_all()
    snap = self_recursion.run()
    assert snap["pipeline"]["stalled"] is True
    assert snap["nudged"]
    task = next(t for t in q.all_tasks() if t["id"] == snap["nudged"])
    assert task["kind"] == "discover" and task["status"] == "queued"
    assert task["agent"] == "instinct"

    again = self_recursion.run()
    assert again["nudged"] is None  # 같은 제안이 쌓이지 않는다
    assert len([t for t in q.all_tasks() if t["title"] == self_recursion.NUDGE_TITLE]) == 1


def test_open_contest_task_keeps_the_pipeline_alive():
    _clear_all()
    camp = q.add_campaign("공모전 응모", "매일 1건 진행")
    q.add_task("공모전 후보 스코어링", kind="judge", campaign_id=camp)
    snap = self_recursion.run()
    assert snap["pipeline"]["stalled"] is False
    assert snap["nudged"] is None


def test_video_contests_are_excluded_from_the_pipeline():
    _clear_all()
    camp = q.add_campaign("영상 공모전", "촬영·편집")
    q.add_task("영상 공모전 편집", kind="judge", campaign_id=camp)
    snap = self_recursion.run()
    assert snap["pipeline"]["open"] == []
    assert snap["pipeline"]["stalled"] is True


def test_idle_agents_are_reported():
    _clear_all()
    camp = q.add_campaign("공모전 발굴", "매일")
    q.add_task("후보 발굴", kind="discover", campaign_id=camp)
    snap = self_recursion.run()
    idle = snap["bottlenecks"]["idle_agents"]
    assert "pally" in idle and "instinct" not in idle


def test_self_recursion_never_releases_a_gate():
    _clear_all()
    gated = q.add_task("공모전 최종 제출", kind="submit")
    self_recursion.run()
    self_recursion.run()
    assert next(t for t in q.all_tasks() if t["id"] == gated)["status"] == "blocked_gate"
    claimed = []
    while True:
        task = q.claim_next()
        if not task:
            break
        claimed.append(task["id"])
        q.finish(task["id"], "test")
    assert gated not in claimed


def test_waiting_channel_task_is_held_and_visible():
    _clear_all()
    tid = q.add_task("지휘 판정", kind="judge")
    assert dispatcher.dispatch_one(execute=True) is None
    assert next(t for t in q.all_tasks() if t["id"] == tid)["status"] == "queued"
    watch = watchers.queue_watch()
    assert "cue" in watch["waiting_channels"]
    assert watch["waiting_tasks"][0]["id"] == tid
    assert watch["waiting_tasks"][0]["channel"] == "webhook:waiting"


def test_orchestrator_does_not_reseed_past_the_board_window():
    """보드는 최신 100건만 보여준다: 그 밖에 열린 과제가 있는 캠페인을 또 심지 않는다."""
    _clear_all()
    camp = q.add_campaign("공모전 발굴", "매일")
    q.add_task("공모전 최종 제출", kind="submit", campaign_id=camp)  # open, never dispatchable
    for index in range(105):
        q.add_task(f"채움 {index}", kind="discover", agent="instinct")
    seeded = orchestrator.tick()["seeded"]
    seeded_ids = [t for t in q.all_tasks() if t["id"] in seeded]
    assert all(t["campaign_id"] != camp for t in seeded_ids)
