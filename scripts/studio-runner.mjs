import { setTimeout as delay } from "node:timers/promises";

function address(value) { try { return new URL(value); } catch { return new URL("https://invalid.invalid"); } }
const studio = address(process.env.AUTOSS_STUDIO_URL ?? "https://invalid.invalid");
const local = address(process.env.AUTOSS_LOCAL_HUB ?? "http://127.0.0.1:39217");
const ollama = address(process.env.AUTOSS_OLLAMA_URL ?? "http://127.0.0.1:11434");
const token = process.env.AUTOSS_STUDIO_RUNNER_TOKEN ?? "";
const driver = process.env.AUTOSS_STUDIO_RUNNER_DRIVER ?? "hub";
const roles = ["Cue", "Pickle", "Vooy", "Dot", "Instinct", "Poke"];
const loopback = url => url.protocol === "http:" && url.hostname === "127.0.0.1" && !url.username && !url.password;

if (studio.hostname === "invalid.invalid" || studio.protocol !== "https:" || studio.username || studio.password ||
  !["hub", "ollama"].includes(driver) || (driver === "hub" ? !loopback(local) : !loopback(ollama)) ||
  !/^ast_[A-Za-z0-9_-]{43}$/.test(token)) {
  console.error("Studio HTTPS 주소, 실행기 코드와 로컬 연결 설정을 확인해 주세요.");
  process.exit(78);
}

class RequestError extends Error {
  constructor(status) { super(`HTTP ${status}`); this.status = status; }
}

