"""Unit and HTTP tests for AUTOSS open-chat bus_server."""
from __future__ import annotations

import json
import sys
import threading
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bus_server as bus


@pytest.fixture(autouse=True)
def isolated_bus(tmp_path, monkeypatch):
    monkeypatch.setattr(bus, "LOG", tmp_path / "bus.jsonl")
    monkeypatch.setattr(bus, "STATE", tmp_path / "state.json")


def test_mention_only_wakes_called_agent():
    msg = bus.append({
        "sender": "muse",
        "topic_id": "t1",
        "phase": "critique",
        "body": "@Instinct 새 공모전 후보 2건 확인 부탁",
    })
    assert msg["broadcast"] is False
    assert msg["targets"] == ["instinct"]
    assert bus.should_wake("instinct", msg) is True
    assert bus.should_wake("cue", msg) is False
    assert bus.should_wake("vooy", msg) is False
    assert bus.should_wake("muse", msg) is False


def test_role_mention_wakes_role_owner():
    msg = bus.append({
        "sender": "cue",
        "topic_id": "t2",
        "phase": "critique",
        "body": "@검수 @규정 신안군 공모전 요건 확인해 주세요",
    })
    assert msg["targets"] == ["pickle", "vooy"]
    assert bus.should_wake("pickle", msg) is True
    assert bus.should_wake("vooy", msg) is True
    assert bus.should_wake("instinct", msg) is False


def test_all_mention_wakes_everyone_except_sender():
    msg = bus.append({
        "sender": "muse",
        "topic_id": "t3",
        "phase": "critique",
        "body": "@ALL 오늘 03:00 요약본 확인하고 수신 보고해 주세요",
    })
    assert msg["broadcast"] is True
    expected = sorted(bus.AGENTS - {"muse"})
    assert msg["targets"] == expected
    for agent in expected:
        assert bus.should_wake(agent, msg) is True
    assert bus.should_wake("muse", msg) is False


def test_unmentioned_ordinary_message_causes_no_flood():
    msg = bus.append({
        "sender": "vooy",
        "topic_id": "t4",
        "phase": "critique",
        "body": "참고용 링크 공유합니다.",
    })
    assert msg["targets"] == []
    for agent in bus.AGENTS:
        assert bus.should_wake(agent, msg) is False
    # Still visible to every other agent via unread fan-out
    assert len(bus.unread("instinct", 0)) == 1
    assert len(bus.unread("cue", 0)) == 1


def test_gate_phase_wakes_gate_agents_without_mention():
    msg = bus.append({
        "sender": "instinct",
        "topic_id": "t5",
        "phase": "submit",
        "body": "신안군 공모전 최종본 검수·제출 요청",
    })
    assert msg["targets"] == ["cue", "muse", "pickle"]
    assert bus.should_wake("pickle", msg) is True
    assert bus.should_wake("poke", msg) is False


def test_http_fanout_poll_and_ack():
    server = ThreadingHTTPServer(("127.0.0.1", 0), bus.Handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        base = f"http://127.0.0.1:{port}"
        req = urllib.request.Request(
            f"{base}/post",
            data=json.dumps({
                "sender": "muse",
                "topic_id": "t6",
                "phase": "critique",
                "body": "@cue 확인 바람",
            }).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req) as resp:
            assert resp.status == 201
            posted = json.loads(resp.read())
        assert posted["targets"] == ["cue"]

        with urllib.request.urlopen(f"{base}/poll?agent=cue") as resp:
            cue_poll = json.loads(resp.read())
        assert cue_poll["wake_count"] == 1
        assert cue_poll["messages"][0]["wake"] is True

        with urllib.request.urlopen(f"{base}/poll?agent=poke") as resp:
            poke_poll = json.loads(resp.read())
        assert poke_poll["wake_count"] == 0
        assert len(poke_poll["messages"]) == 1
        assert poke_poll["messages"][0]["wake"] is False

        ack_req = urllib.request.Request(
            f"{base}/ack",
            data=json.dumps({"agent": "cue", "seq": 1}).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(ack_req) as resp:
            assert resp.status == 200

        with urllib.request.urlopen(f"{base}/poll?agent=cue") as resp:
            cue_after = json.loads(resp.read())
        assert cue_after["messages"] == []
    finally:
        server.shutdown()
        server.server_close()
