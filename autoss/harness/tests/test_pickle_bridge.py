"""End-to-end tests for autoss/harness/pickle_bridge.mjs.

A local mock of the character API (the endpoints junhoyeo/openpickle documents) is
started in a thread and the real bridge is run as a subprocess against it, so these
tests exercise the actual CLI: argument parsing, headers, token rotation, atomic
session writes, the 401 retry and the --wait reply path. No network is used.
"""
import base64
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
BRIDGE = HERE.parent / "pickle_bridge.mjs"
PHONE = "+821012345678"


def node_binary():
    candidates = [os.environ.get("NODE_BIN"), shutil.which("node")]
    for root in (HERE.parents[2] / ".tools", Path("/workspace/.tools")):
        if root.exists():
            candidates.extend(str(p) for p in sorted(root.glob("node-v*/bin/node")))
            candidates.extend(str(p) for p in sorted(root.glob("node-v*/bin/node.exe")))
    for candidate in candidates:
        if candidate and Path(candidate).exists():
            return candidate
    return None


NODE = node_binary()
pytestmark = pytest.mark.skipif(NODE is None, reason="node 18+ not found")


def make_jwt(exp):
    def seg(payload):
        raw = json.dumps(payload, separators=(",", ":")).encode()
        return base64.urlsafe_b64encode(raw).decode().rstrip("=")

    return f"{seg({'alg': 'none', 'typ': 'JWT'})}.{seg({'sub': 'u_test', 'iat': int(time.time()), 'exp': int(exp)})}.sig"


