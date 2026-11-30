import { NextResponse, type NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { SESSION_COOKIE, verifyPasscodeCookie } from "@/lib/auth";
import { allowedGoogleEmail, googleLoginReady, hostedMode, secureHostedCookie } from "@/lib/hosted-access";
import { remotePath } from "@/lib/remote-protocol";

/**
 * DASHBOARD_PASSCODE 가 설정돼 있으면 화면과 API 전체를 잠급니다.
 * 비워 두면(로컬 전용) 잠그지 않습니다.
 */
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (hostedMode()) {
    // OAuth state cookies and the Google callback must share the same origin.
    const canonical = process.env.NEXTAUTH_URL;
    const deviceEndpoint = pathname === "/api/hosted/device" || pathname === "/api/hosted/exchange";
    if (canonical && !deviceEndpoint && !(pathname === "/api/hosted/push" && request.method === "POST")) {
      const destination = new URL(canonical);
      if (destination.origin !== request.nextUrl.origin) {
        destination.pathname = pathname;
        destination.search = request.nextUrl.search;
        return NextResponse.redirect(destination);
      }
    }
    // The provider authenticates with a dedicated MCP bearer key and per-request capability.
    // It cannot carry the owner's Google browser cookie.
    if (pathname === "/api/hosted/poke-mcp") return NextResponse.next();
    if (deviceEndpoint || pathname === "/login" || pathname.startsWith("/api/auth/") ||
        (pathname === "/api/hosted/push" && request.method === "POST")) return NextResponse.next();
    const token = googleLoginReady() ? await getToken({
      req: request, secret: process.env.NEXTAUTH_SECRET, secureCookie: secureHostedCookie(),
    }).catch(() => null) : null;
    if (token?.autossGoogle === true && allowedGoogleEmail(token.email)) {
      if (remotePath(pathname + request.nextUrl.search)) {
        const destination = request.nextUrl.clone();
        destination.pathname = "/api/hosted/proxy";
        destination.search = "";
        const headers = new Headers(request.headers);
        headers.set("x-autoss-path", pathname + request.nextUrl.search);
        return NextResponse.rewrite(destination, { request: { headers } });
      }
      if (pathname === "/" || pathname.startsWith("/api/hosted/")) return NextResponse.next();
      return new NextResponse(null, { status: 404 });
    }
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "승인된 Google 계정 로그인이 필요합니다." }, { status: 401 });
    return NextResponse.redirect(new URL("/login", request.url));
  }
  if (process.env.AGENT_HUB_LOCAL_DIR?.trim()) {
    const authority = `127.0.0.1:${process.env.AGENT_HUB_LOCAL_PORT ?? "39217"}`;
    const origin = request.headers.get("origin");
    const oauthCallback = request.method === "GET" && request.nextUrl.pathname === "/api/team-feed/notion/callback";
    const oauthReturn = request.method === "GET" && request.nextUrl.pathname === "/team" &&
      ["connected", "retry"].includes(request.nextUrl.searchParams.get("notion") ?? "") &&
      request.headers.get("sec-fetch-mode") === "navigate";
    // A desktop shortcut or a link in chat can open the dashboard as a top-level document.
    const dashboardLink = request.method === "GET" && request.nextUrl.pathname === "/" &&
      request.headers.get("sec-fetch-mode") === "navigate" && request.headers.get("sec-fetch-dest") === "document";
    if (
      request.headers.get("host") !== authority ||
      (origin && origin !== `http://${authority}`) ||
      (!dashboardLink && !oauthCallback && !oauthReturn && request.headers.get("sec-fetch-site") === "cross-site")
    ) {
      return new NextResponse(null, { status: 403 });
    }
    return NextResponse.next();
  }

  const passcode = process.env.DASHBOARD_PASSCODE?.trim();
  if (!passcode) return NextResponse.next();

  if (pathname === "/login" || pathname === "/api/auth") return NextResponse.next();

  const cookie = request.cookies.get(SESSION_COOKIE)?.value;
  const allowed = await verifyPasscodeCookie(cookie, passcode);
  if (allowed) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      {
        ok: false,
        code: "unauthorized",
        error: "접속 코드 인증이 필요합니다. /login 에서 코드를 넣어 주세요.",
      },
      { status: 401 },
    );
  }

  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = "/login";
  loginUrl.search = "";
  if (pathname !== "/") loginUrl.searchParams.set("next", pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|brand/|fonts/|agents/|portraits/).*)"],
};
