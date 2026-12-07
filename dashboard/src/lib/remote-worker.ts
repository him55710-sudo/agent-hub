import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { request as httpRequest } from "node:http";
import { writeTeamJson } from "./team-feed";
import { remoteId, remotePath, remoteError, remoteScreenHeaderNames, type RemoteCommand, type RemoteResult, type RemoteScreenHeaders } from "./remote-protocol";
import { gatewayConfig, pcGatewayStatus, startPcGateway } from "./pc-gateway";

type Link = { origin: string; token: string; device: string };
type State = { polling: boolean; running: Set<string>; mutating?: boolean; timer?: NodeJS.Timeout; at?: number; issue?: string };
const registry = globalThis as typeof globalThis & { autossRemoteWorkers?: Map<string, State> };
const links = (dir: string): Link | undefined => {
  try { return JSON.parse(readFileSync(join(dir, "remote-link.json"), "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
};
function state(dir: string) {
  const workers = registry.autossRemoteWorkers ??= new Map();
  if (!workers.has(dir)) workers.set(dir, { polling: false, running: new Set() });
  return workers.get(dir)!;
}
export function remoteLinkStatus(dir: string) {
  const direct=pcGatewayStatus(dir);
  if(direct)return direct;
  const link = links(dir), current = state(dir);
  return { configured: Boolean(link), origin: link?.origin, at: current.at, issue: current.issue, busy: current.running.size > 0 };
}
export function configureRemoteLink(dir: string, input: { action?: string; origin?: unknown; token?: unknown; device?: unknown }) {
  if (input.action === "disconnect") {
    writeTeamJson(dir, "remote-link.json", null);
    return remoteLinkStatus(dir);
  }
  const origin = typeof input.origin === "string" ? new URL(input.origin) : undefined;
  if (!origin || origin.protocol !== "https:" || !/^[a-z0-9-]+\.vercel\.app$/.test(origin.hostname) ||
      origin.username || origin.password || origin.port || origin.pathname !== "/" || origin.search || origin.hash ||
      typeof input.token !== "string" || input.token.length > 2048 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(input.token) ||
      !remoteId(input.device)) throw Error("공개 사이트에서 발급한 PC 연결 정보를 확인하세요.");
  writeTeamJson(dir, "remote-link.json", { origin: origin.origin, token: input.token, device: input.device });
  startRemoteWorker(dir);
  void poll(dir);
  return remoteLinkStatus(dir);
}
export async function connectRemoteCode(dir: string, input: {code?:unknown;origin?:unknown;action?:string;token?:unknown;device?:unknown}) {
  if (!input.code) return configureRemoteLink(dir,input);
  if (typeof input.code !== "string" || !/^[a-f0-9]{18}$/.test(input.code.trim())) throw Error("PC 연결 코드를 확인하세요.");
  const origin = new URL(typeof input.origin === "string" ? input.origin : "https://autoss-kirio.vercel.app");
  if (origin.protocol !== "https:" || !/^[a-z0-9-]+\.vercel\.app$/.test(origin.hostname) ||
    origin.username || origin.password || origin.port || origin.pathname !== "/" || origin.search || origin.hash) throw Error("서비스 주소를 확인하세요.");
  const response = await fetch(origin.origin+"/api/hosted/exchange",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:input.code.trim()}),
    redirect:"error",signal:AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error("연결 코드가 만료되었거나 이미 사용됐습니다.");
  return configureRemoteLink(dir,await response.json());
}
export async function executeRemoteCommand(dir: string, command: RemoteCommand): Promise<RemoteResult> {
  const folder = join(dir, "remote-requests");
  const filename = command.id + ".json", recordPath = join(folder, filename);
  const mutation = command.method !== "GET";
  if (mutation) {
    mkdirSync(folder, { recursive: true });
    try {
    const previous = JSON.parse(readFileSync(recordPath, "utf8"));
    if (previous.result) return previous.result;
    return remoteError(command.id, "앞선 실행 결과를 확인해야 합니다. 작업 기록을 확인해 주세요.", 409);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  // An exclusive durable reservation prevents replay after a crash or overlapping polls.
    writeFileSync(recordPath, JSON.stringify({ id: command.id, method: command.method, path: command.path, at: Date.now(), state: "executing" }), { flag: "wx", flush: true });
  }
  let result: RemoteResult;
  if (command.expires < Date.now()) result = remoteError(command.id, "전달 시간이 만료되어 실행하지 않았습니다. 다시 요청하세요.", 408);
  else {
    try {
      const localOrigin = "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT || "39217");
      // This server outlives the Next request that started it. Use an independent
      // loopback HTTP client so Next's request-scoped fetch cache cannot retain it.
      const response = await new Promise<{status:number;contentType:string;disposition?:string;screenHeaders?:RemoteScreenHeaders;body:Buffer}>((resolve,reject)=>{
        const payload=command.method==="GET"?undefined:Buffer.from(command.body,"base64");
        const headers:Record<string,string>={Origin:localOrigin,"X-Autoss-Remote-Request":command.id,"Cache-Control":"no-cache"};
        if(command.contentType)headers["Content-Type"]=command.contentType;
        if(payload)headers["Content-Length"]=String(payload.length);
        const target=new URL(command.path,localOrigin);
        const request=httpRequest(target,{method:command.method,headers,agent:false},reply=>{
          const chunks:Buffer[]=[];let size=0;
          reply.on("data",chunk=>{size+=chunk.length;if(size>128*1024*1024){request.destroy(Error("PC response exceeds transport limit"));return;}chunks.push(Buffer.from(chunk));});
          reply.once("error",reject);
          reply.once("end",()=>{
            const screenHeaders:RemoteScreenHeaders|undefined=target.pathname==="/api/service-screen"?{}:undefined;
            if(screenHeaders)for(const name of remoteScreenHeaderNames){
              const value=reply.headers[name];
              if(typeof value==="string")screenHeaders[name]=value;
            }
            resolve({status:reply.statusCode||502,contentType:reply.headers["content-type"]||"application/octet-stream",
              disposition:reply.headers["content-disposition"],screenHeaders,body:Buffer.concat(chunks)});
          });
        });
        request.setTimeout(40000,()=>request.destroy(Error("PC response timed out")));
        request.once("error",reject);
        request.end(payload);
      });
      const body = response.body;
      const encoded = gzipSync(body);
      result = encoded.length > 128*1024*1024 ? remoteError(command.id, "결과 파일이 전송 한도를 초과합니다.", 413) : {
        id: command.id, status: response.status, contentType: response.contentType,
        disposition: response.disposition, screenHeaders: response.screenHeaders, body: encoded.toString("base64"), encoding: "gzip",
      };
    } catch { result = remoteError(command.id, mutation ? "PC 처리 결과를 확인하지 못했습니다. 중복 요청 전에 작업 기록을 확인해 주세요." : "PC 기록 조회가 지연되고 있습니다. 잠시 후 자동으로 다시 불러옵니다.", 504); }
  }
  if (mutation) writeTeamJson(folder, filename, { id: command.id, method: command.method, path: command.path, at: Date.now(), state: "completed", result });
  return result;
}
async function deliver(dir: string, link: Link, command: RemoteCommand) {
  const current = state(dir);
  if (current.running.has(command.id)) return;
  current.running.add(command.id);
  try {
    const result = await executeRemoteCommand(dir, command);
    if (links(dir)?.token !== link.token) return;
    const response = await fetch(link.origin + "/api/hosted/device", {
      method: "POST", headers: { Authorization: "Bearer " + link.token, "Content-Type": "application/json" },
      body: JSON.stringify(result), redirect: "error", signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw Error("결과 전달을 재시도하고 있습니다.");
  } catch (error) { current.issue = error instanceof Error ? error.message : "연결 재시도 중"; }
  finally { current.running.delete(command.id); }
}
async function poll(dir: string) {
  const current = state(dir), link = links(dir);
  if (!link || current.polling) return;
  current.polling = true;
  try {
    const response = await fetch(link.origin + "/api/hosted/device", {
      headers: { Authorization: "Bearer " + link.token }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw Error(response.status === 401 ? "PC 연결이 만료되거나 해제됐습니다. 공개 사이트에서 다시 연결하세요." : "공개 사이트에 다시 연결하고 있습니다.");
    const { commands } = await response.json();
    if (links(dir)?.token !== link.token || !Array.isArray(commands)) return;
    current.at = Date.now(); current.issue = undefined;
    // GETs are independent. State-changing calls retain the mailbox's creation order.
    const valid = commands.filter((c: RemoteCommand) => remoteId(c.id) && c.device === link.device && remotePath(c.path) &&
      ["GET","POST","PUT","PATCH","DELETE"].includes(c.method) && typeof c.body === "string" && c.body.length < 2_100_000 &&
      Number.isFinite(c.expires) && Number.isFinite(c.created)).sort((a: RemoteCommand,b: RemoteCommand) => a.created - b.created);
    const reads = valid.filter((c: RemoteCommand) => c.method === "GET").slice(0, Math.max(0,12-current.running.size));
    for (const command of reads) void deliver(dir,link,command);
    const write = valid.find((c: RemoteCommand) => c.method !== "GET");
    if (write && !current.mutating) {
      current.mutating = true;
      void deliver(dir,link,write).finally(() => { current.mutating = false; });
    }
  } catch (error) { current.issue = error instanceof Error ? error.message : "PC 연결 확인 중"; }
  finally { current.polling = false; }
}
export function startRemoteWorker(dir: string) {
  if(gatewayConfig(dir)){startPcGateway(dir);return;}
  const current = state(dir);
  if (current.timer) return;
  current.timer = setInterval(() => void poll(dir).catch(() => { current.issue = "PC 연결 확인 중"; }), 4000);
  current.timer.unref();
  void poll(dir).catch(() => { current.issue = "PC 연결 확인 중"; });
}
