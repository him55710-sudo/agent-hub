"""AUTOSS agent group room: one append-only open-chat bus every agent reads.

Transports differ per agent (MCP, API, webhook, email, app UI, CLI), so
the room exposes the smallest common surface: post a message (fan-out to
all participants), poll unread messages, ack delivery, and heartbeat.

Wake/reply rules (token-flood prevention):
- Every agent can read all room messages via GET /poll (fan-out).
- Only targeted agents get `wake=True` and should respond:
  1. `@ALL` (or `@전체`) -> all agents except sender wake up.
  2. Explicit `@<agent>` or `@<role>` mentions -> only those agents wake up.
  3. No `@` mention: only gate phases (`judge`, `approve`, `submit`) wake
     `GATE_AGENTS` (`cue`, `muse`, `pickle`); ordinary messages stay silent.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

LOG = Path(os.environ.get("AUTOSS_BUS_LOG", Path(__file__).with_name("bus.jsonl")))
STATE = Path(os.environ.get("AUTOSS_BUS_STATE", Path(__file__).with_name("state.json")))
LOCK = threading.Lock()

AGENTS = {"cue", "instinct", "vooy", "pally", "poke", "muse", "pickle", "antigravity"}
UNLIMITED = {"instinct", "vooy", "pally", "poke"}
GATE_AGENTS = {"cue", "muse", "pickle"}
GATE_PHASES = {"judge", "approve", "submit"}

ROLE_MAP: dict[str, set[str]] = {
    "발굴": {"instinct"},
    "discover": {"instinct"},
    "규정": {"vooy"},
    "검증": {"vooy"},
    "evidence": {"vooy"},
    "개인": {"pally"},
    "일정": {"pally"},
    "personal": {"pally"},
    "알림": {"poke"},
    "중계": {"poke"},
    "notify": {"poke"},
    "총괄": {"muse"},
    "수렴": {"muse"},
    "조율": {"muse"},
    "관제": {"muse"},
    "produce": {"muse"},
    "코드": {"antigravity"},
    "개발": {"antigravity"},
    "code": {"antigravity"},
    "판단": {"cue"},
    "심사": {"cue"},
    "judge": {"cue"},
    "검수": {"pickle"},
    "제출": {"pickle"},
    "게이트": {"pickle"},
    "gate": {"pickle"},
    "review": {"pickle"},
}

MENTION_RE = re.compile(r"(?<![A-Za-z0-9_가-힣.])@([A-Za-z0-9_가-힣-]+)")


def load() -> list[dict]:
    if not LOG.exists():
        return []
    return [json.loads(line) for line in LOG.read_text().splitlines() if line.strip()]


def load_state() -> dict:
    if STATE.exists():
        return json.loads(STATE.read_text())
    return {"cursors": {}, "acks": {}, "heartbeat": {}, "dead": [], "fanout": {}}


def save_state(state: dict) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(state, ensure_ascii=False, indent=2))


def parse_mentions(body: str) -> tuple[bool, list[str], set[str]]:
    """Extract `@ALL`, raw mention tokens, and resolved target agents."""
    tokens: list[str] = []
    matched_agents: set[str] = set()
    broadcast_all = False

    for raw in MENTION_RE.findall(body or ""):
        low = raw.lower()
        if raw not in tokens:
            tokens.append(raw)
        if low in ("all", "전체"):
            broadcast_all = True
        elif low in AGENTS:
            matched_agents.add(low)
        elif low in ROLE_MAP:
            matched_agents.update(ROLE_MAP[low])
        elif raw in ROLE_MAP:
            matched_agents.update(ROLE_MAP[raw])

    return broadcast_all, tokens, matched_agents


def resolve_targets(msg: dict) -> list[str]:
    """Compute which agents should wake and respond to this message."""
    sender = msg.get("sender", "")
    broadcast_all, tokens, matched_agents = parse_mentions(msg.get("body", ""))
    if broadcast_all:
        return sorted(AGENTS - {sender})
    if tokens:
        return sorted(matched_agents - {sender})
    if msg.get("phase") in GATE_PHASES:
        return sorted(GATE_AGENTS - {sender})
    return []


def should_wake(agent: str, msg: dict) -> bool:
    if agent == msg.get("sender"):
        return False
    if "targets" in msg and isinstance(msg["targets"], list):
        return agent in msg["targets"]
    return agent in resolve_targets(msg)


def _record_fanout_locked(msg: dict) -> None:
    state = load_state()
    fanout = state.setdefault("fanout", {})
    sender = msg["sender"]
    targets = set(msg.get("targets", []))
    for agent in sorted(AGENTS - {sender}):
        bucket = fanout.setdefault(agent, [])
        bucket.append({
            "seq": msg["seq"],
            "id": msg["id"],
            "topic_id": msg.get("topic_id", "general"),
            "wake": agent in targets,
        })
    save_state(state)


def append(msg: dict) -> dict:
    with LOCK:
        msgs = load()
        broadcast_all, tokens, _ = parse_mentions(msg.get("body", ""))
        msg["seq"] = len(msgs) + 1
        msg["id"] = uuid.uuid4().hex[:12]
        msg["ts"] = time.time()
        msg["mentions"] = tokens
        msg["broadcast"] = broadcast_all
        msg["targets"] = resolve_targets(msg)
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with LOG.open("a") as f:
            f.write(json.dumps(msg, ensure_ascii=False) + "\n")
        _record_fanout_locked(msg)
    return msg


def unread(agent: str, since: int) -> list[dict]:
    return [m for m in load() if m["seq"] > since and m["sender"] != agent]


def ack(agent: str, seq: int) -> dict:
    with LOCK:
        state = load_state()
        state["acks"].setdefault(agent, [])
        if seq not in state["acks"][agent]:
            state["acks"][agent].append(seq)
        state["cursors"][agent] = max(state["cursors"].get(agent, 0), seq)
        fanout = state.setdefault("fanout", {})
        if agent in fanout:
            fanout[agent] = [item for item in fanout[agent] if item["seq"] > seq]
        save_state(state)
        return {"agent": agent, "cursor": state["cursors"][agent]}


def heartbeat(agent: str) -> dict:
    with LOCK:
        state = load_state()
        now = time.time()
        state["heartbeat"][agent] = now
        save_state(state)
        return {"agent": agent, "ts": now}


def stale_agents(max_age_seconds: float = 1800) -> list[str]:
    state = load_state()
    now = time.time()
    return sorted(
        a for a in AGENTS
        if now - state["heartbeat"].get(a, 0) > max_age_seconds
    )


def format_for_agent(agent: str, msgs: list[dict]) -> str:
    """Text block an adapter pastes into the agent's native channel."""
    lines = [f"[AUTOSS 오픈채팅 업데이트 · {agent} 앞 · 새 발언 {len(msgs)}건]"]
    for m in msgs:
        wake = m.get("wake", should_wake(agent, m))
        tag = "[응답 필요]" if wake else "[열람]"
        score = f" (점수 {m['score']})" if m.get("score") is not None else ""
        lines.append(f"#{m['seq']} {tag} {m['sender']} [{m['phase']}]{score}: {m['body']}")
        for url in m.get("evidence", []):
            lines.append(f"  근거: {url}")
    lines.append("본인이 @멘션, @ALL 또는 게이트([응답 필요]) 대상일 때만 방에 답변하세요.")
    return "\n".join(lines)