class MockPickle:
    """In-memory stand-in for character-api-prod.picklemem.com."""

    def __init__(self):
        self.login_token = "ls_test_initial"
        self.created = 0
        self.valid_jwts = {}
        self.refresh_calls = 0
        self.requests = []
        self.expire_next = 0
        self.reply_delay = 0.2
        self.phone_code_block = None  # e.g. {"status": 403, "body": "<html>…", "content_type": "text/html"}
        self.room = {
            "room_id": "room_char",
            "kind": "character",
            "title": "Pickle",
            "peer": None,
            "member_count": 1,
            "last_seq": 10,
            "read_seq": 0,
            "role": "member",
            "last_event_at": "2026-12-13T00:00:00Z",
            "observer": False,
            "unread": 0,
            "muted": False,
            "pinned_at": None,
            "peer_read_seq": None,
            "peer_read_at": None,
            "peer_joined_at": None,
            "request_id": "",
            "request_role": "",
            "extra_conversation_unread": False,
        }
        self.items = [{"role": "user", "id": "m0", "seq": 10, "text": "hello", "at": time.time()}]

    # -- helpers -------------------------------------------------------
    def issue(self, ttl=300):
        token = make_jwt(time.time() + ttl)
        self.valid_jwts[token] = True
        return token

    def add_assistant_reply(self, text="<bubble>네, 알겠습니다.</bubble><bubble>바로 할게요.</bubble>"):
        seq = self.items[-1]["seq"] + 1
        self.items.append({"role": "assistant", "id": f"a{seq}", "seq": seq, "text": text, "at": time.time()})
        self.room["last_seq"] = seq

    def auth_ok(self, handler):
        header = handler.headers.get("Authorization", "")
        if self.expire_next > 0:
            self.expire_next -= 1
            return False
        token = header.replace("Bearer ", "", 1)
        return bool(token) and token in self.valid_jwts


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):  # keep test output clean
        pass

    @property
    def mock(self):
        return self.server.mock

    def _body(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        try:
            return json.loads(raw or b"{}")
        except json.JSONDecodeError:
            return {}

    def _json(self, code, payload):
        raw = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _raw(self, code, body, content_type="text/plain; charset=utf-8"):
        raw = body.encode() if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Server", "CloudFront")
        self.end_headers()
        self.wfile.write(raw)

    def _record(self, body=None):
        self.mock.requests.append(
            {
                "method": self.command,
                "path": self.path,
                "headers": {k.lower(): v for k, v in self.headers.items()},
                "body": body,
            }
        )

    # -- routes --------------------------------------------------------
    def do_POST(self):
        body = self._body()
        self._record(body)
        path = self.path.split("?")[0]
        m = self.mock

        if path == "/api/login-sessions/phone-code":
            assert body.get("phone") == PHONE, body
            if m.phone_code_block:
                block = m.phone_code_block
                return self._raw(block["status"], block["body"],
                                 block.get("content_type", "text/plain; charset=utf-8"))
            return self._json(200, {"pending_id": "pend_1", "expires_in": 600})

        if path == "/api/login-sessions":
            if body.get("pending_id") != "pend_1" or body.get("code") != "123456":
                return self._json(401, {"detail": "invalid_code"})
            m.login_token = "ls_test_issued"
            return self._json(
                200,
                {
                    "status": "issued",
                    "user_id": "u_test",
                    "login_session_jwt": m.issue(),
                    "expires_at": "2026-12-20T00:00:00+00:00",
                    "login_session_token": m.login_token,
                },
            )

        if path == "/api/login-sessions/refresh":
            m.refresh_calls += 1
            if body.get("login_session_token") != m.login_token:
                return self._json(401, {"detail": "session_not_found"})
            m.created += 1
            m.login_token = f"ls_test_{m.created:04d}"
            return self._json(
                200,
                {
                    "login_session_jwt": m.issue(),
                    "expires_at": "2026-12-20T00:00:00+00:00",
                    "login_session_token": m.login_token,
                },
            )

        if path == "/api/rooms/room_char/messages":
            if not m.auth_ok(self):
                return self._json(401, {"detail": "token_expired"})
            assert body.get("text"), body
            assert body.get("in_call") is False
            assert len(body.get("client_msg_id", "")) == 36, body
            seq = m.items[-1]["seq"] + 1
            m.items.append({"role": "user", "id": body["client_msg_id"], "seq": seq, "text": body["text"], "at": time.time()})
            threading.Timer(m.reply_delay, m.add_assistant_reply).start()
            return self._json(200, {"status": "ok", "responder": "chat", "seq": seq})

        return self._json(404, {"detail": "not_found"})

    def do_GET(self):
        self._record()
        path, _, query = self.path.partition("?")
        m = self.mock
        params = dict(pair.split("=", 1) for pair in query.split("&") if "=" in pair)

        if path == "/api/sync":
            if not m.auth_ok(self):
                return self._json(401, {"detail": "token_expired"})
            return self._json(200, {"rooms": [m.room], "rev": 42})

        if path == "/api/rooms/room_char/history":
            if not m.auth_ok(self):
                return self._json(401, {"detail": "token_expired"})
            return self._json(200, {"messages": m.items[-200:]})

        if path == "/api/rooms/room_char/history/delta":
            if not m.auth_ok(self):
                return self._json(401, {"detail": "token_expired"})
            after = int(params.get("after_seq", "0"))
            items = [item for item in m.items if item["seq"] > after]
            return self._json(200, {"items": items, "reactions": [], "card_states": [], "has_more": False, "next_after": m.room["last_seq"]})

        if path == "/api/events":
            if not m.auth_ok(self):
                return self._json(401, {"detail": "token_expired"})
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(b"retry: 500\n\n")
            self.wfile.write(b'event: chat\ndata: {"v":1,"kind":"activity","state":"thinking"}\n\n')
            self.wfile.flush()
            self.close_connection = True
            return

        return self._json(404, {"detail": "not_found"})


@pytest.fixture()
def server():
    mock = MockPickle()
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    httpd.daemon_threads = True
    httpd.mock = mock
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        yield mock, f"http://127.0.0.1:{httpd.server_address[1]}"
    finally:
        httpd.shutdown()
        httpd.server_close()


def run_bridge(args, base_url, state_dir, stdin_text=None, timeout=60):
    env = dict(os.environ)
    env.pop("PICKLE_SESSION_FILE", None)
    env["PICKLE_API_BASE"] = base_url
    env["PICKLE_STATE_DIR"] = str(state_dir)
    env["NODE_BIN"] = NODE
    return subprocess.run(
        [NODE, str(BRIDGE), *args],
        input=stdin_text,
        capture_output=True,
        text=True,
        timeout=timeout,
        env=env,
    )


def login(state_dir, base_url, stdin_text=f"123456\n"):
    result = run_bridge(["login", "--phone", PHONE, "--carrier", "lgu", "--json"], base_url, state_dir, stdin_text)
    assert result.returncode == 0, result.stderr
    return result


def session_file(state_dir):
    return Path(state_dir) / "pickle_session.json"


def read_session(state_dir):
    return json.loads(session_file(state_dir).read_text())


def test_login_stores_session_without_personal_data(server, tmp_path):
    mock, base_url = server
    result = login(tmp_path, base_url)
    payload = json.loads(result.stdout)
    assert payload["ok"] is True
    assert payload["user_id"] == "u_test"
    assert payload["saved_to"] == str(session_file(tmp_path))

    stored = read_session(tmp_path)
    assert stored["login_session_token"] == "ls_test_issued"
    assert stored["device_id"], "device id is generated and kept for later runs"
    # A live credential, nothing of the phone number beyond the last four digits.
    text = session_file(tmp_path).read_text()
    assert PHONE not in text
    assert stored["phone_tail"] == "5678"
    assert "ls_test_issued" not in result.stdout, "the token is never printed"
    if os.name != "nt":
        assert (session_file(tmp_path).stat().st_mode & 0o777) == 0o600


def test_status_reuses_a_fresh_access_token_then_rotates(server, tmp_path):
    mock, base_url = server
    login(tmp_path, base_url)
    before = read_session(tmp_path)
    assert mock.refresh_calls == 0

    # The access token issued at login is still good for minutes: no login token is spent.
    result = run_bridge(["status", "--json"], base_url, tmp_path)
    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)
    assert payload["ok"] is True and payload["sync_ok"] is True
    assert payload["character_room_id"] == "room_char"
    assert payload["rooms"] == 1
    assert mock.refresh_calls == 0
    assert read_session(tmp_path)["login_session_token"] == before["login_session_token"]

    # Once it is spent, one refresh happens and the rotated token is on disk before use.
    expired = read_session(tmp_path)
    expired["access_exp"] = 0
    session_file(tmp_path).write_text(json.dumps(expired))
    result = run_bridge(["status", "--json"], base_url, tmp_path)
    assert result.returncode == 0, result.stderr
    assert mock.refresh_calls == 1
    after = read_session(tmp_path)
    assert after["login_session_token"] == mock.login_token != before["login_session_token"]
    assert after["access_exp"] > time.time()


