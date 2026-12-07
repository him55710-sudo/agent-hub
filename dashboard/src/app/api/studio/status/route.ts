import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { googleLoginReady, studioEnabled } from "@/lib/hosted-access";
import { studioDatabaseReady } from "@/lib/studio-persistence";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET() {
  if (!studioEnabled()) return new Response(null, { status: 404 });
  const files = ["autoss-hub-windows.zip", "autoss-runner-windows.zip", "studio-runner.mjs", "AUTOSS-SETUP.md"];
  const downloads = (await Promise.all(files.map(file => access(resolve(process.cwd(), "public/downloads", file)).then(() => true, () => false)))).every(Boolean);
  return Response.json({ signupConfigured: googleLoginReady() && studioDatabaseReady(), downloadsReady: downloads }, { headers: { "Cache-Control": "no-store" } });
}
