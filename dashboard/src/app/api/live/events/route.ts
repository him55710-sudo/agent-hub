import { getConfig } from "@/lib/env";
import { liveHub } from "@/lib/live-hub";
import { livePatchPublisher } from "@/lib/live-patch";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export function GET(request: Request) {
  const dir = getConfig().localDir;
  if (!dir) return new Response(null, { status: 404 });
  const hub = liveHub(dir),
    encoder = new TextEncoder();
  let close: (cancelled?: boolean) => void = () => {};
  const stream = new ReadableStream({
    start(controller) {
      let timer: NodeJS.Timeout | undefined;
      let closed = false;
      let initial = true;
      const publish = livePatchPublisher();
      const emit = () => {
        timer = undefined;
        if (!closed) {
          const state = hub.snapshot(), patch = publish(state);
          const event = initial ? "snapshot" : "patch";
          const value = initial ? state : patch;
          initial = false;
          if (!value) return;
          controller.enqueue(
            encoder.encode(
              `event: ${event}\ndata: ${JSON.stringify(value)}\n\n`,
            ),
          );
        }
      };
      const unsubscribe = hub.subscribe(() => {
        timer ??= setTimeout(emit, 100);
      });
      const heartbeat = setInterval(() => {
        if (!closed) controller.enqueue(encoder.encode(": heartbeat\n\n"));
      }, 15000);
      const abort = () => close();
      close = (cancelled = false) => {
        if (closed) return;
        closed = true;
        unsubscribe();
        clearInterval(heartbeat);
        clearTimeout(timer);
        request.signal.removeEventListener("abort", abort);
        if (!cancelled) controller.close();
      };
      request.signal.addEventListener("abort", abort, { once: true });
      emit();
      if (request.signal.aborted) close();
    },
    cancel() {
      close(true);
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
