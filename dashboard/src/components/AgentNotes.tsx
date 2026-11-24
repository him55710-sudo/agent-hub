"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { TeamTask } from "@/lib/types";
import { MarkdownBody, type HubDoc } from "./HubDocument";

export default function AgentNotes({role,tasks}:{role:"Pickle"|"Vooy";tasks:TeamTask[]}) {
  const [doc,setDoc]=useState<HubDoc|null>();
  const [url,setUrl]=useState("");
  const [query,setQuery]=useState("");
  const [found,setFound]=useState<{url:string;title:string}[]>([]);
  const [looking,setLooking]=useState(false);
  async function findPages(){setLooking(true);setIssue("");try{const r=await fetch("/api/agent-notes?role="+role+"&search="+encodeURIComponent(query.trim()));const v=await r.json();if(!r.ok) throw Error(v.error);setFound(v.pages);if(!v.pages.length)setIssue("일치하는 페이지가 없습니다.");}catch(e){setIssue((e as Error).message);}finally{setLooking(false);}}
  const options=Array.from(new Map([...found,...tasks.filter(t=>t.title.toLowerCase().includes(query.trim().toLowerCase()))].map(t=>[t.url,t])).values());
  const [pending,setPending]=useState<{title:string;threadId:string}>();
  const [issue,setIssue]=useState("");
  const [saving,setSaving]=useState(false);
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    const abort=new AbortController();
    let busy=false;
    const read=async()=>{
      if(busy || document.hidden) return;
      busy=true;
      try {
        const r=await fetch("/api/agent-notes?role="+role,{cache:"no-store",signal:abort.signal});
        const data=await r.json();
        if(!r.ok) throw Error(data.error);
        if(!abort.signal.aborted){setDoc(data.document);setPending(data.pending || undefined);setIssue("");}
      } catch(e){if(!abort.signal.aborted)setIssue((e as Error).message);}
      finally{busy=false;}
    };
    void read(); const timer=setInterval(()=>void read(),60000);
    document.addEventListener("visibilitychange",read);
    return ()=>{abort.abort();clearInterval(timer);document.removeEventListener("visibilitychange",read);};
  },[role,revision]);
  async function link(e:FormEvent){
    e.preventDefault();setSaving(true);setIssue("");
    try{
      const r=await fetch("/api/agent-notes",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({role,url})});
      const data=await r.json();if(!r.ok) throw Error(data.error);
      setDoc(data.document);setUrl("");setRevision(v=>v+1);
    }catch(err){setIssue((err as Error).message);}finally{setSaving(false);}
  }
  return <section className="ops-card handoff"><h2>Notion 기록</h2>{doc?<><p><a href={doc.url} target="_blank" rel="noreferrer">{doc.title} ↗</a> · 이 화면에서 1분마다 확인</p><details><summary>기록 본문 보기</summary>{doc.markdown?<MarkdownBody text={doc.markdown}/>:<p>원본 페이지에 표시할 본문이 없습니다.</p>}</details></>:<p>{doc===undefined&&!issue?"저장된 페이지 확인 중…":role+"가 기록을 남기는 Notion 페이지를 연결하면 이 화면에서 최신 본문을 읽을 수 있습니다."}</p>}
    {pending&&!doc&&<p role="status">「{pending.title}」 생성 요청을 보냈습니다. 팀 허브에서 같은 제목과 시험 문장이 확인되면 여기에 표시됩니다. <a href={"#mail/"+pending.threadId}>요청 메일 열기 ↗</a></p>}
    <details open={!doc&&!pending}><summary>{doc?"기록 페이지 변경":"기록 페이지 연결"}</summary><form onSubmit={link}><label>기록할 페이지 찾기<input value={query} placeholder="프로젝트나 페이지 이름" onChange={e=>{setQuery(e.target.value);setFound([]);setUrl("");}}/></label><button type="button" disabled={looking||!query.trim()} onClick={()=>void findPages()}>{looking?"찾는 중…":"Notion에서 찾기"}</button><select aria-label="기록 페이지 선택" value={url} onChange={e=>setUrl(e.target.value)}><option value="">페이지 선택</option>{options.map(p=><option key={p.url} value={p.url}>{p.title}</option>)}</select><button disabled={saving||!url.trim()}>{saving?"확인 중…":"페이지 확인 후 연결"}</button></form></details>
    {issue&&<p role="alert">{issue}</p>}</section>;
}
