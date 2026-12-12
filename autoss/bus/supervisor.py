"""AUTOSS control plane: manage many agents from one room.

The user talks to one Telegram group. Behind it, the supervisor keeps a
registry of every agent (channel, budget class, heartbeat, cursor),
routes mentions to owners, watches for dead agents, and answers room
commands. Nobody opens six 1:1 chats.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field


@dataclass
class AgentRecord:
    name: str
    channel: str
    budget: str  # unlimited | finite
    last_heartbeat: float = 0.0
    cursor: int = 0
    failures: int = 0

    @property
    def alive(self) -> bool:
        return time.time() - self.last_heartbeat < 1800


REGISTRY: dict[str, AgentRecord] = {
    "cue": AgentRecord("cue", "webhook/email", "finite"),
    "instinct": AgentRecord("instinct", "email/whatsapp", "unlimited"),
    "vooy": AgentRecord("vooy", "web/app-ui", "unlimited"),
    "pally": AgentRecord("pally", "telegram/mcp", "unlimited"),
    "poke": AgentRecord("poke", "telegram-api", "unlimited"),
    "muse": AgentRecord("muse", "muse-vm", "finite"),
    "pickle": AgentRecord("pickle", "desktop/app-ui", "finite"),
}


def status_board() -> str:
    lines = ["[AUTOSS 상태판]"]
    for rec in REGISTRY.values():
        mark = "정상" if rec.alive else "신호 없음"
        lines.append(f"{rec.name}: {mark} · {rec.channel} · {rec.budget}")
    return "\n".join(lines)


def parse_command(text: str) -> tuple[str, str]:
    """Room commands: /status, /assign <agent> <task>, /stop <topic>."""
    parts = text.strip().split(maxsplit=2)
    if not parts or not parts[0].startswith("/"):
        return ("chat", text)
    cmd = parts[0][1:]
    if cmd == "status":
        return ("status", "")
    if cmd == "assign" and len(parts) == 3 and parts[1] in REGISTRY:
        return ("assign", f"{parts[1]}:{parts[2]}")
    if cmd == "stop" and len(parts) == 2:
        return ("stop", parts[1])
    return ("unknown", text)


RECOVERY = {
    "poke": "telegram-api 재연결",
    "pally": "telegram/mcp 재연결",
    "instinct": "이메일 폴링 재시작",
    "vooy": "브라우저 세션 새로고침 후 재로그인 대기",
    "cue": "웹훅 재시도 후 이메일 폴백",
    "pickle": "데스크탑 앱 재시작 후 게이트 대기",
    "muse": "버스 서버 재시작, 로그에서 복구",
}


def recovery_plan() -> list[str]:
    """Dead agents get a recovery action, not a funeral."""
    return [f"{name}: {RECOVERY[name]}"
            for name, rec in REGISTRY.items() if not rec.alive]
