import type {BrowserJob,BrowserRole} from './browser-bridge';
export type EgoBinding={url:string;recipient:string};
export type EgoInput={spaceId:number;action:'check'|'prepare'|'send'|'observe'|'finish';role?:BrowserRole;job?:BrowserJob;bindings:Partial<Record<BrowserRole,EgoBinding>>;allowClaim?:boolean};
export function egoScript(input:EgoInput,domSource:string){
 return `const input=${JSON.stringify(input)},domSource=${JSON.stringify(domSource)};
try {
 const entry=(await listTaskSpaces()).find(s=>s.id===input.spaceId);
 if(!entry)throw Error('연결한 ego 작업공간이 없습니다. 같은 작업공간의 대화를 다시 연결하세요.');
 if(entry.ownership==='agentDelegatedToUser'||(entry.ownership==='user'&&!input.allowClaim))throw Error('사용자가 ego 작업공간을 제어하고 있습니다. 자동으로 제어를 가져오지 않습니다.');
 const task=entry.ownership==='user'?await claimTaskSpace(input.spaceId):await taskSpace(input.spaceId);
 const find=async(url)=>{let matches=[];for(const p of await task.pages())if((await p.url()).split('#')[0]===url)matches.push(p);if(!matches.length){for(const tab of await task.tabs())if(tab.url?.split('#')[0]===url)matches.push(await task.adopt(tab.page));}if(matches.length!==1)throw Error('지정한 실제 대화 탭을 하나만 열어 주세요.');return matches[0];};
 if(input.action==='finish'){const keep=[];for(const p of await task.pages()){const url=(await p.url()).split('#')[0];if(Object.values(input.bindings).some(b=>b.url===url)||url.startsWith('http://127.0.0.1:39217/'))keep.push(p.label);}await task.finish({keep});console.log('AH_EGO_JSON '+JSON.stringify({finished:true}));}
 else {
 const inspect=async(role,job)=>{const binding=input.bindings[role];if(!binding||binding.recipient!==role)throw Error('실제 대화의 수신자를 먼저 연결하세요.');const p=await find(binding.url);await p.evaluate(domSource);
 if(role==='Instinct'&&job){const expandable=await p.evaluate(({role,url,id})=>{const s=globalThis.AgentHubBrowserDOM.inspect(document,location.href.split('#')[0],role,url);return s.rows.filter(row=>row.direction!=='unknown'&&row.body.includes(id)&&/^[A-Za-z0-9_:@.-]+$/.test(row.id)&&document.querySelector('#main [data-id="'+row.id+'"] [data-testid="caption-read-more-button"]')).map(row=>row.id).slice(-4);},{role,url:binding.url,id:job.id});for(const id of expandable){const before=await p.evaluate(({id,nonce})=>{const row=document.querySelector('#main [data-id="'+id+'"]'),copy=row?.querySelector('[data-pre-plain-text]'),button=row?.querySelector('[data-testid="caption-read-more-button"]');if(!copy?.textContent.includes(nonce)||!button)throw Error('같은 요청 번호의 실제 메시지만 펼칠 수 있습니다.');const length=copy.textContent.length;button.click();return length;},{id,nonce:job.id});await p.waitForFunction(({id,before})=>{const row=document.querySelector('#main [data-id="'+id+'"]');return !!row&&(!row.querySelector('[data-testid="caption-read-more-button"]')||(row.querySelector('[data-pre-plain-text]')?.textContent.length||0)>before);},{id,before},{timeout:5000});}}
 const state=await p.evaluate(({role,url,job})=>{const api=globalThis.AgentHubBrowserDOM,s=api.inspect(document,location.href.split('#')[0],role,url),found=job?api.observe(s,job):{};return{ready:true,url,draft:s.draft,draftMatches:job?api.normalize(s.draft)===api.normalize(job.body):false,sendReady:!!s.send,outgoing:found.outgoing&&{body:found.outgoing.body,messageId:found.outgoing.id,url},receipt:found.incoming&&{role,direction:'received',body:found.incoming.body,messageId:found.incoming.id,url}};},{role,url:binding.url,job});return{p,state};};
 if(input.action==='check'){const roles={};for(const role of Object.keys(input.bindings)){try{const {state}=await inspect(role);roles[role]={ready:true,detail:state.draft?'실제 대화 확인 · 기존 초안 보존':'실제 대화와 빈 입력칸 확인',url:state.url};}catch(e){roles[role]={ready:false,detail:e.message};}}console.log('AH_EGO_JSON '+JSON.stringify({roles}));}
 else {const job=input.job;if(!job||job.role!==input.role||job.target!==input.bindings[input.role]?.url)throw Error('요청의 수신자와 실제 대화가 다릅니다.');let {p,state}=await inspect(input.role,job);
 const editor=input.role==='Dot'?'[contenteditable="true"][role="textbox"][aria-label="메시지"]':'#main [data-testid="conversation-compose-box-input"][contenteditable="true"][aria-label="Instinct에 메시지를 입력하세요"]';
 if(input.action==='prepare'){if(state.draft)throw Error('기존 초안이 있어 전송을 보류했습니다. 초안을 덮어쓰지 않습니다.');await p.fill('loc=css:'+editor,job.body);state=(await inspect(input.role,job)).state;if(!state.draftMatches)throw Error('입력한 원문을 대조하지 못했습니다. 자동 전송하지 않습니다.');}
 if(input.action==='send'){if(!state.draftMatches||!state.sendReady)throw Error('전송 직전 원문과 보내기 버튼을 확인하지 못했습니다.');await p.click('loc=css:button[aria-label="보내기"]',{label:'send verified agent request'});state=(await inspect(input.role,job)).state;}
 console.log('AH_EGO_JSON '+JSON.stringify(state));}
 }
}catch(e){console.log('AH_EGO_JSON '+JSON.stringify({error:String(e.message||e).slice(0,500),code:e.code}));process.exitCode=1;}`;
}
