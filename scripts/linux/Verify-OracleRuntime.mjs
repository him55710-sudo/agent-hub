import {uptime} from 'node:os';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readContinuity} from './Get-HubContinuity.mjs';

const roles = ['Cue','Pickle','Vooy','Dot','Instinct','Poke'];
const uuid = value => typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);
// The local receipt API exposes the Hub's already-validated provider receipts.
// This is an acceptance check, not a second parser or a synthetic conversation.
export function assessRuntime({health, session, messages=[]}, host) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({name,ok:!!ok,detail});
  add('destination', host.platform === 'linux' && host.arch === 'arm64', 'Run on the destination ARM64 VM.');
  add('engine', health?.ok && health.engine?.state === 'running', 'Local project engine must be running.');
  add('telegram', health?.telegram?.enabled && health.telegram.groupBound && !health.telegram.needsAttention,
    'The original owner bot and group must be bound without a transport issue.');
  for (const role of roles) add('route:'+role, health?.transports?.[role]?.state === 'ready', 'Actual route health: '+role);
  add('fresh-session', session && Date.parse(session.at) >= host.bootAt && session.coordination?.flow === 'gather' &&
    roles.every(role=>session.participants?.includes(role)), 'Use a new six-member team request after this VM boot.');
  const scoped = messages.filter(m=>m.sessionId===session?.id && m.projectId===session?.projectId);
  const root = scoped.find(m=>m.from==='owner' && m.to==='Cue' && m.taskId===m.id);
  const validReceipt = m => m.delivery==='received' && m.work==='done' && uuid(m.id) &&
    m.receipt?.agent===m.to && m.receipt.requestId===m.id && m.receipt.providerMessageId &&
    typeof m.receipt.raw==='string' && !!m.receipt.raw &&
    Date.parse(m.receipt.at)>=Date.parse(session.at) && m.receipt.transport!=='native-desktop';
  for (const role of roles) add('reply:'+role, scoped.some(m=>m.to===role && validReceipt(m)),
    'A matching, completed provider reply is required for '+role+'.');
  add('delegation', root && roles.filter(r=>r!=='Cue').every(role=>scoped.some(m=>
    m.from==='Cue' && m.to===role && m.parentTaskId===root.id && m.type==='DELEGATE')),
    'Cue must actually assign all five peer tasks.');
  add('final', root?.work==='done' && !!root.answer?.trim() && scoped.some(m=>m.to==='Cue' &&
    m.taskId===root.id && m.control?.kind==='team-results' && m.continuation?.waiting?.length===0 && validReceipt(m)),
    'Cue must receive the gathered results and produce a real final artifact.');
  return {runtimeAcceptancePassed:checks.every(c=>c.ok), checks,
    pcIndependentExecutionVerified:false,
    remainingAcceptance:['Stop the PC worker and watchdog; keep the VM as the only sender.',
      'Repeat one real Telegram group request with the PC worker and PC tunnel stopped.',
      'Inspect the actual final content, then repeat after a VM reboot.']};
}
export async function inspectRuntime(sessionId, {port=39217, request=fetch, state='/var/lib/agent-hub'}={}) {
  if (!uuid(sessionId) || !Number.isInteger(port) || port<1024 || port>65533) throw Error('Use an exact new session UUID and local Hub port.');
  const origin='http://127.0.0.1:'+port;
  const read=async path=>{
    const response=await request(origin+path,{headers:{Origin:origin},redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error('Local acceptance API HTTP '+response.status);
    return response.json();
  };
  const [health,receipt]=await Promise.all([read('/api/operations-health'),read('/api/agent-messages?session='+sessionId+'&view=receipt')]);
  const session=receipt.sessions?.find(s=>s.id===sessionId);
  return {...assessRuntime({health,session,messages:receipt.messages},
    {platform:process.platform,arch:process.arch,bootAt:Date.now()-uptime()*1000}),
    continuity:readContinuity(state)};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    if(process.argv.length!==3)throw Error('Usage: node Verify-OracleRuntime.mjs NEW_TEAM_SESSION_UUID');
    const report=await inspectRuntime(process.argv[2]);console.log(JSON.stringify(report,null,2));
    process.exitCode=report.runtimeAcceptancePassed?0:1;
  }catch(error){console.error(error.message);process.exitCode=1;}
}
