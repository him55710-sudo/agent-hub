export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.AUTOSS_STUDIO_ONLY !== "1") return;
    if (process.env.AUTOSS_STUDIO_DATABASE_URL?.trim() || process.env.AUTOSS_STUDIO_DATABASE_DATABASE_URL?.trim() ||
        process.env.AUTOSS_STUDIO_DATABASE_POSTGRES_URL?.trim() || process.env.DATABASE_URL?.trim()) return;
    const { getStudioStore } = await import("./lib/studio-store");
    const store = getStudioStore();
    const runtime = globalThis as typeof globalThis & { studioMaintenance?: NodeJS.Timeout };
    const tick = () => {
      try { store.expire(); }
      catch (error) { console.error("Studio maintenance failed", error instanceof Error ? error.name : "unknown"); }
    };
    runtime.studioMaintenance ??= setInterval(tick, 15_000).unref();
    tick();
  }
}
