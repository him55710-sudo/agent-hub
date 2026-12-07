export type ScreenPointer = { kind: "tap" | "scroll"; x: number; y: number; delta?: number };
export type ScreenRect = { left: number; top: number; right: number; bottom: number };

export function screenPointer(value: unknown): ScreenPointer | undefined {
  if (!value || typeof value !== "object") return;
  const { kind, x, y, delta } = value as ScreenPointer;
  if ((kind !== "tap" && kind !== "scroll") ||
      ![x, y].every(n => Number.isFinite(n) && n >= 0 && n < 1)) return;
  if (kind === "tap") return { kind, x, y };
  if (typeof delta !== "number" || !Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 720) return;
  return { kind, x, y, delta };
}
