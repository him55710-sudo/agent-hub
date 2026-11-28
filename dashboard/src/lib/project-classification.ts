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
// Prepare one immutable candidate snapshot per read batch, including word usage
// across projects. Re-tokenizing every title for every record was quadratic.
export function createProjectClassifier(projects: ProjectCandidate[]) {
  const usage=new Map<string,number>();
  const prepared=projects.map(project=>{
    const tokens=[...new Set(words(project.title))];
    for(const word of tokens)usage.set(word,(usage.get(word)||0)+1);
    return {id:project.id,title:compact(project.title),match:compact(project.match||""),tokens,
      aliases:(aliases[project.id]||[]).map(compact)};
  });
  const candidates=prepared.map(project=>({...project,distinctive:project.tokens.filter(word=>usage.get(word)===1)}));
  return (text:string)=>{
  const normalized = compact(text),textWords=new Set(text.toLowerCase().match(/[a-z][a-z0-9]*/g));
  let matches=0,winner:string|undefined,explicitMatches=0,explicitWinner:string|undefined;
  for(const project of candidates){
    const {title,match}=project;
    const explicit = text.includes("#folder/"+project.id) || text.includes("[PROJECT:"+project.id+"]");
    let score = explicit ? 100 : title.length >= 5 && normalized.includes(title) ? 12 : 0;
    if (match.length >= 5 && normalized.includes(match)) score = Math.max(score,10);
    if (project.aliases.some(alias=>normalized.includes(alias))) score = Math.max(score,8);
    if (project.distinctive.some(word=>textWords.has(word))) score = Math.max(score,6);
    if(score>=6){matches++;winner=project.id;}
    if(score===100){explicitMatches++;explicitWinner=project.id;}
  }
  return explicitMatches===1?explicitWinner:matches===1?winner:undefined;
  };
}
export function inferProject(text: string, projects: ProjectCandidate[]) {
  return createProjectClassifier(projects)(text);
}
