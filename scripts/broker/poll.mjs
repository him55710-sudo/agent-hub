import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const base = new URL(process.env.HUB_BROKER_CLIENT_URL ?? "http://127.0.0.1:39217/api/muse/v1/");
const tokenFile = process.env.HUB_BROKER_TOKEN_FILE;
if (!tokenFile || !base.pathname.endsWith("/") || base.username || base.password ||
    (base.protocol !== "https:" && !(base.protocol === "http:" && base.hostname === "127.0.0.1"))) {
  throw Error("Set a token file and a loopback HTTP or an approved HTTPS API base ending in /.");
}
const token = (await readFile(tokenFile, "utf8")).trim();
if (!/^ahb_[A-Za-z0-9_-]{43}$/.test(token)) throw Error("Invalid scoped Hub token.");
const remembered = new Set();
const interval = Math.min(3600, Math.max(60, Number(process.env.HUB_BROKER_POLL_SECONDS) || 60));
for (;;) {
  try {
    const response = await fetch(new URL("inbox", base), {
      headers: { Authorization: "Bearer " + token }, redirect: "error", signal: AbortSignal.timeout(15_000),
    });
    if ([401,403].includes(response.status)) throw Object.assign(Error("Check the Hub token or its inbox scope."), { permanent: true });
    if (!response.ok) throw Error("Inbox request failed with HTTP " + response.status);
    const { messages } = await response.json();
    const current = messages.map(row => row.envelope.message_id);
    const unseen = current.filter(id => !remembered.has(id));
    console.log(JSON.stringify({ at: new Date().toISOString(), new_ids: unseen, pending: current.length }));
    remembered.clear();
    for (const id of current) remembered.add(id);
  } catch (error) {
    process.stderr.write(error.message + "\n");
    if (error.permanent || process.argv.includes("--once")) { process.exitCode = 1; break; }
  }
  if (process.argv.includes("--once")) break;
  await delay(interval * 1000);
}
