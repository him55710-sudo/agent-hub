"""Self-recursion: intended hourly cadence.

Reads queue outcomes, writes a daily performance/bottleneck report to `memory/`
(`daily-YYYY-MM-DD.md` + `daily-YYYY-MM-DD.json`), and proposes improvements.
Proposals that change rules, gates or assignments are created as gated tasks, so a
human decides before the harness rewrites itself.

What the report answers
  - 완료/실패/대기/진행/게이트 대기 건수와 목표 달성률(%)
  - 에이전트별 할당·처리량(완료율, 평균 처리 시간, 최장 미처리)
  - 병목: 발송 불가 채널에 쌓인 대기, 노는(유휴) 에이전트, 정체된 실행, 게이트 적체
  - 재배치 제안: 막힌 채널의 과제를 옮길 후보와 함께 게이트 과제로 올린다(사람 승인 필요)

Daily contest pipeline (사용자 지시 2026-12-14)
  에이전트는 매일 쉬지 않고 공모전·대회를 발굴·제작한다(영상 공모전은 제외).
  완성본은 Pickle에 `review` 과제로 넘기고, Pickle이 검수한 뒤 최종 제출은 `submit`
  게이트(사람 승인)를 거쳐 팀 제출 담당자(외부 제출 파트너)의 피클 경유로 마무리한다.
  이 모듈은 그 흐름이 멈췄는지만 보고, 멈췄으면 `discover` 과제를 다시 심는다.
  게이트는 어떤 경우에도 완화하지 않는다: 여기서 만드는 것은 내부 파이프라인 과제뿐이다.
"""
from __future__ import annotations
import json, os, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import queue as q

MEMORY = Path(os.environ.get("AUTOSS_MEMORY_DIR") or Path(__file__).parent/"memory")

# 공모전·대회로 보는 말 / 영상 공모전은 사용자 지시로 제외한다.
CONTEST_WORDS = ("공모전", "대회", "해커톤", "contest", "hackathon", "competition")
VIDEO_WORDS = ("영상", "video", "숏폼", "shorts")
PIPELINE_LOOKBACK = 24 * 3600          # 최근 24시간 안에 완료된 공모전 과제가 있으면 순환 중
STALE_RUNNING = 3600                   # 1시간 넘게 running 인 과제는 정체로 본다
NUDGE_TITLE = "오늘 공모전·대회 발굴·착수 (영상 공모전 제외)"
PROPOSAL_AGENT = "muse"                # 제안·검토는 수렴형 에이전트에 모은다


# ------------------------------------------------------------------ analysis

def attain(counts: dict) -> dict:
    """목표 달성률: 완료 / (완료+실패+대기+진행+게이트 대기)."""
    done = counts.get("done", 0)
    total = sum(counts.get(k, 0) for k in ("done", "failed", "queued", "running", "blocked_gate"))
    return {"done": done, "failed": counts.get("failed", 0), "queued": counts.get("queued", 0),
            "running": counts.get("running", 0), "blocked_gate": counts.get("blocked_gate", 0),
            "total": total, "percent": round(done / total * 100, 1) if total else 0.0}


def campaign_table(tasks: list, now: float) -> list:
    """캠페인별 열린 건수·완료·실패(전체 테이블 기준)."""
    rows = {}
    for camp in q.campaign_list():
        rows[camp["id"]] = {"id": camp["id"], "title": camp["title"], "status": camp["status"],
                            "open": 0, "done": 0, "failed": 0}
    for task in tasks:
        row = rows.get(task["campaign_id"])
        if row is None:
            continue
        if task["status"] in q.OPEN_STATUSES:
            row["open"] += 1
        elif task["status"] in ("done", "failed"):
            row[task["status"]] += 1
    for row in rows.values():
        closed = row["done"] + row["failed"]
        row["attain_percent"] = round(row["done"] / closed * 100, 1) if closed else None
    return sorted(rows.values(), key=lambda r: (r["status"] != "active", -(r["open"] + r["done"])))


