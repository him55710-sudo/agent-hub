import { NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { TEAM_NOTION_HUB } from "@/lib/constants";
import { deliveries } from "@/lib/team-inbox";
import { callConnectedApp } from "@/lib/codex-apps";
import { fetchDocument } from "@/lib/notion-reader";
import { writeTeamJson } from "@/lib/team-feed";

export const dynamic = "force-dynamic";
const file = "agent-notion-pages.json";
function bindings(dir:string): Record<string,string> {
  try { return JSON.parse(readFileSync(join(dir,file),"utf8")); }
  catch(e) { if ((e as NodeJS.ErrnoException).code==="ENOENT") return {}; throw e; }
}
function validRole(value:unknown): value is "Pickle"|"Vooy" {
  return value==="Pickle" || value==="Vooy";
}
function pageId(url:string) {
  try {
    const u=new URL(url);
    if (u.protocol!=="https:" || !/(^|\.)notion\.(so|com|site)$/.test(u.hostname)) return;
    return u.pathname.match(/([0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i)?.[1].replaceAll("-","").toLowerCase();
  } catch { return; }
}
type PendingPage = { title:string; marker:string; threadId:string };
function pendingPage(dir:string, role:string): PendingPage | undefined {
  try {
    const pending = JSON.parse(readFileSync(join(dir,"pending-agent-pages.json"),"utf8"))[role] as PendingPage | undefined;
    if (pending && deliveries(dir).some(d=>d.role===role && d.state==="sent" && d.threadId===pending.threadId && d.body.includes(pending.marker))) return pending;
  } catch(e) { if ((e as NodeJS.ErrnoException).code!=="ENOENT") throw e; }
}
async function findTeamPage(pending:PendingPage) {
  const parent=await fetchDocument(TEAM_NOTION_HUB);
  const children=Array.from(parent.markdown.matchAll(/<page url="([^"]+)"[^>]*>([^<]+)<\/page>/gi));
  const matches=children.filter(([,url,title])=>title.trim()===pending.title && pageId(url));
  if(matches.length!==1) return;
  const doc=await fetchDocument(pageId(matches[0][1])!);
  if(doc.title===pending.title && doc.markdown.includes(pending.marker)) return doc;
}
export async function GET(req:Request) {
  const dir=getConfig().localDir, role=new URL(req.url).searchParams.get("role");
  if(!dir || !validRole(role)) return jsonError("role","지원하지 않는 기록입니다.",404);
  try {
    const query=new URL(req.url).searchParams.get("search");
    if(query!==null) {
      if(!query.trim()||query.length>120) return jsonError("query","페이지 이름을 입력하세요.",400);
      const result=await callConnectedApp<{results:{title:string;url:string}[]}>("notion.search",{query:query.trim(),page_size:15});
      return NextResponse.json({pages:result.results.filter(p=>p.url&&pageId(p.url)).map(({title,url})=>({title,url}))});
    }
    const id=bindings(dir)[role];
    if(id) return NextResponse.json({document:await fetchDocument(id)});
    const pending=pendingPage(dir,role);
    const doc=pending && await findTeamPage(pending);
    return NextResponse.json({document:doc ?? null,pending:pending ? {title:pending.title,threadId:pending.threadId} : null});
  } catch { return jsonError("read","연결한 페이지를 읽지 못했습니다. Notion 접근 권한을 확인하세요.",502); }
}
export async function POST(req:Request) {
  const dir=getConfig().localDir;
  if(!dir || req.headers.get("origin")!=="http://127.0.0.1:"+(process.env.AGENT_HUB_LOCAL_PORT ?? "39217")) return jsonError("origin","Windows 허브에서 열어 주세요.",403);
  const data=await req.json().catch(()=>null);
  if(!validRole(data?.role) || typeof data?.url!=="string") return jsonError("role","담당자와 원본 주소를 확인하세요.",400);
  const id=pageId(data.url);
  if(!id) return jsonError("url","Notion 페이지의 전체 링크를 입력하세요.",400);
  try {
    const doc=await fetchDocument(id);
    writeTeamJson(dir,file,{...bindings(dir),[data.role]:id});
    return NextResponse.json({document:doc});
  } catch { return jsonError("read","선택한 Notion 페이지를 읽을 수 없습니다. 주소와 접근 권한을 확인하세요.",422); }
}
