type ProjectCandidate = { id: string; title: string; match?: string };
const compact = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
const generic = new Set(['agent','agents','project','projects','challenge','innovation','digital','open','proof','handoff','research','final','review','report','team','content','with','from','build','official','workbench','step','coach','learn','owner','input','queue','operations','security','internal','service','services','check','completion','channel','existing','receipt','receipts','actual','skill','skills','time','space','apps','seoul','terminal','section','shift','even','heads','realities']);
const words = (title:string) => title.toLowerCase().match(/[a-z][a-z0-9]{3,}/g)?.filter(word=>!generic.has(word)) ?? [];
const aliases: Record<string,string[]> = {
  hub: ["autoss","agent hub","에이전트 연동","모바일 연결"],
  hybrid: ["buildhybridai"],
  "heads-up": ["even realities","heads up"],
  reddit: ["section shift","reddit game"],
  terminal: ["terminal 3","micro grant"],
  instagram: ["인스타그램 공모전","instagram 공모전"],
  content: ["인스타그램 콘텐츠","instagram 콘텐츠"],
  "kirio-quant": ["퀀트 연구"],
  "kirio-contest": ["공모전 운영","공모전 탐색"],
};
export function inferProject(text: string, projects: ProjectCandidate[]) {
  const normalized = compact(text);
  const scores = projects.map(project => {
    const title = compact(project.title), match = compact(project.match || "");
    const explicit = text.includes("#folder/"+project.id) || text.includes("[PROJECT:"+project.id+"]");
    let score = explicit ? 100 : title.length >= 5 && normalized.includes(title) ? 12 : 0;
    if (match.length >= 5 && normalized.includes(match)) score = Math.max(score,10);
    if (aliases[project.id]?.some(alias=>normalized.includes(compact(alias)))) score = Math.max(score,8);
    const distinctive = words(project.title).filter(word=>projects.filter(other=>words(other.title).includes(word)).length===1);
    const textWords=new Set(text.toLowerCase().match(/[a-z][a-z0-9]*/g));
    if (distinctive.some(word=>textWords.has(word))) score = Math.max(score,6);
    return {id:project.id,score};
  }).filter(item=>item.score>=6).sort((a,b)=>b.score-a.score);
  if (scores.length===1 || (scores[0]?.score===100 && scores[1]?.score!==100)) return scores[0].id;
}
