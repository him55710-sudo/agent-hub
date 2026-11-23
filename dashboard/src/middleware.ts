import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifyPasscodeCookie } from "@/lib/auth";

/**
 * DASHBOARD_PASSCODE 가 설정돼 있으면 화면과 API 전체를 잠급니다.
 * 비워 두면(로컬 전용) 잠그지 않습니다.
 */
export async function middleware(request: NextRequest) {
  const passcode = process.env.DASHBOARD_PASSCODE?.trim();
  if (!passcode) return NextResponse.next();

  const { pathname } = request.nextUrl;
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
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
