import {test} from "node:test";
import assert from "node:assert/strict";
import {pendingActivityEntries,type ActivityEntry} from "../src/lib/agent-activity";
test("archive scan reuses one index while preserving target corrections, retries, order and the batch cap",()=>{
 const now=Date.now(),rows=Array.from({length:100},(_,i)=>({id:String(i),at:new Date(now-i*1000).toISOString()} as ActivityEntry));
 const notes:Record<string,any>={},targets:Record<string,string>={};
 for(const row of rows.slice(0,50)){notes[row.id]={state:"saved",version:2,pageId:"page",at:row.at};targets["AUTOSS-ACTIVITY-V2 "+row.id]="page";}
 targets["AUTOSS-ACTIVITY-V2 2"]="changed-page";
 notes["3"]={state:"retry",at:new Date(now-59000).toISOString()};
 notes["4"]={state:"retry",at:new Date(now-61000).toISOString()};
 const selected=pendingActivityEntries(rows,notes,targets,now);
 assert.equal(selected.length,20);
 assert.deepEqual(selected.slice(0,3).map(r=>r.id),["2","4","50"]);
 assert.equal(rows[0].id,"0");
 assert.equal(notes["2"].pageId,"page");
});
