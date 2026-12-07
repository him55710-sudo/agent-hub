import { getConfig } from "@/lib/env";
import { listPokeRecords, PokeRecordConflict, readPokeRecord, writePokeRecord } from "@/lib/poke-records";
import { syncPokeBusRecord } from "@/lib/poke-bus-receipts";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const dir = getConfig().localDir;
  if (!dir) return new Response(null, { status: 404 });
  const query = new URL(request.url).searchParams;
  try {
    return Response.json(query.get("op") === "list" ? { records: listPokeRecords(dir, query.get("scope") || "") } :
      { record: readPokeRecord(dir, query.get("scope") || "", query.get("id") || "") }, { headers: { "Cache-Control": "no-store" } });
  } catch { return Response.json({ error: "기록을 읽지 못했습니다." }, { status: 400 }); }
}
export async function POST(request: Request) {
  const dir = getConfig().localDir;
  if (!dir) return new Response(null, { status: 404 });
  if (request.headers.get("origin") !== `http://127.0.0.1:${process.env.AGENT_HUB_LOCAL_PORT || "39217"}`) return new Response(null, { status: 403 });
  if (Number(request.headers.get("content-length")) > 600000) return new Response(null, { status: 413 });
  try {
    const input = await request.json();
    const record=writePokeRecord(dir, input.scope, input.id, input.value, input.etag);
    // The signed gateway has already authenticated this cloud write. A ledger
    // failure never loses the durable provider event; the observer reconciles it.
    let projectLinked=false;
    try { projectLinked=syncPokeBusRecord(dir,record.value); } catch { /* retry from stored evidence */ }
    return Response.json({record,projectLinked});
  } catch (error) { return Response.json({ error: "기록이 변경됐거나 올바르지 않습니다." }, { status: error instanceof PokeRecordConflict ? 409 : 400 }); }
}
