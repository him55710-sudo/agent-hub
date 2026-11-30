import { hostedUser } from "@/lib/hosted-store";
import { cloudPokeConnection, cloudPokeReady } from "@/lib/cloud-poke-store";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const email = await hostedUser();
  if (!email) return new Response(null, { status: 401 });
  if (!cloudPokeReady(email)) return Response.json({ error: "서버 연결을 준비 중입니다." }, { status: 503 });
  const destination = new URL("https://poke.com/integrations/new");
  if (await cloudPokeConnection(email)) destination.pathname = "/integrations";
  else {
    destination.searchParams.set("name", "autoss 서버 대화");
    destination.searchParams.set("url", new URL("/api/hosted/poke-mcp", process.env.NEXTAUTH_URL!).href);
    destination.searchParams.set("apiKey", process.env.AUTOSS_POKE_MCP_KEY!.trim());
  }
  return new Response(null, { status: 303, headers: { Location: destination.href, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
