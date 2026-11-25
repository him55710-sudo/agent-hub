"use client";

import { useState } from "react";
import type { LocalJob, TeamFeed } from "@/lib/types";
import { resultKind, type ProjectRun } from "@/lib/project-plan";
import { MarkdownBody, notionId } from "./HubDocument";
import { codexRoleLabel } from "@/lib/codex-roles";

type Output = { key: string; title: string; source: string; role: string; url?: string; text?: string; history?:string; kind?:string };
export default function WorkOutputs({ feed, jobs, runs }: { runs:ProjectRun[]; feed?:TeamFeed; jobs:(LocalJob & { answer?:string })[] }) {
  const [source,setSource] = useState("전체");
  const [search,setSearch] = useState("");
  const outputs: Output[] = [];
  for (const run of runs) for (const step of run.stages) if (step.result && step.status==="done")
    outputs.push({key:step.id,title:(run.turns?.find(t=>t.id===step.turnId)?.brief || run.title).slice(0,90)+" · "+(run.mode==="codex"?codexRoleLabel(step.role):step.role),source:"프로젝트",role:run.mode==="codex"?codexRoleLabel(step.role):step.role,kind:resultKind(run,step),text:step.result,history:"#room/"+run.id+"/"+step.id});
  for (const j of jobs) if (j.status==="completed" && j.answer?.trim() && !j.projectStep)
    outputs.push({key:j.id,title:j.topic || j.requestRtId,source:"Codex",role:codexRoleLabel(j.role),url:"#chat/"+(j.chatId || j.id),text:j.answer});
  for (const t of feed?.tasks || []) if (t.state==="완료") outputs.push({key:t.url,title:t.title,source:"Notion",role:t.role,url:"#doc/"+notionId(t.url)});
  const seen = new Set(outputs.map(o=>o.key));
  for (const m of [...(feed?.messages || [])].reverse()) for (const link of m.links) {
    if (!/^https:\/\//i.test(link.url) || seen.has(link.url) || !/판정|보고서|체크리스트|산출물|프로토타입|데모|결과물|제작물|시연|prototype|checklist|evidence notes/i.test(link.label) && !/^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:commit|blob)\//i.test(link.url)) continue;
    seen.add(link.url); outputs.push({key:link.url,title:/^https?:/.test(link.label) ? new URL(link.url).pathname.split("/").slice(-2).join(" / ") : link.label,source:"라운드테이블",role:m.from+" · "+m.rtId,url:link.url});
  }
  function linkedMessages(output:Output) {
    if(!["Notion","라운드테이블"].includes(output.source)) return [];
    const notion=notionId(output.key)?.replaceAll("-","").toLowerCase();
    return (feed?.messages || []).filter(m=>m.links.some(link=>link.url===output.key || !!notion && notionId(link.url)?.replaceAll("-","").toLowerCase()===notion));
  }
  const visible=outputs.filter(o=>(source==="전체" || source===o.source) && (o.title+" "+o.role).toLowerCase().includes(search.toLowerCase()));
  return <section><div className="planner-tools"><div className="hub-tabs">{["전체","프로젝트","Codex","Notion","라운드테이블"].map(s=><button key={s} aria-pressed={s===source} onClick={()=>setSource(s)}>{s}</button>)}</div><input aria-label="제작물 검색" placeholder="제작물 또는 담당자 검색" value={search} onChange={e=>setSearch(e.target.value)}/></div>
    <div className="output-grid">{visible.map(o=><article className="output-card" key={o.key}><small>{o.source} · {o.role || "담당 미지정"}{o.kind&&" · "+o.kind}</small><h2>{o.title}</h2>{o.text&&<details><summary>결과 내용</summary><MarkdownBody text={o.text}/></details>}{linkedMessages(o).length>0&&<details><summary>관련 협의 {linkedMessages(o).length}건</summary>{linkedMessages(o).map(m=><section key={m.rtId}><small>{m.rtId} · {m.from} → {m.to.join(", ")} · {m.at}</small><p style={{whiteSpace:"pre-wrap"}}>{m.body}</p></section>)}</details>}{o.history&&<a href={o.history}>요청과 협의 과정 보기 →</a>}{o.url&&<a href={o.url} target={o.url.startsWith("https:")?"_blank":undefined} rel="noreferrer">원본 열기 ↗</a>}</article>)}</div>{!visible.length&&<p className="hub-empty">표시할 제작물이 없습니다.</p>}</section>;
}
