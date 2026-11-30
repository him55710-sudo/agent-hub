import { decodeHostedSnapshot } from "@/lib/hosted-snapshot";
import { verifyDeviceToken, writeHostedSnapshot } from "@/lib/hosted-store";
import { hostedMode } from "@/lib/hosted-access";
import { BlobPreconditionFailedError } from "@vercel/blob";

export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  if (process.env.AUTOSS_GATEWAY_URL) return Response.json({error:"PC 직접 연결을 사용하세요."},{status:410});
  const email = hostedMode() && await verifyDeviceToken(request.headers.get("authorization"));
  if (!email) return new Response(null, { status: 401 });
  const reader = request.body?.getReader();
  if (!reader) return new Response(null, { status: 400 });
  let size = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 18_000) { await reader.cancel(); return new Response(null, { status: 413 }); }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
    const snapshot = decodeHostedSnapshot(JSON.parse(text));
    if (!snapshot || Date.now() - Date.parse(snapshot.at) > 24 * 60 * 60_000) return new Response(null, { status: 400 });
    try { return Response.json({ saved: await writeHostedSnapshot(email, snapshot) }); }
    catch (error) {
      const reason = error instanceof BlobPreconditionFailedError ? "version-conflict" : "storage-unavailable";
      console.warn("[autoss-hosted] activity storage failed", reason);
      return new Response(null, { status: 503 });
    }
  } catch { return new Response(null, { status: 400 }); }
}
