import NextAuth from "next-auth";
import { hostedAuthOptions } from "@/lib/hosted-auth";
import { googleLoginReady, hostedMode } from "@/lib/hosted-access";

export const dynamic = "force-dynamic";
const handler = NextAuth(hostedAuthOptions);

function route(request: Request, context: { params: Promise<{ nextauth: string[] }> }) {
  if (!hostedMode() || !googleLoginReady())
    return Response.json({ error: "Google 로그인 설정 확인 필요" }, { status: hostedMode() ? 503 : 404 });
  return handler(request, context);
}

export { route as GET, route as POST };