def bottlenecks(tasks: list, now: float) -> dict:
    """발송 불가 대기·유휴 에이전트·정체 실행·게이트 적체."""
    waiting: dict = {}
    idle_work = 0
    for task in tasks:
        if task["status"] != "queued":
            continue
        idle_work += 1
        if q.channel_ready(task["agent"]):
            continue  # 디스패처가 집을 수 있는 대기: 병목이 아니다
        entry = waiting.setdefault(task["agent"], {
            "agent": task["agent"], "channel": q.CHANNELS.get(task["agent"], "?"),
            "count": 0, "oldest_minutes": 0.0, "task_ids": []})
        entry["count"] += 1
        entry["task_ids"].append(task["id"])
        entry["oldest_minutes"] = max(entry["oldest_minutes"],
                                      (now - (task["created"] or now)) / 60)
    for entry in waiting.values():
        entry["oldest_minutes"] = round(entry["oldest_minutes"], 1)

    busy = {task["agent"] for task in tasks if task["status"] in ("queued", "running")}
    idle = sorted(agent for agent in q.AGENTS
                  if q.channel_ready(agent) and agent not in busy)

    stale = [{"id": task["id"], "agent": task["agent"],
              "minutes": round((now - (task["updated"] or now)) / 60, 1)}
             for task in tasks
             if task["status"] == "running" and now - (task["updated"] or now) > STALE_RUNNING]

    gated = [task for task in tasks if task["status"] == "blocked_gate"]
    gate_backlog = {
        "count": len(gated),
        "oldest_minutes": round(max([(now - (t["created"] or now)) / 60 for t in gated] or [0]), 1),
        "kinds": sorted({t["kind"] for t in gated}),
    }
    return {
        "waiting_channels": sorted(waiting.values(), key=lambda e: -e["count"]),
        "idle_agents": idle,
        "queued_on_ready_channels": idle_work - sum(e["count"] for e in waiting.values()),
        "stale_running": stale,
        "gate_backlog": gate_backlog,
    }


def contest_pipeline(tasks: list, now: float) -> dict:
    """매일 이어져야 하는 공모전·대회 흐름이 살아 있는지."""
    titles = {camp["id"]: camp["title"] for camp in q.campaign_list()}
    open_ids, recent_done = [], []
    for task in tasks:
        text = f"{task.get('title') or ''} {titles.get(task.get('campaign_id')) or ''}".lower()
        if not any(word in text for word in CONTEST_WORDS):
            continue
        if any(word in text for word in VIDEO_WORDS):
            continue  # 영상 공모전은 제외 (사용자 지시)
        if task["status"] in q.OPEN_STATUSES:
            open_ids.append(task["id"])
        elif task["status"] == "done" and (task["updated"] or 0) >= now - PIPELINE_LOOKBACK:
            recent_done.append(task["id"])
    return {"open": open_ids, "done_last_24h": recent_done,
            "stalled": not open_ids and not recent_done,
            "rule": "발굴·제작(영상 공모전 제외) → Pickle review → submit 게이트(사람 승인) → 제출 담당자 피클"}


# ------------------------------------------------------------------ outputs

def _fmt_agent_table(agents: dict) -> list:
    lines = ["| 에이전트 | 채널 | 할당 | 완료 | 실패 | 대기 | 게이트 | 완료율 | 평균 처리 | 최장 미처리 |",
             "|---|---|---|---|---|---|---|---|---|---|"]
    for name in sorted(agents, key=lambda n: (-agents[n]["assigned"], n)):
        a = agents[name]
        lines.append("| {name} | {channel}{ready} | {assigned} | {done} | {failed} | {queued} | "
                     "{blocked_gate} | {rate} | {avg} | {oldest} |".format(
                         name=name, channel=a["channel"] or "-",
                         ready="" if a["channel_ready"] else " (대기)",
                         assigned=a["assigned"], done=a["done"], failed=a["failed"],
                         queued=a["queued"], blocked_gate=a["blocked_gate"],
                         rate="-" if a["done_rate"] is None else f"{a['done_rate']}%",
                         avg="-" if a["avg_handling_minutes"] is None else f"{a['avg_handling_minutes']}분",
                         oldest="-" if a["oldest_open_minutes"] is None else f"{a['oldest_open_minutes']}분"))
    return lines


