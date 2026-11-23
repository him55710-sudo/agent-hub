import { NextResponse } from "next/server";
import { SESSION_COOKIE, passcodeHash } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    ok: true,
    enabled: Boolean(process.env.DASHBOARD_PASSCODE?.trim()),
  });
}

export async function POST(request: Request) {
  const expected = process.env.DASHBOARD_PASSCODE?.trim();

  if (!expected) {
    return NextResponse.json({ ok: true, gate: false });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, code: "invalid_json", error: "JSON 본문이 필요합니다." },
      { status: 400 },
    );
  }

  const passcode = typeof (body as { passcode?: unknown })?.passcode === "string"
    ? ((body as { passcode: string }).passcode ?? "")
    : "";

  if (!passcode) {
    return NextResponse.json(
      { ok: false, code: "empty_passcode", error: "접속 코드를 입력하세요." },
      { status: 400 },
    );
  }

  const provided = await passcodeHash(passcode);
  const target = await passcodeHash(expected);

  if (provided !== target) {
    return NextResponse.json(
      { ok: false, code: "wrong_passcode", error: "접속 코드가 맞지 않습니다." },
      { status: 401 },
    );
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, provided, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, "", { path: "/", maxAge: 0 });
  return response;
}
