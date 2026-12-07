import { gunzipSync } from "node:zlib";
import { hostedUser } from "@/lib/hosted-store";
import { callHostedGateway, callHostedScreenStream } from "@/lib/hosted-gateway";
import { remotePath, remoteScreenHeaderNames } from "@/lib/remote-protocol";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
async function proxy(request: Request) {
  const email = await hostedUser();
  if (!email) return new Response(null,{status:401});
  const path = request.headers.get("x-autoss-path");
  if (!remotePath(path)) return new Response(null,{status:404});
  if (request.method!=="GET" && request.headers.get("origin")!==new URL(process.env.NEXTAUTH_URL!).origin)
    return new Response(null,{status:403});
  const body=Buffer.from(await request.arrayBuffer());
  if(body.length>4_000_000)return Response.json({error:"한 번에 전송할 첨부는 4MB까지 지원합니다."},{status:413});
  const events=path.startsWith("/api/live/events");
  try {
    if(request.method==="GET"&&path.split("?")[0]==="/api/service-screen/stream")
      return await callHostedScreenStream(email,path,request.signal);
    const result=await callHostedGateway(email,events?"/api/live":path,request.method,request.headers.get("content-type")||undefined,body);
    const wire=Buffer.from(result.body,"base64");
    const bytes=result.encoding==="gzip"?gunzipSync(wire,{maxOutputLength:128*1024*1024}):wire;
    if(events && result.status===200)return new Response("retry: 3000\nevent: snapshot\ndata: "+bytes.toString("utf8").replace(/\r?\n/g,"")+"\n\n",
      {headers:{"Content-Type":"text/event-stream","Cache-Control":"no-store"}});
    const headers=new Headers({"Content-Type":result.contentType,"Cache-Control":"no-store"});
    if(result.disposition)headers.set("Content-Disposition",result.disposition);
    if(path.split("?")[0]==="/api/service-screen")for(const name of remoteScreenHeaderNames){
      const value=result.screenHeaders?.[name];
      if(typeof value==="string")headers.set(name,value);
    }
    let offset=0;
    const stream=new ReadableStream<Uint8Array>({pull(controller){
      if(offset>=bytes.length){controller.close();return;}
      const end=Math.min(bytes.length,offset+65536);
      controller.enqueue(new Uint8Array(bytes.subarray(offset,end)));offset=end;
    }});
    return new Response([204,205,304].includes(result.status)?null:stream,{status:result.status,headers});
  } catch {
    return Response.json({error:process.env.AUTOSS_GATEWAY_RUNTIME==="server" ? "실행 서버에 응답이 없습니다. 잠시 후 다시 연결합니다." : "PC 원격 연결에 응답이 없습니다. PC에서 autoss와 연결 도구의 실행 상태를 확인하세요."},{status:503});
  }
}
export const GET=proxy;
export const POST=proxy;
export const PUT=proxy;
export const PATCH=proxy;
export const DELETE=proxy;
