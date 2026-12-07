import { handleBrokerClient } from "@/lib/broker/client-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handler(request: Request, context: { params: Promise<{ segments: string[] }> }) {
  return handleBrokerClient(request, (await context.params).segments, { expected: "Muse", prefix: "/api/muse/v1" });
}
export { handler as GET, handler as POST };
