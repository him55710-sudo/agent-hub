import { NextResponse, type NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { SESSION_COOKIE, verifyPasscodeCookie } from "@/lib/auth";
import { allowedGoogleEmail, googleLoginReady, hostedMode, secureHostedCookie, studioEnabled, studioMode, studioOrigin } from "@/lib/hosted-access";
import { remotePath } from "@/lib/remote-protocol";

/**
 * DASHBOARD_PASSCODE 가 설정돼 있으면 화면과 API 전체를 잠급니다.
 * 비워 두면(로컬 전용) 잠그지 않습니다.
 */
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const publicStudioPage = ["/welcome", "/privacy", "/terms", "/help"].includes(pathname);
  const studioPath = ["/studio", "/studio/setup", "/studio/invite", "/api/studio", "/api/studio/invites", "/api/studio/runner", "/api/studio/download", "/api/studio/status"].includes(pathname);
  if (studioEnabled() && (studioMode() || studioPath || publicStudioPage)) {
    const workspaceApi = pathname === "/api/studio";
    const runner = pathname === "/api/studio/runner";
    const authentication = pathname.startsWith("/api/auth/");
    // Studio owns its accounts and store. Never route its requests to the owner's PC Hub.
    if (!["/", "/login"].includes(pathname) && !publicStudioPage && !studioPath && !authentication)
      return new NextResponse(null, { status: 404 });
    const canonical = studioOrigin();
    // The loopback listener may preserve an internal request URL after TLS terminates at the proxy.
    const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
      request.headers.get("host") || request.nextUrl.host;
    const scheme = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
      request.nextUrl.protocol.slice(0, -1);
    if (canonical && (canonical.host !== host.toLowerCase() || canonical.protocol !== scheme + ":")) {
      canonical.pathname = pathname;
      canonical.search = request.nextUrl.search;
      return NextResponse.redirect(canonical);
    }
    // Only the runner POST authenticates with its own scoped bearer credential.
    if (pathname === "/login" || publicStudioPage || pathname === "/api/studio/status" || authentication || runner && request.method === "POST")
      return NextResponse.next();
    const token = googleLoginReady() ? await getToken({
      req: request, secret: process.env.NEXTAUTH_SECRET, secureCookie: secureHostedCookie(),
    }).catch(() => null) : null;
    if (typeof token?.autossStudio === "string" && token.autossStudio) {
      if (pathname === "/") return NextResponse.redirect(new URL("/studio", canonical ?? request.url));
      return NextResponse.next();
    }
    if (pathname.startsWith("/api/"))
      return NextResponse.json({ error: "Google 로그인이 필요합니다." }, { status: 401, headers: { "Cache-Control": "no-store" } });
    return NextResponse.redirect(new URL(pathname === "/" ? "/welcome" : "/login", canonical ?? request.url));
  }
  // These endpoints have their own per-agent Bearer authorization and origin check.
  if (/^\/api\/(?:muse|agents)\/v1\//.test(pathname)) return NextResponse.next();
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
    // Poke uses a dedicated bearer key and a per-request capability, not a Google browser cookie.
    if (pathname === "/api/hosted/poke-mcp") return NextResponse.next();
    if (deviceEndpoint || pathname === "/login" || pathname.startsWith("/api/auth/") ||
        (pathname === "/api/hosted/push" && request.method === "POST")) return NextResponse.next();
    const token = googleLoginReady() ? await getToken({
      req: request, secret: process.env.NEXTAUTH_SECRET, secureCookie: secureHostedCookie(),
    }).catch(() => null) : null;
    if (pathname === "/" && studioEnabled() && !(token?.autossGoogle === true && allowedGoogleEmail(token.email)))
      return NextResponse.redirect(new URL(typeof token?.autossStudio === "string" && token.autossStudio ? "/studio" : "/welcome", request.url));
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
