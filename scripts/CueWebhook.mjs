import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { setTimeout as wait } from "node:timers/promises";

const action = process.argv[2] ?? "status";
const port = Number(process.env.AGENT_HUB_LOCAL_PORT ?? 39217);

async function request(body) {
  const origin = `http://127.0.0.1:${port}`;
  let response;
  try {
    response = await fetch(`${origin}/api/cue-webhook`, {
      ...(body && {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify(body),
      }),
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
  } catch {
    throw Error("이 PC의 Agent Hub 응답을 받지 못했습니다. 상태부터 확인하세요.");
  }
  if (!response.ok) throw Error(`Hub가 Cue 작업을 거부했습니다 (HTTP ${response.status}). 연결 설정을 확인하세요.`);
  return response.json();
}

function printStatus({ configured, paused, selected, verifiedAt, verification }) {
  console.log(JSON.stringify({ configured, paused, selected, verifiedAt, verification }, null, 2));
}

async function configure() {
  if (!process.stdin.isTTY) throw Error("인증 정보를 입력하려면 대화형 터미널을 사용하세요.");
  const hidden = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const terminal = createInterface({ input: process.stdin, output: hidden, terminal: true });
  const read = async label => {
    process.stderr.write(`${label} (입력 숨김) `);
    const answer = await terminal.question("");
    process.stderr.write("\n");
    return answer.trim();
  };
  try {
    const url = await read("Cue의 전용 HTTPS URL");
    const headerName = await read("인증 헤더 이름 · 기본 Authorization") || "Authorization";
    const headerValue = await read("인증 헤더 전체 값");
    const replyFrom = await read("회신 발신 주소 · Enter로 Hub의 Cue 주소 사용") || undefined;
    if (!url || !headerValue) throw Error("트리거 URL과 인증 헤더 값을 입력하세요.");
    printStatus(await request({ action: "connect", url, headerName, headerValue, replyFrom }));
  } finally {
    terminal.close();
  }
}

async function verify() {
  const before = await request();
  if (!before.configured || before.paused) throw Error("Cue 트리거를 연결하거나 재개한 뒤 검증하세요.");
  let result = await request({ action: "verify", id: randomUUID() });
  const id = result.verification?.id;
  if (!id) throw Error("Hub에 기록된 검증 요청 번호를 확인하세요.");
  printStatus(result);
  const deadline = Date.now() + 11 * 60_000;
  while (result.verification?.id === id && !["reply", "attention"].includes(result.verification.state) && Date.now() < deadline) {
    await wait(5000);
    result = await request();
  }
  printStatus(result);
  if (result.verification?.id !== id || result.verification.state !== "reply") process.exitCode = 2;
}

try {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Hub 로컬 포트를 확인하세요.");
  if (process.argv.length > 3 || !["status", "configure", "verify"].includes(action)) {
    throw Error("사용법  node scripts/CueWebhook.mjs [status|configure|verify]");
  }
  if (action === "configure") await configure();
  else if (action === "verify") await verify();
  else printStatus(await request());
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
