// Both ends validate the path. Only the application's API can be relayed.
export function remotePath(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 4096 || !value.startsWith("/api/") ||
      /[\\#\r\n]/.test(value) || /%2f|%5c|%2e/i.test(value)) return false;
  const url = new URL(value, "http://localhost");
  return url.pathname === value.split("?")[0] &&
    !/^\/api\/(?:auth(?:\/|$)|hosted(?:\/|-|$)|remote-link(?:\/|$)|studio-bridge(?:\/|$)|(?:muse|agents)\/v1(?:\/|$)|agent-broker\/control(?:\/|$))/.test(url.pathname);
}
export const remoteId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
export type RemoteCommand = {
  id: string; device: string; method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string; contentType?: string; body: string; created: number; expires: number;
};
export const remoteScreenHeaderNames = ["x-agent-hub-captured-at", "x-agent-hub-source", "x-agent-hub-stale", "x-agent-hub-screen-input"] as const;
export type RemoteScreenHeaders = Partial<Record<(typeof remoteScreenHeaderNames)[number], string>>;
export type RemoteResult = {
  id: string; status: number; body: string; contentType: string; disposition?: string; encoding?: "gzip"; screenHeaders?: RemoteScreenHeaders;
};
export function remoteError(id: string, message: string, status = 503): RemoteResult {
  return { id, status, contentType: "application/json",
    body: Buffer.from(JSON.stringify({ error: message, code: "remote_connection" })).toString("base64") };
}
