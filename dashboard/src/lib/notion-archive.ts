import {readFileSync} from "node:fs";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {writeTeamJson} from "./team-feed";
import {callConnectedApp} from "./codex-apps";
type Page={id:string;title:string;chars:number;records:number};
type Archive={rootPageId:string;pages:Page[];targets:Record<string,string>;pendingPage?:{title:string}};
type Invoke=<T>(name:string,args:object)=>Promise<T>;
export type ArchiveRecord={key:string;content:string};
export function archiveState(dir:string):Archive|undefined{
  try{return JSON.parse(readFileSync(join(dir,"notion-archive.json"),"utf8"));}
  catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
}
export const archiveEnabled=(dir:string)=>!!archiveState(dir)?.rootPageId;
export const archivedPage=(dir:string,key:string)=>archiveState(dir)?.targets[key];
const save=(dir:string,state:Archive)=>writeTeamJson(dir,"notion-archive.json",state);
const host=globalThis as typeof globalThis & {notionArchiveWrites?:Map<string,Promise<unknown>>};
function serial<T>(dir:string,work:()=>Promise<T>):Promise<T>{
  const queue=host.notionArchiveWrites??=new Map();
  const next=(queue.get(dir)||Promise.resolve()).catch(()=>{}).then(work);queue.set(dir,next);
  void next.finally(()=>{if(queue.get(dir)===next)queue.delete(dir);}).catch(()=>{});return next;
}
export function needsArchivePage(page:Page|undefined,contentLength:number){return !page||page.records>=40||page.chars+contentLength>80000;}
async function createPage(dir:string,state:Archive,invoke:Invoke):Promise<Page>{
  if(state.pendingPage){
    // Recover an uncertain create from the real parent's child list before retrying.
    const parent=await invoke<{text:string}>("notion.fetch",{id:state.rootPageId});
    const matches=[...parent.text.matchAll(/<page\s+url="([^"]+)"[^>]*>([^<]*)<\/page>/g)].filter(m=>m[2]===state.pendingPage!.title);
    if(matches.length>1)throw Error("Notion 기록 페이지 중복 확인 필요");
    if(matches.length===1){
      const id=matches[0][1].match(/[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}|[a-f\d]{32}/i)?.[0];
      if(!id)throw Error("Notion 기록 페이지 주소 확인 필요");
      const page={id,title:state.pendingPage.title,chars:0,records:0};state.pages.push(page);delete state.pendingPage;save(dir,state);return page;
    }
  }else{state.pendingPage={title:"AUTOSS 원문 기록 · "+String(state.pages.length+1).padStart(3,"0")+" · "+randomUUID().slice(0,8)};save(dir,state);}
  const result=await invoke<{pages?:{id:string}[]}>("notion.notion-create-pages",{parent:{page_id:state.rootPageId},pages:[{properties:{title:state.pendingPage.title},content:"실제 서비스 원문 보관. 각 표지는 Hub의 요청 및 회신과 연결됩니다."}]});
  const id=result.pages?.[0]?.id;if(!id)throw Error("Notion 기록 페이지 생성 결과 확인 필요");
  const page={id,title:state.pendingPage.title,chars:0,records:0};state.pages.push(page);delete state.pendingPage;save(dir,state);return page;
}
export function appendArchiveRecords(dir:string,records:ArchiveRecord[],invoke:Invoke=callConnectedApp){
  return serial(dir,async()=>{
    const state=archiveState(dir);if(!state)throw Error("분할 기록 페이지 연결 필요");
    const grouped=new Map<string,ArchiveRecord[]>();
    for(const record of records){
      let page=state.pages.find(p=>p.id===state.targets[record.key]);
      if(!page){page=state.pages.at(-1);if(needsArchivePage(page,record.content.length))page=await createPage(dir,state,invoke);
        state.targets[record.key]=page!.id;page!.chars+=record.content.length;page!.records++;save(dir,state);}
      grouped.set(page!.id,[...(grouped.get(page!.id)||[]),record]);
    }
    const readbacks=new Map<string,{pageId:string;text:string}>();
    for(const [pageId,entries] of grouped){
      let page=await invoke<{text:string}>("notion.fetch",{id:pageId});
      const lines=page.text.split(/\r?\n/),missing=entries.filter(e=>!lines.includes(e.key));
      if(missing.length){await invoke("notion.notion-update-page",{page_id:pageId,command:"insert_content",position:{type:"end"},content:missing.map(e=>e.content).join("\n\n")});page=await invoke<{text:string}>("notion.fetch",{id:pageId});}
      for(const entry of entries)readbacks.set(entry.key,{pageId,text:page.text});
      const item=state.pages.find(p=>p.id===pageId)!;item.chars=Math.max(item.chars,page.text.length);save(dir,state);
    }
    return readbacks;
  });
}
export async function readArchiveRecords(dir:string,keys:string[],invoke:Invoke=callConnectedApp){
  const state=archiveState(dir);if(!state)return [];
  const ids=[...new Set(keys.map(key=>state.targets[key]).filter(Boolean))],pages:{pageId:string;text:string}[]=[];
  for(const pageId of ids)pages.push({pageId,text:(await invoke<{text:string}>("notion.fetch",{id:pageId})).text});return pages;
}
