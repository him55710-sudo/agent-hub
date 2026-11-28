import { setTimeout as delay } from "node:timers/promises";

const port = Number(process.env.AGENT_HUB_LOCAL_PORT ?? 39217);
const mode = process.argv[2];
if (!Number.isInteger(port) || port < 1024 || port > 65533 ||
    (mode !== undefined && mode !== "--connect-telegram")) {
  console.error("Usage: node Wait-AgentHub.mjs [--connect-telegram]");
  process.exit(2);
}
const origin = `http://127.0.0.1:${port}`;

async function read(route, options) {
  const response = await fetch(origin + route, {
    ...options,
    signal: options?.signal ?? AbortSignal.timeout(3000),
    redirect: "error",
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.message ?? payload.error ?? `Hub HTTP ${response.status}`);
  return payload;
}

async function waitForEngine() {
  const deadline = Date.now() + 60_000;
  do {
    try {
      const status = await read("/api/status");
      if (status.ok === true && status.localMode === true) {
        const health = await read("/api/operations-health");
        if (health.ok === true && health.engine?.state === "running" &&
            health.engine.lastSuccessfulTick) return;
      }
    } catch {
      // The local server can still be starting.
    }
    await delay(1000);
  } while (Date.now() < deadline);
  throw new Error("Agent Hub did not start its local project engine.");
}

try {
  await waitForEngine();
  if (mode === "--connect-telegram") {
    const state = await read("/api/telegram-hub", {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "configure-managed" }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!state.enabled || !state.username) throw new Error("Telegram was not configured.");
    console.log(`Telegram bot @${state.username} connected.`);
    if (!state.owner && state.pairCode) console.log(`Send /start ${state.pairCode} to @${state.username} privately.`);
  } else {
    console.log("Agent Hub project engine is ready.");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
