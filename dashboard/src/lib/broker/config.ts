import { readFileSync } from "node:fs";
import { join } from "node:path";

export function localBrokerConfig() {
  const root = process.env.AGENT_HUB_LOCAL_DIR?.trim();
  if (!root) return {};
  try {
    const parsed = JSON.parse(readFileSync(join(root, "broker-connection.json"), "utf8")) as Record<string, unknown>;
    return { databaseUrl: typeof parsed.database_url === "string" ? parsed.database_url : undefined,
      adminDigest: typeof parsed.admin_token_sha256 === "string" && /^[a-f0-9]{64}$/.test(parsed.admin_token_sha256)
        ? parsed.admin_token_sha256 : undefined };
  } catch { return {}; }
}

export function publicBrokerOrigin() {
  const origin = process.env.AGENT_HUB_BROKER_PUBLIC_ORIGIN?.trim();
  if (!origin) return;
  try {
    const url = new URL(origin);
    if (url.protocol === "https:" && !url.username && !url.password && url.origin === origin) return origin;
  } catch { /* Default to a private, loopback route. */ }
}

function loopbackOrigin(request: Request) {
  const url = new URL(request.url);
  const port = process.env.AGENT_HUB_LOCAL_PORT?.trim() || "39217";
  const aliases = ["127.0.0.1", "localhost", "[::1]"];
  const host = request.headers.get("host") ?? url.host;
  // Next can reconstruct the URL with localhost while preserving the original localhost alias in Host.
  if (url.protocol !== "http:" || url.port !== port || !aliases.includes(url.hostname) ||
    !aliases.some(alias => host === `${alias}:${port}`) ||
    (request.headers.get("x-forwarded-host") ?? host) !== host ||
    (request.headers.get("x-forwarded-proto") ?? "http") !== "http" || request.headers.has("forwarded")) return;
  return `http://${host}`;
}

export function brokerLoopback(request: Request) {
  return !!loopbackOrigin(request);
}

export function brokerClientOrigin(request: Request) {
  const local = loopbackOrigin(request);
  if (local) return local;
  const expected = publicBrokerOrigin();
  if (!expected) return;
  const url = new URL(request.url);
  const host = request.headers.get("host") ?? url.host;
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.slice(0, -1);
  if (host === new URL(expected).host && (request.headers.get("x-forwarded-host") ?? host) === host && proto === "https")
    return expected;
}
