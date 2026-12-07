import { randomUUID } from "node:crypto";
import { gatewaySignature } from "./gateway-auth";
import type { RemoteResult } from "./remote-protocol";
export function hostedGatewayReady(email:string) {
  return Boolean(process.env.AUTOSS_GATEWAY_URL && /^[a-f0-9]{64}$/.test(process.env.AUTOSS_GATEWAY_KEY || "") &&
    process.env.AUTOSS_GATEWAY_OWNER?.trim().toLowerCase()===email.toLowerCase());
}
export function gatewayEndpoint(value:string,expectedHost?:string) {
  const url=new URL(value);
  if(url.protocol!=="https:" || url.username || url.password || url.port || url.pathname!=="/" || url.search || url.hash ||
    !(url.hostname.endsWith(".devtunnels.ms") || (expectedHost && url.hostname===expectedHost.toLowerCase())))
    throw Error("실행 서버의 HTTPS 연결 주소를 확인하세요.");
  return url;
}
async function gatewayFetch(path:string,body:Uint8Array,signal?:AbortSignal) {
  const url=gatewayEndpoint(process.env.AUTOSS_GATEWAY_URL!,process.env.AUTOSS_GATEWAY_HOST);
  url.pathname=path;url.search="";
  const time=String(Date.now()), nonce=randomUUID();
  return fetch(url,{method:"POST",headers:{"Content-Type":"application/json","X-Autoss-Time":time,
    "X-Autoss-Nonce":nonce,"X-Autoss-Signature":gatewaySignature(process.env.AUTOSS_GATEWAY_KEY!,time,nonce,body),
    "X-Tunnel-Skip-AntiPhishing-Page":"true"},body:Buffer.from(body),redirect:"error",cache:"no-store",
    signal:signal?AbortSignal.any([signal,AbortSignal.timeout(50000)]):AbortSignal.timeout(50000)});
}
export async function callHostedScreenStream(email:string,path:string,signal:AbortSignal){
  if(!hostedGatewayReady(email))return new Response(null,{status:403});
  const now=Date.now();
  const command={id:randomUUID(),device:"direct",path,method:"GET",body:"",created:now,expires:now+30000};
  const response=await gatewayFetch("/screen-stream",Buffer.from(JSON.stringify(command)),signal);
  if(!response.ok||response.headers.get("Content-Type")?.split(";")[0]!=="application/x-ndjson"){
    await response.body?.cancel();
    return new Response(null,{status:response.ok?502:response.status});
  }
  return new Response(response.body,{headers:{
    "Content-Type":"application/x-ndjson","Cache-Control":"no-store, no-transform","X-Accel-Buffering":"no",
  }});
}
export async function hostedGatewayStatus(email:string) {
  const runtime=process.env.AUTOSS_GATEWAY_RUNTIME==="server"?"server":"pc";
  if(!hostedGatewayReady(email))return {paired:false,online:false,direct:true,runtime};
  try {
    const response=await gatewayFetch("/health",new Uint8Array());
    const health=response.ok?await response.json():undefined;
    // Never advertise independence from the PC based only on a dashboard setting.
    const online=response.ok && health?.online===true && (runtime!=="server"||health?.runtime==="server");
    return {paired:true,online,direct:true,runtime};
  }
  catch{return {paired:true,online:false,direct:true,runtime,issue:"실행 서버 연결을 복구하고 있습니다."};}
}
export async function callHostedGateway(email:string,path:string,method:string,contentType:string|undefined,body:Buffer) {
  if(!hostedGatewayReady(email))throw Error("이 Google 계정의 실행 서버 연결을 확인하세요.");
  const created=Date.now(),command={id:randomUUID(),device:"direct",path,method,contentType,body:body.toString("base64"),
    created,expires:created+60000};
  const response=await gatewayFetch("/rpc",Buffer.from(JSON.stringify(command)));
  if(!response.ok)throw Error("실행 서버에 연결하지 못했습니다. autoss 실행 상태를 확인하세요.");
  return await response.json() as RemoteResult;
}
