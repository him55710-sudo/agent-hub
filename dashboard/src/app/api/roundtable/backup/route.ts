import { NextResponse } from "next/server";
import { getConfig, kstStamp } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { readLocalRoundtable } from "@/lib/local-roundtable";
import { IntegrationError } from "@/lib/notion";

export const dynamic = "force-dynamic";

export function GET() {
  const { localDir } = getConfig();
  if (!localDir) return new NextResponse(null, { status: 404 });

  try {
    const log = readLocalRoundtable(localDir);
    const date = kstStamp().slice(0, 10);
    return new NextResponse(`${JSON.stringify(log, null, 2)}\n`, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="agent-hub-${date}.json"`,
      },
    });
  } catch (error) {
    if (error instanceof IntegrationError) return jsonError(error.code, error.message, error.status);
    throw error;
  }
}
