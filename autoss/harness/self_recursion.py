"""Self-recursion: intended hourly cadence.

Reads queue outcomes, writes lessons to memory/, and proposes improvement
tasks. Proposals that change rules/gates are created as gated tasks, so a
human decides before the harness rewrites itself.
"""
from __future__ import annotations
import json, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import queue as q

MEMORY = Path(__file__).parent/"memory"; MEMORY.mkdir(exist_ok=True)

def run() -> dict:
    b = q.board()
    failed = [t for t in b["tasks"] if t["status"] == "failed"]
    done = [t for t in b["tasks"] if t["status"] == "done"]
    lessons = []
    for t in failed:
        lessons.append(f"- 실패 {t['id']} ({t['agent']}): {t['result'][:160]}")
    if not lessons:
        lessons.append("- 이번 주기 실패 없음. 검증된 채널만 디스패치하는 규칙 유지.")
    stamp = time.strftime("%Y-%m-%d-%H%M")
    (MEMORY/f"lessons-{stamp}.md").write_text(
        f"# Self-recursion {stamp}\n완료 {len(done)} · 실패 {len(failed)}\n" + "\n".join(lessons) + "\n")
    proposals = []
    if failed:
        proposals.append(q.add_task("실패 원인 분석 후 하네스 규칙 개선안 제안",
                                    kind="final_decision", agent="muse", priority=2))
    return {"done": len(done), "failed": len(failed), "proposals": proposals}

if __name__ == "__main__":
    print(json.dumps(run(), ensure_ascii=False))
