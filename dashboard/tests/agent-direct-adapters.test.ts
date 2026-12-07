import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {createBusSession,enqueueOwnerMessage,claimBusMessage,busWireMessage,receiveBusReceipt,readBus,setBusActive} from "../src/lib/agent-message-bus";
import {directAgentRegistry} from "../src/lib/agent-direct-adapters";
import {queueBrowserJob,bindEgoBrowser,browserJobs} from "../src/lib/browser-bridge";
import {androidApps,androidNodes,extractAndroidReply,type AndroidJob} from "../src/lib/android-bridge";
import {writeTeamJson} from "../src/lib/team-feed";

test("the real browser queue accepts only the exact registered peer session origin and payload",()=>{
  const dir=mkdtempSync(join(tmpdir(),"autoss-direct-browser-"));
  try {
    bindEgoBrowser(dir,7,{Dot:{url:"https://chatgpt.com/dots/test-dot",recipient:"Dot"},
      Instinct:{url:"https://web.whatsapp.com/",recipient:"Instinct"}});
    const session=createBusSession(dir,{id:randomUUID(),projectId:"hub",title:"브라우저 계약 검증",participants:["Dot","Instinct"]});
    const message=enqueueOwnerMessage(dir,session.id,"Instinct","실제 원문",randomUUID());
    claimBusMessage(dir,message.id);
    const job={id:message.id,role:"Instinct" as const,body:busWireMessage(message,session),
      origin:{runId:"bus:"+session.id,stepId:message.id,title:session.title}};
    assert.throws(()=>queueBrowserJob(dir,{...job,body:job.body+"수정"}));
    assert.throws(()=>queueBrowserJob(dir,{...job,role:"Dot"}));
    assert.throws(()=>queueBrowserJob(dir,{...job,origin:{...job.origin,runId:"bus:"+randomUUID()}}));
    queueBrowserJob(dir,job);queueBrowserJob(dir,job);
    assert.equal(browserJobs(dir).length,1);
    setBusActive(dir,session.id,false);
    assert.throws(()=>queueBrowserJob(dir,job));
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("all three Android extractors feed their actual packet format into the direct adapter",async()=>{
  for(const role of ["Cue","Pickle","Vooy"] as const){
    const dir=mkdtempSync(join(tmpdir(),"autoss-direct-android-"));
    try {
      const session=createBusSession(dir,{id:randomUUID(),projectId:"hub",title:role+" 계약 검증",participants:[role]});
      const message=enqueueOwnerMessage(dir,session.id,role,"실제 앱 계약 확인",randomUUID());
      claimBusMessage(dir,message.id);
      const packet=`AH-DONE ${message.id} ${role}\nrequest_id: ${message.id}\n원문 그대로 보관\nAH-END`;
      const app={package:androidApps[role],response:{className:role==="Cue"?"android.view.View":"android.widget.TextView",resource:"",description:""}};
      const body=busWireMessage(message,session);
      const job:AndroidJob={id:message.id,role,body,wireText:body,wireFormat:"readable",at:message.at,state:"submitted",
        device:{runtime:"app-player",serial:"127.0.0.1:5555",package:app.package},
        origin:{runId:"bus:"+session.id,stepId:message.id,title:session.title,from:"team"}};
      const text=packet.replaceAll("\n","&#10;");
      const bubbleClass=role==="Vooy"?"android.widget.Button":app.response.className;
      const tree=`<node package="${app.package}" class="android.widget.ScrollView" content-desc="대화 내용" scrollable="true"><node package="${app.package}" class="${bubbleClass}" text="${text}" content-desc="${text}"/></node>`;
      const extracted=extractAndroidReply(androidNodes(tree),app,job);
      assert.equal(extracted,packet,role+" extractor");
      writeTeamJson(dir,"android-bridge.json",{runtime:"app-player",serial:"127.0.0.1:5555",apps:{[role]:app}});
      writeTeamJson(dir,"android-jobs.json",[{...job,state:"reply",reply:extracted,replyAt:new Date().toISOString()}]);
      const result=await directAgentRegistry(dir).get(role).observe(message,session);
      assert.ok(result.receipt,role+" direct receipt");
      receiveBusReceipt(dir,message.id,result.receipt!);
      assert.equal(readBus(dir).messages[0].answer,"원문 그대로 보관");
    }finally{rmSync(dir,{recursive:true,force:true});}
  }
});


test('observing a missing Android job preserves the actual preflight failure without sending',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'autoss-android-preflight-'));
 try{
  const session=createBusSession(dir,{id:randomUUID(),projectId:'hub',title:'preflight',participants:['Vooy']});
  const message=enqueueOwnerMessage(dir,session.id,'Vooy','test',randomUUID());
  const issue='Android 앱 열기 실패 · com.vooy.mobile';
  const result=await directAgentRegistry(dir).get('Vooy').observe({...message,delivery:'uncertain',issue},session);
  assert.deepEqual(result,{delivery:'uncertain',issue});
 }finally{rmSync(dir,{recursive:true,force:true});}
});
