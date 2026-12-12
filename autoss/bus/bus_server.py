"""AUTOSS agent group room: one append-only bus every agent reads.

Transports differ per agent (MCP, API, webhook, email, app UI, CLI), so
the room exposes the smallest common surface: post a message, poll unread
messages, ack delivery. Adapters on the home PC bridge each agent's native
channel into these three calls. Notion mirrors the log for humans; it is
not the wire.
"""
from __future__ import annotations

import json
import os
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

LOG = Path(os.environ.get("AUTOSS_BUS_LOG", Path(__file__).with_name("bus.jsonl")))
LOCK = threading.Lock()
AGENTS = {"cue", "instinct", "vooy", "pally", "poke", "muse", "pickle", "antigravity"}
UNLIMITED = {"instinct", "vooy", "pally", "poke"}


def load() -> list[dict]:
    if not LOG.exists():
        return []
    return [json.loads(line) for line in LOG.read_text().splitlines() if line.strip()]


def append(msg: dict) -> dict:
    with LOCK:
        msgs = load()
        msg["seq"] = len(msgs) + 1
        msg["id"] = uuid.uuid4().hex[:12]
        msg["ts"] = time.time()
        with LOG.open("a") as f:
            f.write(json.dumps(msg, ensure_ascii=False) + "\n")
    return msg


def unread(agent: str, since: int) -> list[dict]:
    return [m for m in load() if m["seq"] > since and m["sender"] != agent]


def should_wake(agent: str, msg: dict) -> bool:
    if agent in UNLIMITED:
        return True
    if f"@{agent}" in msg.get("body", ""):
        return True
    return msg.get("phase") in ("judge", "approve", "submit")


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
        if url.path == "/poll":
            agent = q.get("agent", [""])[0]
            since = int(q.get("since", ["0"])[0])
            if agent not in AGENTS:
                return self._json(400, {"error": "unknown agent"})
            msgs = unread(agent, since)
            for m in msgs:
                m["wake"] = should_wake(agent, m)
            return self._json(200, {"messages": msgs})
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
        return self._json(404, {"error": "not found"})

    def log_message(self, *args) -> None:
        pass


if __name__ == "__main__":
    port = int(os.environ.get("AUTOSS_BUS_PORT", "39300"))
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()


def format_for_agent(agent: str, msgs: list[dict]) -> str:
    """Text block an adapter pastes into the agent's native channel."""
    lines = [f"[AUTOSS 방 업데이트 · {agent} 앞 · 새 발언 {len(msgs)}건]"]
    for m in msgs:
        score = f" (점수 {m['score']})" if m.get("score") is not None else ""
        lines.append(f"#{m['seq']} {m['sender']} [{m['phase']}]{score}: {m['body']}")
        for url in m.get("evidence", []):
            lines.append(f"  근거: {url}")
    lines.append("답변은 방에 발언으로 남겨줘. 주제와 단계는 그대로 유지해줘.")
    return "\n".join(lines)


# --- Hardening: server-side cursors, acks, heartbeat, dead letter ---
STATE = Path(os.environ.get("AUTOSS_BUS_STATE", Path(__file__).with_name("state.json")))


def load_state() -> dict:
    if STATE.exists():
        return json.loads(STATE.read_text())
    return {"cursors": {}, "acks": {}, "heartbeat": {}, "dead": []}


def save_state(state: dict) -> None:
    STATE.write_text(json.dumps(state, ensure_ascii=False, indent=2))


def ack(agent: str, seq: int) -> None:
    with LOCK:
        state = load_state()
        state["acks"].setdefault(agent, [])
        if seq not in state["acks"][agent]:
            state["acks"][agent].append(seq)
        state["cursors"][agent] = max(state["cursors"].get(agent, 0), seq)
        save_state(state)


def heartbeat(agent: str) -> None:
    with LOCK:
        state = load_state()
        state["heartbeat"][agent] = time.time()
        save_state(state)


def stale_agents(max_age_seconds: float = 1800) -> list[str]:
    state = load_state()
    now = time.time()
    return [a for a in AGENTS
            if now - state["heartbeat"].get(a, 0) > max_age_seconds]
