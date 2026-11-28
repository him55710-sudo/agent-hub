import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {performance} from "node:perf_hooks";
import {archivedPage,archiveState} from "../src/lib/notion-archive.ts";
import {pendingActivityEntries} from "../src/lib/agent-activity.ts";
const dir=join(process.env.LOCALAPPDATA,"Agent Hub","data");
const records=JSON.parse(readFileSync(join(dir,"activity-journal.json"),"utf8"));
const notes=JSON.parse(readFileSync(join(dir,"activity-notion.json"),"utf8"));
const now=Date.now(),start=performance.now();
const before=records.slice().sort((a,b)=>b.at.localeCompare(a.at)).filter(row=>{
 const note=notes[row.id];return !(note?.state==="saved"&&note.version===2&&!!note.pageId&&note.pageId===archivedPage(dir,"AUTOSS-ACTIVITY-V2 "+row.id))&&!(note?.state==="retry"&&now-Date.parse(note.at)<60000);
}).slice(0,20);
const oldMs=performance.now()-start,next=performance.now();
const after=pendingActivityEntries(records,notes,archiveState(dir).targets,now),newMs=performance.now()-next;
if(JSON.stringify(before.map(r=>r.id))!==JSON.stringify(after.map(r=>r.id)))throw Error("Selection changed");
const result={records:records.length,oldMs:Math.round(oldMs),newMs:Math.round(newMs),sameSelection:true};
writeFileSync(join(process.env.TEMP,"kirio-archive-benchmark.json"),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
