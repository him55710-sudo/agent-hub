import {setTimeout as delay} from "node:timers/promises";
import {createHash} from "node:crypto";
import {getConfig} from "@/lib/env";
import {members} from "@/lib/kirio";
import {captureServiceScreen} from "@/lib/service-screen";

export const dynamic="force-dynamic";
export const runtime="nodejs";
const encoder=new TextEncoder();
const native=(role:string)=>["Cue","Pickle","Vooy"].includes(role);
const MAX_FRAME=2_400_000;
let viewers=0;

export function GET(request:Request){
  const dir=getConfig().localDir;
  if(!dir)return new Response(null,{status:404});
  const params=new URL(request.url).searchParams;
  const roles=Array.from(new Set(params.getAll("role")))
    .filter(role=>members.includes(role as (typeof members)[number]));
  if(!roles.length)return new Response(null,{status:400});
  if(viewers>=3)return new Response(null,{status:429});
  viewers++;
  const stream=new TransformStream<Uint8Array,Uint8Array>();
  const writer=stream.writable.getWriter();
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(24_000)]);
  const emit=(packet:object)=>writer.write(encoder.encode(JSON.stringify(packet)+"\n"));
  const fingerprints=new Map<string,string>();
  for(const entry of params.getAll("have")){
    const [role,fingerprint]=entry.split(":");
    if(roles.includes(role)&&/^[a-f0-9]{40}$/.test(fingerprint))fingerprints.set(role,fingerprint);
  }
  async function capture(group:string[],wait:number){
    for(let index=0;group.length&&!signal.aborted;index=(index+1)%group.length){
      const role=group[index];
      const message=await captureServiceScreen(dir!,role).then(frame=>{
        if(frame.image.length>MAX_FRAME)return {type:"issue",role,message:"화면 크기가 실시간 전송 한도를 넘었습니다."};
        const fingerprint=createHash("sha1").update(frame.image).digest("hex"),same=fingerprints.get(role)===fingerprint;
        fingerprints.set(role,fingerprint);
        return {type:"frame",role,at:frame.at,source:frame.source,id:frame.inputId,fingerprint,
          image:same?undefined:frame.image.toString("base64")};
      },
        error=>({type:"issue",role,message:(error as Error).message}));
      if(signal.aborted)return;
      await emit(message);
      await delay(wait,undefined,{signal});
    }
  }
  const cleanup=()=>{void writer.abort().catch(()=>{});};
  signal.addEventListener("abort",cleanup,{once:true});
  void (async()=>{
    try{
      await emit({type:"ready"});
      await Promise.all([capture(roles.filter(native),900),capture(roles.filter(role=>!native(role)),1650)]);
    }catch{}finally{
      signal.removeEventListener("abort",cleanup);
      viewers--;
      try{await writer.close();}catch{}
    }
  })();
  return new Response(stream.readable,{headers:{
    "Content-Type":"application/x-ndjson","Cache-Control":"no-store, no-transform","X-Accel-Buffering":"no",
  }});
}
