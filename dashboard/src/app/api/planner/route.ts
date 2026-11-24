import { NextResponse } from "next/server";
import { getConfig } from "@/lib/env";
import { callConnectedApp } from "@/lib/codex-apps";
import { jsonError } from "@/lib/http";
import { clockTime, eventDay, offsetDay, offsetMonth, type CalendarMonth, type PlannerEntry } from "@/lib/planner";

export const dynamic = "force-dynamic";
type Calendar = { id: string; summary: string; primary?: boolean };
type Event = { id: string; summary?: string; start: string; end?: string; start_date?: string; end_date?: string; url?: string; status?: string };
const cache = new Map<string, { at: number; value: Promise<CalendarMonth> }>();

async function loadMonth(month: string): Promise<CalendarMonth> {
  const calendars: Calendar[] = [];
  let cursor: string | undefined;
  do {
    const page: { calendars: Calendar[]; next_page_token?: string } = await callConnectedApp("google_calendar.list_calendars", { max_results: 100, next_page_token: cursor });
    calendars.push(...page.calendars);
    cursor = page.next_page_token;
  } while (cursor);
  const sources = calendars.map(c => ({ id: c.id, name: c.primary && c.summary === c.id ? "내 캘린더" : c.summary === "Holidays in South Korea" ? "대한민국 기념일" : c.summary }));
  const time_min = month + "-01T00:00:00+09:00";
  const time_max = offsetMonth(month, 1) + "-01T00:00:00+09:00";
  const batches = await Promise.allSettled(calendars.map(async c => {
    const entries: PlannerEntry[] = [];
    let token: string | undefined;
    do {
      const page: { events: Event[]; next_page_token?: string } = await callConnectedApp("google_calendar.search_events", {
        calendar_id: c.id, time_min, time_max, timezone_str: "Asia/Seoul", max_results: 250, next_page_token: token,
      });
      for (const event of page.events) {
        if (event.status === "cancelled" || !(event.start_date || event.start)) continue;
        const day = event.start_date || eventDay(event.start);
        const end = event.end_date || eventDay(event.end || "");
        const endExclusive = event.end_date || (event.end && clockTime(event.end) === "00:00");
        const lastDay = end && end > day && endExclusive ? offsetDay(end,-1) : end || day;
        entries.push({ id:c.id + "/" + event.id + "/" + day, source:c.id, title:event.summary || "제목 없는 일정", day, lastDay, time:event.start_date ? undefined : clockTime(event.start), url:event.url?.startsWith("https://") ? event.url : undefined });
      }
      token = page.next_page_token;
    } while (token);
    return entries;
  }));
  return { sources, entries:batches.flatMap(b => b.status === "fulfilled" ? b.value : []), issues:sources.filter((_,i) => batches[i].status === "rejected").map(s => s.name + " 일정을 읽지 못했습니다.") };
}

export async function GET(req: Request) {
  if (!getConfig().localDir) return jsonError("local", "Windows 전용", 404);
  const month = new URL(req.url).searchParams.get("month") || "";
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return jsonError("month", "표시할 연월을 선택하세요.", 400);
  const now = Date.now();
  for (const [key, entry] of cache) if (now - entry.at > 120000) cache.delete(key);
  const value = cache.get(month)?.value ?? loadMonth(month);
  if (!cache.has(month)) cache.set(month, { at:now, value });
  try {
    const result = await value;
    if (result.issues.length) cache.delete(month);
    return NextResponse.json(result);
  } catch {
    cache.delete(month);
    return jsonError("calendar", "Google 캘린더를 읽지 못했습니다. Codex의 Google Calendar 연결을 확인하세요.", 502);
  }
}
