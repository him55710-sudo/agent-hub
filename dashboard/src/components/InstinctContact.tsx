"use client";

import { useState, type FormEvent } from "react";
export default function InstinctContact({url,onSaved}:{url?:string;onSaved:(url:string)=>void}) {
  const [number,setNumber]=useState("");
  const [notice,setNotice]=useState("");
  const [saving,setSaving]=useState(false);
  async function save(e:FormEvent) {
    e.preventDefault();setSaving(true);
    try {
      const r=await fetch("/api/team-feed",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"instinct-contact",number})});
      const data=await r.json();
      if(!r.ok) throw Error(data.error);
      setNumber("");onSaved(data.url);setNotice("이 PC에 Instinct 대화 바로가기를 저장했습니다.");
    }catch(err){setNotice((err as Error).message);}finally{setSaving(false);}
  }
  return <section className="ops-card handoff"><h2>WhatsApp 대화</h2>{url&&<a href={url} target="_blank" rel="noreferrer">Instinct 대화 열기 ↗</a>}<details open={!url}><summary>{url?"연락처 변경":"기존 대화 연결"}</summary>
    <form onSubmit={save}><label>Instinct의 WhatsApp 비즈니스 번호<input type="tel" required value={number} placeholder="+국가번호 전화번호" onChange={e=>setNumber(e.target.value)}/></label>
    <button disabled={saving||!number.trim()}>대화 바로가기 저장</button></form></details>{notice&&<p role="status">{notice}</p>}</section>;
}