def test_send_posts_message_with_app_identity(server, tmp_path):
    mock, base_url = server
    login(tmp_path, base_url)
    result = run_bridge(["send", "--text", "[AUTOSS task-1] 테스트 전달", "--json"], base_url, tmp_path)
    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)
    assert payload["ok"] is True and payload["sent"] is True
    assert payload["room_id"] == "room_char"
    assert payload["seq"] == 11

    posted = [r for r in mock.requests if r["path"] == "/api/rooms/room_char/messages"][-1]
    assert posted["body"]["text"] == "[AUTOSS task-1] 테스트 전달"
    headers = posted["headers"]
    assert headers["authorization"].startswith("Bearer ")
    assert headers["x-client-version"] == "1.1.19"
    assert headers["x-client-build"] == "202611071128"
    assert headers["x-pickle-storefront-country"] == "KOR"
    assert headers["x-pickle-device-region"] == "KR"
    assert headers["x-client-launch-id"]
    assert read_session(tmp_path)["login_session_token"] == mock.login_token


def test_send_wait_prints_the_character_reply(server, tmp_path):
    mock, base_url = server
    login(tmp_path, base_url)
    result = run_bridge(["send", "--text", "안녕", "--wait", "--timeout", "20", "--json"], base_url, tmp_path)
    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)
    assert payload["timed_out"] is False
    assert payload["reply"]["text"] == "네, 알겠습니다.\n\n바로 할게요."
    assert payload["reply"]["seq"] == 12
    assert payload["wait"]["stream_ready"] in (True, False)  # the stream is a live aid, polling decides


def test_wait_times_out_honestly_and_still_sent(server, tmp_path):
    mock, base_url = server
    mock.reply_delay = 30  # the reply will not arrive within the timeout
    login(tmp_path, base_url)
    result = run_bridge(["send", "--text", "응답 없음", "--wait", "--timeout", "3", "--json"], base_url, tmp_path)
    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)
    assert payload["sent"] is True
    assert payload["timed_out"] is True
    assert payload["reply"] is None


def test_expired_access_token_is_refreshed_and_retried_once(server, tmp_path):
    mock, base_url = server
    login(tmp_path, base_url)
    mock.expire_next = 1  # the first authenticated call meets 401 token_expired
    result = run_bridge(["send", "--text", "재시도", "--json"], base_url, tmp_path)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["sent"] is True
    assert mock.refresh_calls == 1


def test_dead_session_reports_and_exits_three(server, tmp_path):
    mock, base_url = server
    login(tmp_path, base_url)
    mock.login_token = "ls_someone_else"  # our stored token is no longer valid
    expired = read_session(tmp_path)
    expired["access_exp"] = 0  # and the cached access token is spent, so a refresh is attempted
    session_file(tmp_path).write_text(json.dumps(expired))
    result = run_bridge(["status", "--json"], base_url, tmp_path)
    assert result.returncode == 3, (result.returncode, result.stderr)
    payload = json.loads(result.stdout)
    assert payload["ok"] is False and payload["reason"] == "session_dead"


def test_no_session_never_pretends(server, tmp_path):
    mock, base_url = server
    result = run_bridge(["send", "--text", "아무거나", "--json"], base_url, tmp_path)
    assert result.returncode == 3
    payload = json.loads(result.stdout)
    assert payload["ok"] is False and payload["reason"] == "no_session"
    assert mock.requests == []

    status = run_bridge(["status", "--json"], base_url, tmp_path)
    assert status.returncode == 3
    assert json.loads(status.stdout)["reason"] == "no_session"


def test_login_rejects_a_number_that_is_not_e164(server, tmp_path):
    mock, base_url = server
    result = run_bridge(["login", "--phone", "01012345678"], base_url, tmp_path, "123456\n")
    assert result.returncode == 2
    assert mock.requests == []
    assert not session_file(tmp_path).exists()


