import { exchangeRemoteCode } from "@/lib/remote-store";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const value = await request.json().catch(()=>null);
  if (typeof value?.code !== "string" || !/^[a-f0-9]{18}$/.test(value.code))
    return new Response(null,{status:400});
  const result = await exchangeRemoteCode(value.code);
  return result ? Response.json(result,{headers:{"Cache-Control":"no-store"}}) :
    Response.json({error:"연결 코드가 만료되었거나 이미 사용됐습니다."},{status:401});
}