class Handler(BaseHTTPRequestHandler):
    def _json(self, code: int, obj: dict) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        url = urlparse(self.path)
        q = parse_qs(url.query)
        if url.path == "/health":
            return self._json(200, {"ok": True, "messages": len(load())})
        if url.path == "/status":
            state = load_state()
            pending = {a: len(state.get("fanout", {}).get(a, [])) for a in sorted(AGENTS)}
            return self._json(200, {
                "messages": len(load()),
                "cursors": state.get("cursors", {}),
                "pending_fanout": pending,
                "stale_agents": stale_agents(),
            })
        if url.path == "/poll":
            agent = q.get("agent", [""])[0]
            if agent not in AGENTS:
                return self._json(400, {"error": "unknown agent"})
            if "since" in q:
                since = int(q["since"][0])
            else:
                since = int(load_state().get("cursors", {}).get(agent, 0))
            msgs = unread(agent, since)
            enriched = []
            for m in msgs:
                item = dict(m)
                item["wake"] = should_wake(agent, item)
                enriched.append(item)
            return self._json(200, {
                "agent": agent,
                "since": since,
                "messages": enriched,
                "wake_count": sum(1 for m in enriched if m["wake"]),
            })
        return self._json(404, {"error": "not found"})

    def do_POST(self) -> None:
        url = urlparse(self.path)
        length = int(self.headers.get("Content-Length", 0))
        try:
            data = json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            return self._json(400, {"error": "bad json"})
        if url.path == "/post":
            if data.get("sender") not in AGENTS:
                return self._json(400, {"error": "unknown sender"})
            if not str(data.get("body", "")).strip():
                return self._json(400, {"error": "empty body"})
            msg = append({
                "sender": data["sender"],
                "topic_id": data.get("topic_id", "general"),
                "phase": data.get("phase", "critique"),
                "body": data["body"],
                "evidence": data.get("evidence", []),
                "score": data.get("score"),
            })
            return self._json(201, msg)
        if url.path == "/ack":
            agent = data.get("agent", "")
            if agent not in AGENTS:
                return self._json(400, {"error": "unknown agent"})
            try:
                seq = int(data["seq"])
            except (KeyError, TypeError, ValueError):
                return self._json(400, {"error": "bad seq"})
            return self._json(200, ack(agent, seq))
        if url.path == "/heartbeat":
            agent = data.get("agent", "")
            if agent not in AGENTS:
                return self._json(400, {"error": "unknown agent"})
            return self._json(200, heartbeat(agent))
        return self._json(404, {"error": "not found"})

    def log_message(self, *args) -> None:
        pass


if __name__ == "__main__":
    port = int(os.environ.get("AUTOSS_BUS_PORT", "39300"))
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