def test_parallel_processes_spare_the_login_token(server, tmp_path):
    """Two bridge processes needing a token must rotate once, not twice."""
    mock, base_url = server
    login(tmp_path, base_url)
    stored = read_session(tmp_path)
    stored["access_exp"] = 0  # force both processes to refresh
    session_file(tmp_path).write_text(json.dumps(stored))

    results = []
    threads = [
        threading.Thread(target=lambda: results.append(run_bridge(["status", "--json"], base_url, tmp_path)))
        for _ in range(2)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert [r.returncode for r in results] == [0, 0], [(r.returncode, r.stdout, r.stderr) for r in results]
    assert mock.refresh_calls == 1
    assert read_session(tmp_path)["login_session_token"] == mock.login_token


def test_listen_streams_events_and_stops(server, tmp_path):
    mock, base_url = server
    login(tmp_path, base_url)
    result = run_bridge(["listen", "--timeout", "2", "--json"], base_url, tmp_path)
    assert result.returncode == 0, result.stderr
    lines = [json.loads(line) for line in result.stdout.splitlines() if line.strip()]
    assert lines and lines[0]["event"] == "chat"
    assert lines[0]["data"]["kind"] == "activity"
    summary = json.loads(result.stderr.strip().splitlines()[-1])
    assert summary["frames"] >= 1 and summary["ok"] is True


# ---- 403 진단 (2026-12-14, Muse VM 차단 사례) ---------------------------

HTML_BLOCK_PAGE = (
    "<!DOCTYPE html><html><head><title>403 ERROR</title></head>"
    "<body><h1>403 ERROR</h1><p>The request could not be satisfied.</p>"
    "<p>Request blocked. Generated by cloudfront (CloudFront)</p>"
    "<address>CloudFront Distribution</address></body></html>"
)


def test_forbidden_html_block_is_diagnosed_as_an_edge_block(server, tmp_path):
    mock, base_url = server
    mock.phone_code_block = {"status": 403, "body": HTML_BLOCK_PAGE, "content_type": "text/html"}
    result = run_bridge(["login", "--phone", PHONE, "--carrier", "lgu", "--json"], base_url, tmp_path, "123456\n")
    assert result.returncode == 5, (result.returncode, result.stdout, result.stderr)
    payload = json.loads(result.stdout)
    assert payload["ok"] is False and payload["reason"] == "api_error"
    assert payload["status"] == 403 and payload["kind"] == "html_block"
    assert "403 ERROR" in payload["message"] and "CloudFront" in payload["message"]
    assert "한국 IP" in payload["hint"] and "SMS" in payload["hint"]
    assert "힌트:" in result.stderr
    assert not session_file(tmp_path).exists()
    # 차단된 요청은 로그인 세션 코드 요청까지만: 다른 호출은 나가지 않는다
    assert [r["path"] for r in mock.requests] == ["/api/login-sessions/phone-code"]


def test_forbidden_json_detail_keeps_the_server_reason(server, tmp_path):
    mock, base_url = server
    mock.phone_code_block = {
        "status": 403,
        "body": json.dumps({"detail": "region_not_allowed"}),
        "content_type": "application/json",
    }
    result = run_bridge(["login", "--phone", PHONE, "--json"], base_url, tmp_path, "123456\n")
    assert result.returncode == 5, (result.returncode, result.stdout, result.stderr)
    payload = json.loads(result.stdout)
    assert payload["status"] == 403 and payload["kind"] == "json_detail"
    assert payload["detail"] == "region_not_allowed"
    assert "region_not_allowed" in payload["message"]
    assert "번" in payload["hint"] or "세션" in payload["hint"]
    assert not session_file(tmp_path).exists()


def test_status_reports_the_edge_block_instead_of_a_bare_403(server, tmp_path):
    """세션은 있지만 sync 가 HTML 403 이면 status 는 이유와 안내를 함께 남긴다."""
    mock, base_url = server
    login(tmp_path, base_url)
    original_sync = Handler.do_GET

    def blocked_get(handler):
        if handler.path.split("?")[0] == "/api/sync":
            handler._record()
            return handler._raw(403, HTML_BLOCK_PAGE, "text/html")
        return original_sync(handler)

    Handler.do_GET = blocked_get
    try:
        result = run_bridge(["status", "--json"], base_url, tmp_path)
    finally:
        Handler.do_GET = original_sync
    assert result.returncode == 5, (result.returncode, result.stdout, result.stderr)
    payload = json.loads(result.stdout)
    assert payload["ok"] is False and payload["sync_ok"] is False
    assert payload["failure_kind"] == "html_block" and payload["http_status"] == 403
    assert "한국 IP" in payload["hint"]
