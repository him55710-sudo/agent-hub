import { hostedStorageReady, hostedUser, issueDeviceToken } from "@/lib/hosted-store";
import { hostedMode } from "@/lib/hosted-access";

export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  if (!hostedMode() || !hostedStorageReady()) return Response.json({ error: "클라우드 저장을 설정해 주세요." }, { status: 503 });
  const origin = new URL(process.env.NEXTAUTH_URL!).origin;
  if (request.headers.get("origin") !== origin) return new Response(null, { status: 403 });
  const email = await hostedUser();
  if (!email) return new Response(null, { status: 401 });
  return Response.json({ origin, token: await issueDeviceToken(email) }, { headers: { "Cache-Control": "no-store" } });
}
