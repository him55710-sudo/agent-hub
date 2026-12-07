import { createServer, request as httpRequest } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, readFileSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { validGatewaySignature } from "./gateway-auth";
import { remoteId, remotePath, remoteError, type RemoteCommand } from "./remote-protocol";
import { executeRemoteCommand } from "./remote-worker";
import {readHostCredential} from "./host-credentials";

type Config = { key: string; tunnelId?: string; origin: string; runtime?: "server" };
type Gateway = { started: boolean; busy: number; mutating:number; issue?: string; child?: ChildProcess; at?: number };
const registry=globalThis as typeof globalThis & {autossPcGateway?:Gateway};
export function tunnelAuthenticationIssue(output: string) {
  if (/expected one or more of\s*\[host\]/i.test(output))
    return "현재 Microsoft 계정에 이 터널을 호스팅할 권한이 없습니다. 터널 소유자 계정 또는 host 권한을 확인하세요.";
  if (/token.{0,30}expired|not logged in|please (?:sign in|log ?in)/i.test(output))
    return "Microsoft 원격 연결의 로그인 세션을 갱신해야 합니다.";
}

export function gatewayConfig(dir:string):Config | undefined {
  if(process.env.AGENT_HUB_EXECUTION_HOST==="server")return {
    key:readHostCredential("gateway-key")||"",origin:process.env.AUTOSS_PUBLIC_ORIGIN||"",runtime:"server",
  };
  try { return JSON.parse(readFileSync(join(dir,"remote-gateway.json"),"utf8")); }
  catch(error) {if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
}
export function pcGatewayStatus(dir:string) {
  const config=gatewayConfig(dir), current=registry.autossPcGateway;
  return config ? {configured:/^[a-f0-9]{64}$/.test(config.key),direct:true,runtime:config.runtime||"pc",origin:config.origin,busy:Boolean(current?.mutating),at:current?.at,issue:current?.issue} : undefined;
}
export function startPcGateway(dir:string) {
  const config=gatewayConfig(dir);
  if (!config || !/^[a-f0-9]{64}$/.test(config.key) || (config.runtime!=="server" && !/^[\w.-]+$/.test(config.tunnelId||"")) || registry.autossPcGateway?.started) return;
  const state:Gateway=registry.autossPcGateway={started:true,busy:0,mutating:0};
  const nonces=new Map<string,number>();
  const server=createServer(async(request,response)=>{
    const chunks:Buffer[]=[];let size=0;
    try {
      for await(const chunk of request) {
        size+=chunk.length;
        if(size>8*1024*1024){response.writeHead(413);response.end();return;}
        chunks.push(Buffer.from(chunk));
      }
      const body=Buffer.concat(chunks), time=String(request.headers["x-autoss-time"]||"");
      const nonce=String(request.headers["x-autoss-nonce"]||""), signature=String(request.headers["x-autoss-signature"]||"");
      for(const [id,expires] of nonces)if(Date.now()>expires)nonces.delete(id);
      if(!validGatewaySignature(config.key,time,nonce,signature,body) || nonces.has(nonce)){
        response.writeHead(401);response.end();return;
      }
      nonces.set(nonce,Number(time)+60000);state.at=Date.now();
      response.setHeader("Content-Type","application/json");
      response.setHeader("Cache-Control","no-store");
      if(request.url==="/health" && request.method==="POST") {response.end(JSON.stringify({online:true,busy:state.mutating>0,runtime:config.runtime||"pc"}));return;}
      if(!["/rpc","/screen-stream"].includes(request.url||"") || request.method!=="POST"){response.writeHead(404);response.end();return;}
      const command=JSON.parse(body.toString("utf8")) as RemoteCommand;
      if(!remoteId(command.id)||!remotePath(command.path)||!["GET","POST","PUT","PATCH","DELETE"].includes(command.method) ||
        typeof command.body!=="string" || !Number.isFinite(command.expires) || command.expires>Date.now()+120000){
        response.writeHead(400);response.end();return;
      }
      if(request.url==="/screen-stream"){
        if(command.method!=="GET"||command.body!==""||command.expires<=Date.now()||
          command.path.split("?")[0]!=="/api/service-screen/stream"){
          response.writeHead(400);response.end();return;
        }
        const origin="http://127.0.0.1:"+(process.env.AGENT_HUB_LOCAL_PORT||"39217");
        const local=httpRequest(new URL(command.path,origin),{agent:false,headers:{Origin:origin}},reply=>{
          if(reply.statusCode!==200||reply.headers["content-type"]?.split(";")[0]!=="application/x-ndjson"){
            reply.resume();response.writeHead(reply.statusCode===200?502:reply.statusCode||502);response.end();return;
          }
          response.writeHead(200,{"Content-Type":"application/x-ndjson","Cache-Control":"no-store, no-transform","X-Accel-Buffering":"no"});
          response.flushHeaders();
          reply.once("error",()=>response.destroy());
          reply.pipe(response);
        });
        local.setTimeout(28000,()=>local.destroy());
        response.once("close",()=>local.destroy());
        local.once("error",()=>{if(!response.headersSent)response.writeHead(502);response.end();});
        local.end();
        return;
      }
      state.busy++;
      if(command.method!=="GET")state.mutating++;
      try { response.end(JSON.stringify(await executeRemoteCommand(dir,command))); }
      catch { response.end(JSON.stringify(remoteError(command.id,"실행 서버의 처리 상태를 확인해 주세요.",500))); }
      finally {state.busy--;if(command.method!=="GET")state.mutating--;}
    } catch {if(!response.headersSent)response.writeHead(400);response.end();}
  });
  server.on("error",()=>{state.issue="실행 서버 연결 포트를 확인하세요.";});
  server.listen(39218,"127.0.0.1",()=>{
    process.once("exit",()=>{state.child?.kill();server.close();});
    if(config.runtime==="server")return;
    const host=()=>{
      const executable=join(process.env.LOCALAPPDATA || "", "Agent Hub","runtime","devtunnel.exe");
      const child=spawn(executable,["host",config.tunnelId!],{windowsHide:true,stdio:["ignore","pipe","pipe"]});
      state.child=child;
      const path=join(dir,"gateway-tunnel.log");
      let output="", failure: string | undefined;
      const track=(value:Buffer)=>{
        try {
          if ((statSync(path,{throwIfNoEntry:false})?.size ?? 0) >= 1024 * 1024) renameSync(path,path+".1");
          appendFileSync(path,value);
        } catch { /* The gateway can still work without a log file. */ }
        output=(output+value.toString()).slice(-4096);
        failure=tunnelAuthenticationIssue(output) || failure;
        if (failure) state.issue=failure;
        else if (output.includes("Ready to accept")) state.issue=undefined;
      };
      child.stdout?.on("data",track);
      child.stderr?.on("data",track);
      child.once("error",()=>{failure=state.issue="Microsoft 원격 연결 도구를 확인하세요.";});
      child.once("close",()=>{
        state.issue=failure || "PC 원격 연결 복구 중";
        setTimeout(host,failure?60000:5000).unref();
      });
    };
    host();
  });
}
