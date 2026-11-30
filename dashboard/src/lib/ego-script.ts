import type {BrowserJob,BrowserRole} from './browser-bridge';
import {dotRenderedLinkPattern} from './dot-outgoing';
export type EgoBinding={url:string;recipient:string};
export type EgoInput={spaceId:number;spaceName?:string;action:'check'|'prepare'|'send'|'observe'|'retry-failed'|'finish'|'preview'|'poke-ready'|'poke-replies'|'draft-read'|'draft-park'|'draft-restore';role?:BrowserRole;job?:BrowserJob;bindings:Partial<Record<BrowserRole,EgoBinding>>;allowClaim?:boolean;screenshotPath?:string;previewUrl?:string;existingOnly?:boolean;instinctContact?:string;restoreInstinct?:boolean;manualControl?:boolean;expectedDraft?:string};
export function egoScript(input:EgoInput,domSource:string,resultFile?:string){
 const outgoingLinkPattern = input.job?.role === 'Dot' ? dotRenderedLinkPattern(input.job.body) : undefined;
 const resultWriter = resultFile
   ? 'const {writeFileSync}=await import("node:fs");const publish=result=>writeFileSync(' + JSON.stringify(resultFile) + ',JSON.stringify(result),{flag:"wx"});'
   : "const publish=result=>console.log('AH_EGO_JSON '+JSON.stringify(result));";
 return `const input=${JSON.stringify(input)},domSource=${JSON.stringify(domSource)},outgoingLinkPattern=${JSON.stringify(outgoingLinkPattern)};
${resultWriter}
try {
 const spaces=await listTaskSpaces();
 const candidates=spaces.filter(s=>input.spaceName && s.name===input.spaceName);
 const entry=input.spaceName?(candidates.length===1?candidates[0]:undefined):spaces.find(s=>s.id===input.spaceId);
 if(!entry)throw Error('연결한 ego 작업공간이 없습니다. 같은 작업공간의 대화를 다시 연결하세요.');
 if(entry.ownership==='agentDelegatedToUser'||(entry.ownership==='user'&&!input.allowClaim))throw Error('사용자가 ego 작업공간을 제어하고 있습니다. 자동으로 제어를 가져오지 않습니다.');
 const task=entry.ownership==='user'?await claimTaskSpace(entry.id):await taskSpace(entry.id);
 const instinctRoot='https://web.whatsapp.com/';
 const contactPrefix=instinctRoot+'send?phone=';
 const instinctContact=typeof input.instinctContact==='string' && input.instinctContact.startsWith(contactPrefix) &&
   /^[1-9][0-9]{6,14}$/.test(input.instinctContact.slice(contactPrefix.length))?input.instinctContact:undefined;
 const matchesAddress=(url,actual)=>!!actual && (url===actual.split('#')[0] || (url===instinctRoot && instinctContact===actual.split('#')[0]));
 const find=async(url)=>{let matches=[];for(const p of await task.pages())if(matchesAddress(url,await p.url()))matches.push(p);if(!matches.length){for(const tab of await task.tabs())if(matchesAddress(url,tab.url))matches.push(await task.adopt(tab.page));}if(matches.length!==1)throw Error('지정한 실제 대화 탭을 하나만 열어 주세요.');return matches[0];};
 if(input.action==='finish'){const keep=[];for(const p of await task.pages()){const url=await p.url();if(Object.values(input.bindings).some(b=>matchesAddress(b.url,url))||url.startsWith('http://127.0.0.1:39217/'))keep.push(p.label);}await task.finish({keep});publish({finished:true});}
 else {
 const inspect=async(role,job)=>{const binding=input.bindings[role];if(!binding||binding.recipient!==role)throw Error('실제 대화의 수신자를 먼저 연결하세요.');const p=await find(binding.url);await p.evaluate(domSource);
 if(role==='Instinct'&&binding.url===instinctRoot&&input.action==='check'&&input.restoreInstinct&&instinctContact&&
    await p.evaluate(()=>globalThis.AgentHubBrowserDOM.mayRestoreInstinct(document,location.href.split('#')[0]))){
   try{
     await p.goto(instinctContact,{waitUntil:'domcontentloaded',timeout:7000});
     await p.waitForFunction(()=>document.querySelector('#main [data-testid="conversation-info-header-chat-title"]')?.textContent?.trim()==='Instinct' &&
       !!document.querySelector('#main [data-testid="conversation-compose-box-input"][contenteditable="true"][aria-label="Instinct에 메시지를 입력하세요"]'),undefined,{timeout:7500});
     await p.evaluate(domSource);
   }catch{throw Error('저장한 Instinct 대화의 주소와 입력칸을 확인하지 못했습니다.');}
 }
 if(role==='Instinct'&&job){
   const expandable=await p.evaluate(({url,job,instinctContact})=>{
     const api=globalThis.AgentHubBrowserDOM,s=api.inspect(document,location.href.split('#')[0],'Instinct',url,instinctContact);
     return s.rows.filter(row=>api.expandableRequest(row,job)&&/^[A-Za-z0-9_:@.-]+$/.test(row.id)&&document.querySelector('#main [data-id="'+row.id+'"] [data-testid="caption-read-more-button"]')).map(row=>row.id).slice(-4);
   },{url:binding.url,job,instinctContact});
   for(const id of expandable){
     const before=await p.evaluate(({id,job,url,instinctContact})=>{
       const api=globalThis.AgentHubBrowserDOM,s=api.inspect(document,location.href.split('#')[0],'Instinct',url,instinctContact),record=s.rows.find(r=>r.id===id);
       const row=document.querySelector('#main [data-id="'+id+'"]'),copy=row?.querySelector('[data-pre-plain-text]'),button=row?.querySelector('[data-testid="caption-read-more-button"]');
       if(!copy||!record||!api.expandableRequest(record,job)||!button)throw Error('같은 대화의 요청 원문만 펼칠 수 있습니다.');
       const length=copy.textContent.length;button.click();return length;
     },{id,job,url:binding.url,instinctContact});
     try{await p.waitForFunction(({id,before})=>{const row=document.querySelector('#main [data-id="'+id+'"]');return !!row&&(!row.querySelector('[data-testid="caption-read-more-button"]')||(row.querySelector('[data-pre-plain-text]')?.textContent.length||0)>before);},{id,before},{timeout:1500});}
     catch(e){if(!/timed out|timeout/i.test(String(e.message||e)))throw e;}
   }
 }
 const read=()=>p.evaluate(({role,url,job,outgoingLinkPattern,instinctContact})=>{const api=globalThis.AgentHubBrowserDOM,s=api.inspect(document,location.href.split('#')[0],role,url,instinctContact),found=job?api.observe(s,job,outgoingLinkPattern):{};const proof=row=>row&&{body:row.body,messageId:row.id,url};return{ready:true,url,visibleMessages:s.rows,draft:s.draft,draftMatches:job?api.normalize(s.draft)===api.normalize(job.body):false,sendReady:!!s.send,outgoing:proof(found.outgoing),pending:proof(found.pending),failed:proof(found.failed),receipt:found.incoming&&{role,direction:'received',body:found.incoming.body,messageId:found.incoming.id,url}};},{role,url:binding.url,job,outgoingLinkPattern,instinctContact});
 let state=await read();
 if(role==='Instinct'&&job&&!state.receipt&&!state.draft&&
    (state.outgoing||job.outgoing||['sending','sent','uncertain'].includes(job.state))){
   const latest=await p.evaluate(()=>!!document.querySelector('#main button[aria-label="맨 아래로 스크롤"]'));
   if(latest){const {outgoing,pending}=state;await p.click('loc=css:#main button[aria-label="맨 아래로 스크롤"]',{label:'read latest actual agent reply'});
     try{await p.waitForFunction(()=>!document.querySelector('#main button[aria-label="맨 아래로 스크롤"]'),undefined,{timeout:1500});}
     catch(e){if(!/timed out|timeout/i.test(String(e.message||e)))throw e;}
     state=await read();if(!state.outgoing&&!state.pending){state.outgoing=outgoing;state.pending=pending;}}
 }
 return{p,state};};
 if(input.action==='poke-ready'){
   const url='https://web.telegram.org/k/#@interaction_poke_bot';
   const pages=[];
   for(const p of await task.pages())if(await p.url()===url)pages.push(p);
   if(pages.length===0&&!input.existingOnly){
     const tabs=(await task.tabs()).filter(tab=>tab.url===url);
     if(tabs.length>1)throw Error('Poke 개인 대화를 하나만 열어 주세요.');
     if(tabs.length===1)pages.push(await task.adopt(tabs[0].page));
     else {
       const page=await task.newPage();
       await page.goto(url,{waitUntil:'domcontentloaded',timeout:5000});
       pages.push(page);
     }
   }
   if(pages.length!==1)throw Error('Poke 개인 대화를 하나만 열어 주세요.');
   const page=pages[0];
   await page.evaluate(domSource);
   const status=await page.evaluate(()=>globalThis.AgentHubBrowserDOM.readPokeTelegram(document,location.href,false));
   publish({ready:status.ready,pokeUrl:status.url});
 }
 else if(input.action==='preview'||input.action==='poke-replies'){
   let p;
   if(input.previewUrl){
     const poke=input.previewUrl==='https://web.telegram.org/k/#@interaction_poke_bot';
     const vooy=input.previewUrl==='https://app.vooy.com/ko/recipes/store';
     if(!poke&&!vooy)throw Error('연결된 실제 서비스 대화 주소를 확인하세요.');
     const matches=url=>poke?url===input.previewUrl:url.split(/[?#]/)[0]===input.previewUrl;
     const pages=await task.pages();
     for(const page of pages)if(matches(await page.url()))p=page;
     if(!p)for(const tab of await task.tabs())if(matches(tab.url||''))p=await task.adopt(tab.page);
     if(!p&&input.existingOnly)throw Error('연결된 Poke 개인 대화가 열려 있지 않습니다.');
     if(!p){p=await task.newPage();await p.goto(input.previewUrl);}
     if(!matches(await p.url()))throw Error('Poke Telegram 웹 로그인과 대화 주소를 확인하세요.');
   } else {p=(await inspect(input.role)).p;}
   let clip;
   if(input.previewUrl==='https://web.telegram.org/k/#@interaction_poke_bot'){
     await p.waitForFunction(()=>!!document.querySelector('#column-center .chat.active .chat-info'),undefined,{timeout:10000});
   const latest=(input.action!=='preview'||!input.existingOnly)&&await p.evaluate(()=>{const button=document.querySelector('#column-center button[aria-label="Go to latest message"]');return !!button&&getComputedStyle(button).visibility!=='hidden'&&getComputedStyle(button).display!=='none'&&button.getBoundingClientRect().width>0;});
     if(latest)await p.click('#column-center button[aria-label="Go to latest message"]',{label:'Show latest actual Poke replies'});
     clip=await p.evaluate(preview=>{
       if(location.href!=='https://web.telegram.org/k/#@interaction_poke_bot')throw Error('Poke 대화가 아닌 화면은 표시하지 않습니다.');
       const chat=document.querySelector('#column-center .chat.active'),header=chat?.querySelector('.chat-info');
       if(!/^Poke(?:\\s|$)/.test(header?.textContent?.trim()||''))throw Error('실제 Poke 수신자 확인 필요');
       if(!preview)return null;
       const top=chat.querySelector('.chat-info-container')?.getBoundingClientRect(),bottom=chat.querySelector('.chat-input-main')?.getBoundingClientRect();
       if(!top||!bottom||top.width<100||bottom.width<100)throw Error('Poke 대화 영역 확인 필요');
       const x=Math.max(0,Math.min(top.x,bottom.x)),y=Math.max(0,top.y),right=Math.min(innerWidth,Math.max(top.right,bottom.right)),end=Math.min(innerHeight,bottom.bottom);
       if(right-x<100||end-y<100)throw Error('Poke 대화 영역 확인 필요');
       return{x,y,width:right-x,height:end-y};
     },input.action==='preview');
   }
   if(input.action==='poke-replies'){
     await p.evaluate(domSource);
     const state=await p.evaluate(()=>globalThis.AgentHubBrowserDOM.readPokeTelegram(document,location.href,true));
     publish({ready:state.ready,pokeBubbles:state.bubbles,pokeUrl:state.url});
   } else {
   await p.screenshot({path:input.screenshotPath,...(clip?{clip}:{})});
   const visibleMessages=input.previewUrl?[]:await p.evaluate(({role,url,instinctContact})=>globalThis.AgentHubBrowserDOM.inspect(document,location.href.split('#')[0],role,url,instinctContact).rows,{role:input.role,url:input.bindings[input.role].url,instinctContact});
   publish({ready:true,visibleMessages});
   }
 }
 else if(['draft-read','draft-park','draft-restore'].includes(input.action)){
   if(!input.manualControl||input.role!=='Instinct')throw Error('오너가 선택한 Instinct 초안만 확인할 수 있습니다.');
   let {p,state}=await inspect(input.role);
   const editor='#main [data-testid="conversation-compose-box-input"][contenteditable="true"][aria-label="Instinct에 메시지를 입력하세요"]';
   const readDraft=()=>p.evaluate(({url,instinctContact})=>{
     const snapshot=globalThis.AgentHubBrowserDOM.inspect(document,location.href.split('#')[0],'Instinct',url,instinctContact);
     const raw=typeof snapshot.editor.innerText==='string'?snapshot.editor.innerText:snapshot.editor.textContent||'';
     // Chromium can render an empty contenteditable's placeholder BR as one LF.
     // Preserve every character of nonempty drafts, including leading/trailing whitespace.
     return raw==='\\n'&&snapshot.draft===''?'':raw;
   },{url:input.bindings.Instinct.url,instinctContact});
   let draft=await readDraft();
   if(input.action==='draft-park'){
     if(!input.expectedDraft||draft!==input.expectedDraft)throw Error('확인한 이후 초안이 바뀌었습니다. 원문을 다시 확인하세요.');
     await p.fill('loc=css:'+editor,'');draft=await readDraft();
     if(draft)throw Error('초안 보관 뒤 빈 입력칸을 확인하지 못했습니다. 자동으로 다시 지우지 않습니다.');
   }
   if(input.action==='draft-restore'){
     if(typeof input.expectedDraft!=='string'||!input.expectedDraft)throw Error('보관한 초안 원문이 필요합니다.');
     if(draft&&draft!==input.expectedDraft)throw Error('다른 초안이 있어 복원하지 않습니다.');
     if(!draft)await p.fill('loc=css:'+editor,input.expectedDraft);
     draft=await readDraft();
     if(draft!==input.expectedDraft)throw Error('복원된 원문을 확인하지 못했습니다. 전송하지 않습니다.');
   }
   publish({ready:true,url:state.url,draft});
 }
 else if(input.action==='check'){const roles={},observations=[];for(const role of Object.keys(input.bindings)){try{const {state}=await inspect(role);roles[role]={ready:true,detail:state.draft?'실제 대화 확인 · 기존 초안 보존':'실제 대화와 빈 입력칸 확인',url:state.url};observations.push({role,rows:state.visibleMessages});}catch(e){roles[role]={ready:false,detail:e.message};}}publish({roles,observations,spaceName:entry.name});}
 else {const job=input.job;if(!job||job.role!==input.role||job.target!==input.bindings[input.role]?.url)throw Error('요청의 수신자와 실제 대화가 다릅니다.');let {p,state}=await inspect(input.role,job);
 const editor=input.role==='Dot'?'[contenteditable="true"][role="textbox"][aria-label="메시지"]':'#main [data-testid="conversation-compose-box-input"][contenteditable="true"][aria-label="Instinct에 메시지를 입력하세요"]';
 if(input.action==='retry-failed'){
   const failed=job.providerFailure;
   if(input.role!=='Instinct'||!job.providerRetryAt||!failed||!state.failed||state.failed.messageId!==failed.messageId||state.draft||state.outgoing||state.receipt||
     !/^[A-Za-z0-9_:@.-]+$/.test(failed.messageId))throw Error('확인된 동일 WhatsApp 실패 메시지만 재시도합니다.');
   const selector='#main [data-id="'+failed.messageId+'"] :is(button,[role="button"])[aria-label="문제가 발생했습니다. 자세히 알아보려면 클릭하세요."]';
   if(await p.evaluate(()=>[...document.querySelectorAll('[role="dialog"]')].some(d=>d.getBoundingClientRect().height>0)))throw Error('다른 대화 창이 열려 있어 재시도하지 않습니다.');
   await p.click('loc=css:'+selector,{label:'open same failed WhatsApp message'});
   await p.waitForSelector('loc=role:dialog[name="메시지가 전송되지 않았습니다."]',{state:'visible',timeout:3000});
   const exact=await p.evaluate(()=>{const dialogs=[...document.querySelectorAll('[role="dialog"]')].filter(d=>d.getBoundingClientRect().height>0);return dialogs.length===1&&dialogs[0].innerText.includes('메시지가 전송되지 않았습니다.')&&[...dialogs[0].querySelectorAll('button,[role="button"]')].filter(b=>b.innerText.trim()==='다시 시도').length===1;});
   if(!exact)throw Error('WhatsApp 동일 메시지 재시도 안내를 확인하지 못했습니다.');
   await p.click('loc=role:button[name="다시 시도"]',{label:'retry the same failed message'});
   state=(await inspect(input.role,job)).state;
 }
 if(input.action==='prepare'){if(state.draft)throw Error('기존 초안이 있어 전송을 보류했습니다. 초안을 덮어쓰지 않습니다.');await p.fill('loc=css:'+editor,job.body);state=(await inspect(input.role,job)).state;if(!state.draftMatches)throw Error('입력한 원문을 대조하지 못했습니다. 자동 전송하지 않습니다.');}
 if(input.action==='send'){
   if(!state.draftMatches||!state.sendReady)throw Error('전송 직전 원문과 보내기 버튼을 확인하지 못했습니다.');
   if(input.role==='Instinct'){
     if(state.outgoing||state.pending||state.receipt)throw Error('같은 Instinct 요청의 전송 기록을 먼저 확인하세요.');
     const modal=await p.evaluate(()=>{
       const visible=element=>element.getBoundingClientRect().height>0;
       const dialogs=[...document.querySelectorAll('[role="dialog"],dialog')].filter(visible);
       if(!dialogs.length)return 'none';
       const known=dialogs.length===1&&/What.?App 알림 받기|Get WhatsApp notifications/i.test(dialogs[0].innerText)&&
         [...dialogs[0].querySelectorAll('button,[role="button"]')].filter(b=>visible(b)&&b.innerText.trim()==='나중에 하기').length===1;
       return known?'notification':'other';
     });
     if(modal==='other')throw Error('Instinct 대화에서 열려 있는 창을 먼저 확인하세요.');
     if(modal==='notification'){
       await p.click('loc=css::is([role="dialog"],dialog) :is(button,[role="button"]):text-is("나중에 하기")',{label:'dismiss WhatsApp notification prompt'});
       await p.waitForFunction(()=>![...document.querySelectorAll('[role="dialog"],dialog')].some(d=>d.getBoundingClientRect().height>0),undefined,{timeout:3000});
       state=(await inspect(input.role,job)).state;
       if(!state.draftMatches||!state.sendReady||state.outgoing||state.pending||state.receipt)
         throw Error('알림을 닫은 뒤 같은 Instinct 원문과 전송 상태를 확인하지 못했습니다.');
     }
   }
   const send=input.role==='Instinct'?'#main button[aria-label="보내기"]':'button[aria-label="보내기"]';
   await p.click('loc=css:'+send,{label:'send verified agent request'});
   state=(await inspect(input.role,job)).state;
 }
 publish(state);}
 }
}catch(e){publish({error:String(e.message||e).slice(0,500),code:e.code});process.exitCode=1;}`;
}
