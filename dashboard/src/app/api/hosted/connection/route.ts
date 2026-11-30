import { hostedUser, hostedStorageReady } from "@/lib/hosted-store";
import { pairRemote, remoteStatus } from "@/lib/remote-store";
import { hostedGatewayStatus } from "@/lib/hosted-gateway";
export const dynamic = "force-dynamic";
export async function GET() {
  const email = await hostedUser();
  if (!email) return new Response(null, { status: 401 });
  return Response.json(await hostedGatewayStatus(email), { headers: { "Cache-Control": "no-store" } });
}
export async function POST(request: Request) {
  const email = await hostedUser();
  if (process.env.AUTOSS_GATEWAY_URL) return Response.json({error:"PC 직접 연결이 설정되어 있습니다."},{status:409});
  if (!email || !hostedStorageReady()) return new Response(null, { status: 401 });
  const origin = new URL(process.env.NEXTAUTH_URL!).origin;
  if (request.headers.get("origin") !== origin) return new Response(null, { status: 403 });
  return Response.json({ origin, ...await pairRemote(email) }, { headers: { "Cache-Control": "no-store" } });
}