async function request(url, input, headers = {}, timeout = 15_000) {
  const response = await fetch(url, {
    method: input ? "POST" : "GET",
    headers: { ...headers, ...(input ? { "Content-Type": "application/json" } : {}) },
    body: input ? JSON.stringify(input) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new RequestError(response.status);
  return response.json();
}

const broker = input => request(new URL("/api/studio/runner", studio), { ...input, protocol: 2 }, { Authorization: `Bearer ${token}` });
const hub = (input, session = "") => request(
  new URL("/api/agent-messages" + (session ? "?session=" + encodeURIComponent(session) + "&view=receipt" : ""), local),
  input, input ? { Origin: local.origin } : {}, session && !input ? 30_000 : 15_000,
);
const bridge = input => request(new URL("/api/studio-bridge", local), input, { Origin: local.origin });

let assigned;
function receiptOf(message, id, agent) {
  const receipt = message?.receipt;
  if (message?.delivery !== "received" || receipt?.agent !== agent || receipt.requestId !== id ||
    typeof receipt.providerMessageId !== "string" || typeof receipt.raw !== "string") return;
  if (agent === "Poke" && receipt.transport === "api-mcp") {
    const event = receipt.structured;
    if (!event || !["final", "approval"].includes(event.kind) || event.eventId !== receipt.providerMessageId ||
      typeof event.providerUser !== "string" || !event.providerUser || typeof event.text !== "string" ||
      JSON.stringify(event) !== receipt.raw) return;
    const text = event.text.trim();
    if (text && text.length <= 40_000) return { text, receiptId: event.eventId, receivedAt: receipt.at };
    return;
  }
  const lines = receipt.raw.replace(/\r\n/g, "\n").trim().split("\n");
  if (lines[0] === `[FROM:${agent}]`) lines.shift();
  while (lines.length && !lines[0].trim()) lines.shift();
  if (lines.shift() !== `AH-DONE ${id} ${agent}`) return;
  while (lines.length && !lines[0].trim()) lines.shift();
  if (lines.shift() !== `request_id: ${id}` || lines.pop() !== "AH-END") return;
  const text = lines.join("\n").trim();
  if (text && text.length <= 40_000) return {
    text, receiptId: receipt.providerMessageId, receivedAt: receipt.at,
  };
}

const receiptBlocked = (message, text) => message.work === "blocked" || message.ownerQuestion?.status === "open" ||
  message.receipt?.structured?.kind === "approval" || /^AUTOSS-(?:STATUS:\s*BLOCKED|ASK\s*\|)/m.test(text);

// A provider health failure must not prevent recording an already received reply.
// This path reads only existing messages and never grants local send permission.
async function recoverReplies(agent) {
  const { jobs } = await broker({ action: "pending-replies" });
  if (!Array.isArray(jobs)) return;
  for (const { id } of jobs.slice(0, 12)) {
    if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) continue;
    const found = await hub(undefined, id), message = found.messages?.find(row => row.id === id);
    const result = receiptOf(message, id, agent);
    if (!result) continue;
    await broker({ action: "reconcile-reply", id, result, blocked: receiptBlocked(message, result.text) });
    console.log(`${agent} · 기존 실제 회신 복구`);
  }
}

async function processJob(agent, job) {
  const { id, lease, phase, prompt, deadline } = job;
  const settle = (result, blocked) => broker({ action: "settle", id, lease, result, blocked });
  let accessGranted = false;
  let reportedIssue;
  try {
    while (Date.now() < deadline) {
      try {
        const until = Math.min(Date.now() + 15_000, deadline);
        const { state } = await settle();
        if (state === "done") return;
        const found = await hub(undefined, id);
        const session = found.sessions.find(row => row.id === id);
        const message = found.messages.find(row => row.id === id);
        const result = receiptOf(message, id, agent);
        if (result) {
          await settle(result, receiptBlocked(message, result.text));
          console.log(`${agent} · ${phase} 회신 기록`);
          return;
        }
        if (message?.issue && message.issue !== reportedIssue) {
          reportedIssue = message.issue;
          console.error(`${agent} · 확인 필요: ${String(message.issue).slice(0, 500)}`);
        }
        if (state !== "running") return;
        if (!session) await hub({
          action: "create", id, projectId: "hub", title: `AUTOSS Studio · ${agent} · ${phase}`, participants: [agent],
        });
        if (message?.delivery !== "received" || session?.active === false) {
          await bridge({ id, lease, until });
          accessGranted = true;
          if (session?.active === false) await hub({ action: "active", sessionId: id, active: true });
          if (!message) await hub({ action: "message", id, sessionId: id, to: agent, body: prompt });
        }
      } catch (error) {
        if (error instanceof RequestError && [401, 426].includes(error.status)) throw error;
        if (error instanceof RequestError && error.status === 409) {
          try { if ((await settle()).state !== "running") return; }
          catch (check) {
            if (check instanceof RequestError && check.status === 409) return;
            if (check instanceof RequestError && [401, 426].includes(check.status)) throw check;
          }
        }
        console.error(`${agent} · 받은 작업의 상태를 다시 확인합니다.`);
      }
      await delay(3500);
    }
  } finally {
    if (accessGranted) await bridge({ id, lease, until: 0 }).catch(() => {});
  }
}

const healthStates = ["ready", "unobserved", "unconfigured", "paused", "unavailable", "limited"];
async function checkAgent(info) {
  try {
    if (driver === "hub") {
      if (!roles.includes(info.agent)) return "unconfigured";
      const [guard, health] = await Promise.all([bridge(), hub()]);
      if (!guard.available) return "unavailable";
      const state = health.agents?.find(row => row.id === info.agent)?.health?.state;
      return healthStates.includes(state) ? state : "unconfigured";
    }
    if (typeof info.model !== "string" || !info.agent.startsWith("local-")) return "unconfigured";
    const { models } = await request(new URL("/api/tags", ollama));
    return Array.isArray(models) && models.some(row => {
      const name = row.name ?? row.model;
      return (name === info.model || !info.model.includes(":") && name === info.model + ":latest") &&
        row.size > 0 && !row.remote_host && !row.remote_model;
    }) ? "ready" : "unconfigured";
  } catch {
    return "unavailable";
  }
}

async function processOllamaJob(model, job) {
  const { id, lease, prompt, deadline } = job;
  const settle = result => broker({ action: "settle", id, lease, result });
  if ((await settle()).state !== "running" || deadline <= Date.now()) return;
  const controller = new AbortController();
  let checking = false;
  const heartbeat = setInterval(async () => {
    if (checking) return;
    checking = true;
    try { if ((await settle()).state !== "running") controller.abort(); }
    catch { controller.abort(); }
    finally { checking = false; }
  }, 12_000);
  try {
    const response = await fetch(new URL("/api/chat", ollama), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, stream: false, messages: [{ role: "user", content: prompt }] }),
      redirect: "error",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(Math.max(1, deadline - Date.now()))]),
    });
    if (!response.ok) return;
    const reply = await response.json(), text = reply.message?.content?.trim();
    if (!reply.done || reply.message.role !== "assistant" || !text || text.length > 40_000) return;
    const result = { text, receiptId: "ollama:" + id, receivedAt: new Date().toISOString() };
    while (!controller.signal.aborted && Date.now() < deadline) {
      try { await settle(result); return; }
      catch (error) {
        if (error instanceof RequestError && error.status === 409) return;
        if (error instanceof RequestError && [401, 426].includes(error.status)) throw error;
        await delay(3000);
      }
    }
  } finally {
    clearInterval(heartbeat);
  }
}

console.log("AUTOSS Studio 실행기 · 연결 확인 중");
let connection;
for (;;) {
  try {
    connection ??= await broker({ action: "connection" });
    if (connection.driver !== driver) {
      console.error("연결 코드에 맞는 실행기 모드를 선택해 주세요.");
      process.exitCode = 78;
      break;
    }
    const health = await checkAgent(connection);
    const { agent, job } = await broker({ action: "claim", driver, health });
    if (connection.agent !== agent) throw Error("에이전트 연결 확인 필요");
    if (assigned !== health) { assigned = health; console.log(`${connection.name} · 실행기 연결 상태 ${health}`); }
    if (job) {
      if (driver === "hub") await processJob(agent, job);
      else await processOllamaJob(connection.model, job);
    } else if (driver === "hub" && !["ready", "unobserved"].includes(health)) {
      await recoverReplies(agent);
    }
  } catch (error) {
    if (error instanceof RequestError && error.status === 426) {
      console.error("최신 Studio 실행기를 내려받아 다시 연결해 주세요.");
      process.exitCode = 78;
      break;
    }
    if (error instanceof RequestError && error.status === 401) {
      console.error("실행기 연결 코드 또는 로컬 Hub 접근을 확인해 주세요.");
      process.exitCode = 78;
      break;
    }
    console.error("실행기 연결을 다시 확인합니다.");
  }
  await delay(4000);
}
