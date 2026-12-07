"use client";
import { useArchiveData } from "./ProjectShelf";
import type { ActivityEntry } from "@/lib/agent-activity";
import {useState} from "react";
export default function ProjectAgentRecords({project}:{project:string}) {
  const [limit,setLimit]=useState(50);
  const {data,issue}=useArchiveData<{records:ActivityEntry[]}>("/api/agent-activity?project="+encodeURIComponent(project));
  return <section className="project-agent-records">
    <header className="library-heading"><h2>에이전트 작업 원문</h2><span>{data?.records.length ?? "—"}건</span></header>
    {issue && <p role="status">{issue}</p>}
    {data?.records.slice(0,limit).map(row=><details className="source-row" key={row.id}>
      <summary>{row.role} · {row.direction==="incoming"?"회신":row.direction==="outgoing"?"요청":"작업 전환"} · {row.title}</summary>
      <small>{new Date(row.at).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})} · {row.channel}</small>
      <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:"28rem",overflow:"auto"}}>{row.body}</pre>
      {row.runId && <a href={"#room/"+row.runId}>대화 전체 보기</a>}
    </details>)}
    {data && data.records.length>limit && <button onClick={()=>setLimit(value=>value+50)}>기록 더 보기</button>}
    {data && !data.records.length && <p className="library-empty">이 프로젝트에 연결된 에이전트 원문이 없습니다.</p>}
  </section>;
}
