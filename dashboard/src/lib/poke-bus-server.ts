import {cloudPokeConnection,cloudPokeReady,readCloudJob,startCloudJob} from './cloud-poke-store';
import {cloudId} from './cloud-poke-protocol';
import {validPokeBridge} from './poke-bus-http';
export async function pokeBusRequest(request:Request){
  if(Number(request.headers.get('content-length'))>256000)return new Response(null,{status:413});
  const bytes=new Uint8Array(await request.arrayBuffer());
  if(bytes.byteLength>256000)return new Response(null,{status:413});
  const email=process.env.AUTOSS_POKE_OWNER?.trim().toLowerCase()||'';
  if(!validPokeBridge(request,bytes,process.env.AUTOSS_GATEWAY_KEY||'')||email!==process.env.AUTOSS_GATEWAY_OWNER?.trim().toLowerCase())return new Response(null,{status:401});
  try{
    const input=JSON.parse(new TextDecoder().decode(bytes));
    const ready=cloudPokeReady(email),connected=ready?Boolean(await cloudPokeConnection(email)):false;
    if(input.action==='status')return Response.json({ready,connected},{headers:{'Cache-Control':'no-store'}});
    if(!cloudId(input.id)||!cloudId(input.sessionId)||typeof input.projectId!=='string'||!(/^[\w.-]{1,120}$/.test(input.projectId)))throw Error('Invalid project request');
    if(!ready||!connected)return Response.json({error:'Poke MCP 연결 확인이 필요합니다.'},{status:409});
    const binding={sessionId:input.sessionId,projectId:input.projectId},existing=await readCloudJob(email,input.id);
    if(existing&&(existing.job.bus?.sessionId!==binding.sessionId||existing.job.bus?.projectId!==binding.projectId))throw Error('Request binding conflict');
    if(input.action==='observe')return Response.json({job:existing?.job},{headers:{'Cache-Control':'no-store'}});
    if(input.action!=='submit'||typeof input.prompt!=='string')throw Error('Invalid operation');
    return Response.json({job:await startCloudJob(email,{id:input.id,project:input.projectId,prompt:input.prompt,bus:binding})},{headers:{'Cache-Control':'no-store'}});
  }catch{return Response.json({error:'프로젝트 요청과 회신 연결을 확인하세요.'},{status:409});}
}
