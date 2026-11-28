export const snapshotRoles = ["Cue", "Pickle", "Vooy", "Dot", "Instinct", "Poke"] as const;
type SnapshotPeriod = { startHour: number; count: number; p90: number | null; waitMinutes: number | null; confirmedWaiting?: number };
type OpenReplies = { count: number; deferTightening: boolean };

export type HostedSnapshot = {
  schema: 1;
  at: string;
  roles: {
    role: typeof snapshotRoles[number];
    hourly: { requests: number; replies: number }[];
    samples: number;
    waitMinutes: number;
    needsAttention: number;
    openReplies?: OpenReplies;
    periods?: SnapshotPeriod[];
  }[];
};

const plain = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000;
const validWait = (value:unknown): value is number => count(value) && value >= 3 && value <= 30;
function decodePeriods(value:unknown, samples:number):SnapshotPeriod[] | undefined {
  if (!Array.isArray(value) || value.length !== 4) return;
  const periods:SnapshotPeriod[] = [];
  for (const [index,item] of value.entries()) {
    const period = plain(item);
    if (!period || period.startHour !== index*6 || !count(period.count) ||
        !(period.p90 === null || (period.count >= 8 && count(period.p90) && period.p90 >= 1 && period.p90 <= 180)) ||
        !(period.waitMinutes === null || validWait(period.waitMinutes)) ||
        !(period.confirmedWaiting === undefined || count(period.confirmedWaiting))) return;
    periods.push({startHour:period.startHour,count:period.count,p90:period.p90,waitMinutes:period.waitMinutes,
      ...(period.confirmedWaiting === undefined ? {} : {confirmedWaiting:period.confirmedWaiting})});
  }
  if (periods.reduce((total,period)=>total+period.count,0) === samples) return periods;
}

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
        !count(entry.samples) || !validWait(entry.waitMinutes) ||
        !count(entry.needsAttention)) return;
    const hourly: HostedSnapshot["roles"][number]["hourly"] = [];
    for (const item of entry.hourly) {
      const bin = plain(item);
      if (!bin || !count(bin.requests) || !count(bin.replies)) return;
      hourly.push({ requests: bin.requests, replies: bin.replies });
    }
    const periods = entry.periods === undefined ? undefined : decodePeriods(entry.periods,entry.samples);
    if (entry.periods !== undefined && !periods) return;
    let openReplies: OpenReplies | undefined;
    if (entry.openReplies !== undefined) {
      const open = plain(entry.openReplies);
      if (!open || !count(open.count) || typeof open.deferTightening !== "boolean" ||
          (open.deferTightening && open.count === 0)) return;
      openReplies = {count:open.count,deferTightening:open.deferTightening};
    }
    if (periods?.some(period => period.confirmedWaiting !== undefined) &&
        (!openReplies || periods.some(period => period.confirmedWaiting === undefined) ||
          periods.reduce((total,period)=>total+(period.confirmedWaiting ?? 0),0) !== openReplies.count)) return;
    roles.push({ role, hourly, samples: entry.samples, waitMinutes: entry.waitMinutes, needsAttention: entry.needsAttention,
      ...(periods ? {periods} : {}), ...(openReplies ? {openReplies} : {}) });
  }
  return { schema: 1, at: new Date(at).toISOString(), roles };
}
