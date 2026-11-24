export type CalendarSource = { id: string; name: string };
export type PlannerEntry = { id: string; title: string; day: string; lastDay: string; time?: string; source: string; url?: string; detail?: string };
export type CalendarMonth = { sources: CalendarSource[]; entries: PlannerEntry[]; issues: string[] };

export const seoulDay = (value = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(value);

export function eventDay(value: string) {
  if (!value) return "";
  if (!/[zZ]$|[+-]\d\d:\d\d$/.test(value)) return value.slice(0, 10);
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? seoulDay(date) : "";
}

export function offsetDay(day: string, amount: number) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function offsetMonth(month: string, amount: number) {
  const date = new Date(month + "-01T12:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + amount);
  return date.toISOString().slice(0, 7);
}

export function clockTime(value: string) {
  if (!value.includes("T")) return undefined;
  if (!/[zZ]$|[+-]\d\d:\d\d$/.test(value)) return value.slice(11, 16);
  return new Intl.DateTimeFormat("en-GB", { timeZone:"Asia/Seoul", hour:"2-digit", minute:"2-digit" }).format(new Date(value));
}
