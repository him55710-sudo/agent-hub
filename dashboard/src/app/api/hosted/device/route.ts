export const dynamic = "force-dynamic";
export function GET() { return Response.json({error:"PC 직접 연결을 사용하세요."},{status:410}); }
export const POST = GET;