def render_markdown(snap: dict) -> str:
    a = snap["attainment"]
    b = snap["bottlenecks"]
    p = snap["pipeline"]
    lines = [f"## {snap['stamp']} 자가개선 점검", "",
             f"- 전체 {a['total']}건: 완료 {a['done']} · 실패 {a['failed']} · 대기 {a['queued']} · "
             f"진행 {a['running']} · 게이트 대기 {a['blocked_gate']}",
             f"- 목표 달성률: **{a['percent']}%** (완료 {a['done']} / 종결·대기 {a['total']})", "",
             "### 에이전트별 처리량", ""] + _fmt_agent_table(snap["agents"]) + ["", "### 병목", ""]
    if b["waiting_channels"]:
        for entry in b["waiting_channels"]:
            lines.append(f"- 대기 채널 **{entry['agent']}**({entry['channel']}): {entry['count']}건, "
                         f"최장 {entry['oldest_minutes']}분")
    else:
        lines.append("- 대기 채널: 없음")
    lines.append(f"- 유휴 에이전트: {', '.join(b['idle_agents']) if b['idle_agents'] else '없음'}")
    lines.append("- 정체 실행: " + (", ".join(f"{s['id']}({s['agent']}, {s['minutes']}분)" for s in b["stale_running"])
                                 if b["stale_running"] else "없음"))
    g = b["gate_backlog"]
    lines.append(f"- 게이트 적체: {g['count']}건" + (f" (최장 {g['oldest_minutes']}분, {', '.join(g['kinds'])})"
                                                   if g["count"] else ""))
    lines += ["", "### 공모전 파이프라인", "",
              f"- 열린 과제 {len(p['open'])}건 · 최근 24시간 완료 {len(p['done_last_24h'])}건 → "
              + ("**멈춤, 발굴 과제 재투입**" if p["stalled"] else "순환 중"),
              f"- 흐름: {p['rule']}", "", "### 제안·조치", ""]
    if snap["proposals"]:
        for prop in snap["proposals"]:
            lines.append(f"- [게이트] {prop['title']} ({prop['task']}, 사람 승인 대기)")
    else:
        lines.append("- 새 제안 없음")
    if snap["nudged"]:
        lines.append(f"- [파이프라인] {NUDGE_TITLE} ({snap['nudged']})")
    return "\n".join(lines) + "\n"


def write_report(snap: dict, memory: Path | None = None) -> dict:
    memory = Path(memory or MEMORY)
    memory.mkdir(parents=True, exist_ok=True)
    day = snap["date"]
    md_path, json_path = memory/f"daily-{day}.md", memory/f"daily-{day}.json"
    if not md_path.exists():
        md_path.write_text(f"# AUTOSS 자가개선 일일 리포트 — {day}\n\n", encoding="utf-8")
    with md_path.open("a", encoding="utf-8") as handle:
        handle.write(render_markdown(snap))
        handle.write("\n")
    history = []
    if json_path.exists():
        try:
            history = json.loads(json_path.read_text(encoding="utf-8")).get("runs", [])
        except (json.JSONDecodeError, OSError):
            history = []
    history.append(snap)
    payload = {"date": day, "updated_at": snap["ts"], "latest": snap, "runs": history[-96:]}
    json_path.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"markdown": str(md_path), "json": str(json_path)}


def _propose(title: str, payload: dict, priority: float = 2.0):
    """규칙·배치를 바꾸는 제안은 언제나 게이트 과제로 만든다(사람 승인 없이는 집히지 않음)."""
    return q.add_task_once(title, kind="final_decision", agent=PROPOSAL_AGENT,
                           priority=priority, payload={"origin": "self_recursion", **payload})


# ------------------------------------------------------------------ entry

