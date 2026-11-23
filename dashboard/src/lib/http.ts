import { NextResponse } from "next/server";

export function jsonError(code: string, error: string, status = 500, detail?: string) {
  return NextResponse.json({ ok: false, code, error, detail }, { status });
}

export function normalizeText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n/g, "\n").trim().slice(0, maxLength);
}

export function asStringArray(value: unknown, maxItems = 8, maxLength = 500): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().slice(0, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}
