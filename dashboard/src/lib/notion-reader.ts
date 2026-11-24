import { callConnectedApp } from "./codex-apps";
import { parseTeamMessages, parseTeamTasks, readTeamFeed, TEAM_NOTION_PAGE, TEAM_NOTION_TASKS, writeTeamJson } from "./team-feed";

type Page = { text: string; title: string; url: string; metadata?: { truncated?: boolean } };
const fetchPage = (id:string) => callConnectedApp<Page>("notion.fetch", { id });
export async function fetchDocument(id: string) {
  const value = await fetchPage(id);
  const markdown = value.text?.match(/<content>\s*([\s\S]*?)\s*<\/content>/)?.[1];
  const properties = value.text?.match(/<properties>\s*([\s\S]*?)\s*<\/properties>/)?.[1];
  const fields = properties ? JSON.parse(properties) as Record<string,unknown> : {};
  const metadata = ["상태","담당 역할","다음 인계","팀 메일 단계","date:마감일:start"].flatMap(key => fields[key] ? [[key.startsWith("date:") ? "마감일" : key, String(fields[key])]] : []);
  return { title: value.title, markdown: markdown ?? "", fields:metadata, url: value.url, at: new Date().toISOString(), truncated: value.metadata?.truncated === true };
}
const checkpoints = globalThis as typeof globalThis & { hubTaskCursor?:number };
async function readTaskIndex(directory:string) {
  const index = await callConnectedApp<{results:{id:string;title:string;url:string}[]}>("notion.search",{query:"", data_source_url:"collection://"+TEAM_NOTION_TASKS,page_size:50});
  if (!Array.isArray(index.results)) throw new Error("작업 목록 응답 확인 필요");
  const key = (url:string) => url.split("?")[0].replaceAll("-","");
  const cached = new Map(readTeamFeed(directory).tasks.map(t=>[key(t.url),t]));
  const indexed = index.results;
  const cursor=(checkpoints.hubTaskCursor ?? 0) % (indexed.length || 1);
  const batch=[...indexed.slice(cursor),...indexed.slice(0,cursor)].slice(0,6);
  const pages=[...new Map([...indexed.filter(t=>!cached.has(key(t.url))).slice(0,4),...batch].map(p=>[p.id,p])).values()];
  checkpoints.hubTaskCursor=cursor+batch.length;
  const rows=await Promise.allSettled(pages.map(async t=>{
    const page=await fetchPage(t.id);
    const props=page.text.match(/<properties>\s*([\s\S]*?)\s*<\/properties>/)?.[1];
    if(!props) throw new Error("작업 속성을 읽을 수 없습니다.");
    const row=parseTeamTasks([{...JSON.parse(props),url:page.url,"내용":page.title}])[0];
    if(!row) throw new Error("작업 형식 확인 필요");
    return row;
  }));
  for(const r of rows) if(r.status==="fulfilled") cached.set(key(r.value.url),r.value);
  const tasks=indexed.map(t=>({...cached.get(key(t.url)) ?? {role:"",next:"",state:"",mailStage:"",deadline:""},url:t.url,title:t.title}));
  if(indexed.length===50) tasks.push(...Array.from(cached.values()).filter(t=>!tasks.some(x=>key(x.url)===key(t.url))));
  return {tasks:tasks.sort((a,b)=>b.deadline.localeCompare(a.deadline)),partial:rows.some(r=>r.status==="rejected")};
}
export async function refreshWorkspaceNotion(directory: string) {
  const [doc, tasks] = await Promise.allSettled([
    fetchDocument(TEAM_NOTION_PAGE),
    readTaskIndex(directory),
  ]);
  if (doc.status === "rejected") throw doc.reason;
  const feed = readTeamFeed(directory);
  const hasTasks = tasks.status === "fulfilled";
  writeTeamJson(directory, "team-feed.json", { ...feed, document: doc.value, messages: parseTeamMessages(doc.value.markdown),
    tasks: tasks.status === "fulfilled" ? tasks.value.tasks : feed.tasks,
    notionAt: doc.value.at });
  return hasTasks ? (tasks.value.partial ? "일부 작업 속성은 마지막 저장본입니다." : undefined) : "라운드테이블 최신 · 작업 DB는 마지막 저장본입니다.";
}
