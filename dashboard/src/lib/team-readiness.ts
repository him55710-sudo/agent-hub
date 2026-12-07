import type {ActiveRole} from './operating-guide';
import type {ServiceSetup} from './service-setup';

export function teamConnectionIssue(roles:ActiveRole[],agents:ServiceSetup[],transports:Partial<Record<ActiveRole,{state:string}>>){
 const issues=roles.flatMap(role=>{
  const agent=agents.find(agent=>agent.role===role),state=transports[role]?.state;
  if(!agent||agent.state==='unconfigured'||state==='unconfigured')return [role+' · 서비스 로그인 연결 필요'];
  if(agent.state==='paused'||state==='paused')return [role+' · 서비스 설정에서 전달 재개 필요'];
  if(agent.state==='limited'||state==='limited')return [role+' · 사용량 제한 확인'];
  return [];
 });
 return issues.length?issues.join('\n'):undefined;
}
