import { randomUUID } from "node:crypto";
import { allowedGoogleEmail, googleLoginReady } from "./hosted-access";
import { appendCloudEvent, cloudCapability, cloudContinuationPrompt, cloudId, cloudText, cloudWire, decideCloudJob, equalSecret, type CloudEvent, type CloudJob } from "./cloud-poke-protocol";
import { CloudRecordConflict, cloudPokeStorage, cloudRecordList, cloudRecordRead, cloudRecordWrite } from "./cloud-poke-storage";
import { hostedGatewayReady, callHostedGateway } from "./hosted-gateway";
import { gunzipSync } from 'node:zlib';

export function cloudPokeReady(email: string) {
  return googleLoginReady() && (process.env.AUTOSS_DEVICE_SECRET?.trim().length || 0) >= 32 &&
    (cloudPokeStorage() === "gateway" ? hostedGatewayReady(email) : Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim())) && allowedGoogleEmail(email) &&
    process.env.AUTOSS_POKE_OWNER?.trim().toLowerCase() === email.toLowerCase() &&
    Boolean(process.env.POKE_API_KEY?.trim()) && (process.env.AUTOSS_POKE_MCP_KEY?.trim().length || 0) >= 32;
}
export async function cloudPokeConnection(email: string) {
  return (await cloudRecordRead<{ at: string }>(email, "connection"))?.value;
}
export async function markCloudPokeConnection(email: string, providerUser: string) {
  if (!/^[a-zA-Z0-9_-]{10,100}$/.test(providerUser)) return;
  if (await cloudPokeConnection(email)) return;
  await cloudRecordWrite(email, "connection", { at: new Date().toISOString(), providerUser });
}
export async function readCloudJob(email: string, id: string) {
  if (!cloudId(id)) throw Error("Invalid request ID");
  const record = await cloudRecordRead<CloudJob>(email, id);
  return record ? { job: record.value, etag: record.etag } : undefined;
}
async function write(email: string, job: CloudJob, etag?: string) {
  return cloudRecordWrite(email, job.id, job, etag);
}
async function update(email: string, id: string, change: (job: CloudJob) => CloudJob) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await readCloudJob(email, id);
    if (!current) throw Error("요청을 찾을 수 없습니다.");
    const job = change(current.job);
    if (job === current.job) return job;
    try { await write(email, job, current.etag); return job; }
    catch (error) { if (!(error instanceof CloudRecordConflict) || attempt === 3) throw error; }
  }
  throw Error("동시에 기록을 갱신하고 있습니다. 다시 확인해 주세요.");
}
export async function listCloudJobs(email: string) {
  const result = await cloudRecordList(email);
  const ids = result.sort((a, b) => +new Date(b.uploadedAt) - +new Date(a.uploadedAt)).slice(0, 30).map(row => row.id);
  return (await Promise.all(ids.map(id => readCloudJob(email, id)))).flatMap(row => row ? [row.job] : []).sort((a, b) => b.created.localeCompare(a.created));
}
/** The initial private write reserves the UUID before sending. Neither retries nor restarts send it twice. */
export async function startCloudJob(email: string, input: { id: string; project: string; prompt: string; parent?: string; bus?: CloudJob["bus"] }) {
  if (!cloudPokeReady(email)) throw Error("Poke 서버 연결 설정이 필요합니다.");
  const project = cloudText(input.project, 160), prompt = cloudText(input.prompt, input.bus ? 60000 : input.parent ? 40000 : 12000);
  if(input.bus && (!cloudId(input.bus.sessionId)||input.bus.projectId!==project))throw Error("Invalid bus binding");
  const parent = input.parent ? (await readCloudJob(email, input.parent))?.job : undefined;
  if (input.parent && (!parent || parent.decision?.child !== input.id || parent.project !== project)) throw Error("후속 요청의 승인 기록을 확인하세요.");
  const existing = await readCloudJob(email, input.id);
  if (existing) {
    if (existing.job.prompt !== prompt || existing.job.project !== project || existing.job.parent !== input.parent || JSON.stringify(existing.job.bus)!==JSON.stringify(input.bus)) throw Error("Request ID conflict");
    return existing.job;
  }
  const count = await cloudRecordList(email);
  if (count.length >= 1000) throw Error("서버 보관 한도에 도달했습니다. 기록을 내보낸 뒤 정리해 주세요.");
  const now = new Date().toISOString();
  const job: CloudJob = { id: input.id, project, prompt, originPrompt: parent?.originPrompt || parent?.prompt || prompt,
    created: now, updated: now, state: "sending", events: [], ...(input.bus?{bus:input.bus}:{}), ...(input.parent ? { parent: input.parent } : {}) };
  try { await write(email, job); }
  catch (error) {
    // A competing writer may have reserved the ID. Reading it is safe; sending again is not.
    const winner = await readCloudJob(email, input.id);
    if (winner && winner.job.prompt === prompt && winner.job.project === project && winner.job.parent === input.parent && JSON.stringify(winner.job.bus)===JSON.stringify(input.bus)) return winner.job;
    throw error;
  }
  let state: CloudJob["state"] = "uncertain", issue = "전달 결과를 확인하지 못했습니다. 자동 재전송하지 않습니다.";
  try {
    if(job.bus){
      const check=await callHostedGateway(email,'/api/poke-bus-authorization','POST','application/json',
        Buffer.from(JSON.stringify({id:job.id,...job.bus,prompt:job.prompt})));
      const bytes=Buffer.from(check.body,'base64');
      const allowed=check.status===200&&JSON.parse((check.encoding==='gzip'?gunzipSync(bytes):bytes).toString()).allowed===true;
      if(!allowed)return update(email,job.id,current=>({...current,state:'failed',issue:'작업이 중지됐거나 실행 권한이 끝나 발송하지 않았습니다.',updated:new Date().toISOString()}));
    }
    const response = await fetch("https://poke.com/api/v1/inbound/api-message", { method: "POST",
      headers: { Authorization: "Bearer " + process.env.POKE_API_KEY!.trim(), "Content-Type": "application/json" },
      body: JSON.stringify({ message: cloudWire(email, job) }), cache: "no-store", signal: AbortSignal.timeout(15000) });
    const accepted = response.ok && (await response.json().catch(() => null))?.success === true;
    if (accepted) { state = "waiting"; issue = ""; }
    else if ([401, 403, 429].includes(response.status)) {
      state = "failed"; issue = response.status === 429 ? "Poke 사용량 제한입니다. 자동 재전송하지 않습니다." : "Poke 키 또는 권한을 확인하세요.";
    }
  } catch { /* Preserve uncertain delivery instead of duplicating a possibly accepted request. */ }
  return update(email, job.id, current => current.state !== "sending" ? current :
    { ...current, state, issue: issue || undefined, updated: new Date().toISOString() });
}
export async function receiveCloudResult(email: string, id: string, capability: string, event: CloudEvent) {
  if (!cloudId(id) || !equalSecret(capability, cloudCapability(email, id))) throw Error("Invalid request capability");
  return update(email, id, current => appendCloudEvent(current, event));
}
export async function answerCloudJob(email: string, id: string, text: string, decisionId: string) {
  const parent = await update(email, id, job => { if(job.bus)throw Error("프로젝트 대화의 승인 화면에서 답해 주세요."); return decideCloudJob(job, text, decisionId, randomUUID(), new Date().toISOString()); });
  return startCloudJob(email, { id: parent.decision!.child, project: parent.project, parent: parent.id,
    prompt: cloudContinuationPrompt(parent) });
}