def run(now: float | None = None) -> dict:
    now = now or time.time()
    tasks = q.all_tasks()
    counts = q.counts_by_status()
    failed = [task for task in tasks if task["status"] == "failed"]
    done = [task for task in tasks if task["status"] == "done"]
    agents = q.agent_summary(now)
    pipe = contest_pipeline(tasks, now)
    bottleneck = bottlenecks(tasks, now)

    proposals, proposal_rows = [], []
    for entry in bottleneck["waiting_channels"]:
        candidates = sorted(agent for agent in q.AGENTS
                            if q.channel_ready(agent) and agent != entry["agent"])
        title = f"대기 채널 {entry['agent']} 과제 재배치 검토 ({entry['channel']})"
        tid = _propose(title, {"reason": "channel_not_deliverable", "waiting_agent": entry["agent"],
                               "channel": entry["channel"], "count": entry["count"],
                               "task_ids": entry["task_ids"], "candidates": candidates},
                       priority=3.0)
        if tid:
            proposals.append(tid)
        proposal_rows.append({"title": title, "task": tid or "이미 열림"})
    if failed:
        title = "실패 원인 분석 후 하네스 규칙 개선안 제안"
        tid = _propose(title, {"reason": "failures", "task_ids": [t["id"] for t in failed[:10]],
                               "samples": [t["result"][:160] for t in failed[:5]]})
        if tid:
            proposals.append(tid)
        proposal_rows.append({"title": title, "task": tid or "이미 열림"})
    if bottleneck["stale_running"]:
        title = "정체된 실행 과제 회수·재시도 여부 검토"
        tid = _propose(title, {"reason": "stale_running",
                               "task_ids": [s["id"] for s in bottleneck["stale_running"]]})
        if tid:
            proposals.append(tid)
        proposal_rows.append({"title": title, "task": tid or "이미 열림"})

    nudged = None
    if pipe["stalled"]:
        # 내부 파이프라인 과제(발굴)일 뿐, 대외 제출·결제·공개는 여전히 게이트다.
        nudged = q.add_task_once(NUDGE_TITLE, kind="discover", agent="instinct", priority=3.0,
                                 payload={"origin": "self_recursion",
                                          "reason": "최근 24시간 공모전·대회 과제가 열려 있지도, 완료되지도 않음"})

    snap = {
        "ts": now,
        "date": time.strftime("%Y-%m-%d", time.localtime(now)),
        "stamp": time.strftime("%Y-%m-%d %H:%M", time.localtime(now)),
        "counts": counts,
        "attainment": attain(counts),
        "agents": agents,
        "campaigns": campaign_table(tasks, now),
        "bottlenecks": bottleneck,
        "pipeline": pipe,
        "proposals": proposal_rows,
        "nudged": nudged,
    }
    paths = write_report(snap)

    # 자가개선 입력: 매 주기 lessons 파일도 계속 남긴다(이전 형식 유지).
    message = [f"- 실패 {t['id']} ({t['agent']}): {t['result'][:160]}" for t in failed]
    if not message:
        message.append("- 이번 주기 실패 없음. 검증된 채널만 디스패치하는 규칙 유지.")
    stamp = time.strftime("%Y-%m-%d-%H%M", time.localtime(now))
    Path(paths["markdown"]).parent.joinpath(f"lessons-{stamp}.md").write_text(
        f"# Self-recursion {stamp}\n완료 {len(done)} · 실패 {len(failed)} · "
        f"달성률 {snap['attainment']['percent']}%\n" + "\n".join(message) + "\n", encoding="utf-8")

    return {"done": len(done), "failed": len(failed),
            "queued": counts.get("queued", 0), "running": counts.get("running", 0),
            "blocked_gate": counts.get("blocked_gate", 0),
            "attainment": snap["attainment"]["percent"],
            "agents": agents, "campaigns": snap["campaigns"],
            "bottlenecks": bottleneck, "pipeline": pipe,
            "proposals": proposals, "nudged": nudged, "report": paths}


if __name__ == "__main__":
    print(json.dumps(run(), ensure_ascii=False, indent=1))
