export const snapshotRoles = ["Cue", "Pickle", "Vooy", "Dot", "Instinct", "Poke"] as const;

export type HostedSnapshot = {
  schema: 1;
  at: string;
  roles: {
    role: typeof snapshotRoles[number];
    hourly: { requests: number; replies: number }[];
    samples: number;
    waitMinutes: number;
    needsAttention: number;
  }[];
};

const plain = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000;

export function decodeHostedSnapshot(input: unknown, now = Date.now()): HostedSnapshot | undefined {
  const data = plain(input);
  if (!data || data.schema !== 1 || typeof data.at !== "string" || !Array.isArray(data.roles) ||
      data.roles.length !== snapshotRoles.length) return;
  const at = Date.parse(data.at);
  if (!Number.isFinite(at) || at > now + 300_000) return;
  const roles: HostedSnapshot["roles"] = [];
  for (const role of snapshotRoles) {
    const matches = data.roles.map(plain).filter(entry => entry?.role === role);
    const entry = matches[0];
    if (!entry || matches.length !== 1 || !Array.isArray(entry.hourly) || entry.hourly.length !== 24 ||
        !count(entry.samples) || !count(entry.waitMinutes) || entry.waitMinutes < 3 || entry.waitMinutes > 30 ||
        !count(entry.needsAttention)) return;
    const hourly: HostedSnapshot["roles"][number]["hourly"] = [];
    for (const item of entry.hourly) {
      const bin = plain(item);
      if (!bin || !count(bin.requests) || !count(bin.replies)) return;
      hourly.push({ requests: bin.requests, replies: bin.replies });
    }
    roles.push({ role, hourly, samples: entry.samples, waitMinutes: entry.waitMinutes, needsAttention: entry.needsAttention });
  }
  return { schema: 1, at: new Date(at).toISOString(), roles };
}
