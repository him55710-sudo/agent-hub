import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { androidNodes, androidWireText, sendAndroidMessage, connectAndroid, androidLock, readAndroidReply, verifyAndroidChat, extractAndroidReply, selectAndroidElement, focusedAndroidPackage, observeAndroidReplies, androidJobs, androidMessageVisible, androidBusy, androidDeviceConfig, useSharedAndroidDevice, verifyJobDevice, type AndroidJob } from "../src/lib/android-bridge";
import { androidEnvironment, androidExecutable } from "../src/lib/android-runtime";
import { completedPacket } from "../src/lib/project-plan";
import { androidInputArtifact } from "../src/lib/android-input";
import { cueReplyGroups, cuePacketGroups, cuePagedPacket, mergeCueReplyPages, pickleReplyGroups, pickleReplyBlocks, picklePagedPacket, vooyReplyBlocks, mergeAndroidReplyPages, vooyPacket } from "../src/lib/android-bridge";
import { waitAndroidChat } from "../src/lib/android-bridge";
import {conversationScrollX,hasPagedAndroidReply,mergePickleReplyPages,replyScrollX} from "../src/lib/android-bridge";
import {contextAcknowledged} from "../src/lib/android-bridge";
import {recentAndroidChat} from "../src/lib/android-bridge";

test("an unrelated completed Cue bubble does not hold the device for paged history scanning",()=>{
 const app={package:"ai.manus.agents"},id="11111111-1111-1111-1111-111111111111";
 const xml='<node package="ai.manus.agents" class="android.widget.ScrollView"><node package="ai.manus.agents" class="android.view.View" content-desc="AH-DONE 22222222-2222-2222-2222-222222222222 Cue&#10;old result&#10;AH-END"/></node>';
 assert.equal(hasPagedAndroidReply(androidNodes(xml),app,{id} as AndroidJob,[]),false);
 assert.equal(hasPagedAndroidReply(androidNodes(xml.replaceAll("22222222-2222-2222-2222-222222222222",id)),app,{id} as AndroidJob,[]),true);
});

test("Cue's merged incoming accessibility leaf yields the exact receipt while timestamped outgoing bubbles do not",()=>{
 const id="3b1ad46d-efa2-4965-a3e4-7fa8655397f0";
 const packet=`AH-DONE ${id} Cue\nKIRIO-E2E-CUE의 계산 결과는 17+26=43입니다.\nAH-END`;
 const wire=`AUTOSS Hub가 Cue에게 전달하는 요청입니다.\n17+26 계산 요청 ${id}`;
 const job={id,role:"Cue",wireFormat:"readable",body:"연결 확인",wireText:wire,origin:{runId:"project",stepId:id}} as AndroidJob;
 const app={package:"ai.manus.agents",response:{className:"android.view.View",resource:"",description:""}};
 const leaf=(value:string)=>`<node package="ai.manus.agents" class="android.view.View" content-desc="${value}"/>`;
 const screen=(body:string)=>androidNodes(`<node package="ai.manus.agents" class="android.widget.ScrollView">${body}</node>`);
 const outgoing=leaf("4:29 오전\n"+wire+"\n"+packet);
 assert.equal(extractAndroidReply(screen(outgoing+leaf(packet)),app,job,[wire]),packet);
 assert.equal(extractAndroidReply(screen(outgoing),app,job,[wire]),undefined);
 assert.equal(extractAndroidReply(screen(leaf(packet.replace(id,"7db4801b-1f1c-4cc5-90f9-f860ff8ad352"))),app,job,[wire]),undefined);
});
test("Cue's actual split-line acknowledgement keeps its original body and exact message nonce",()=>{
 const id="e286e0b8-cc07-2bdf-59bf-17b30e8759a7",body=`제공된 초안을 대조하겠습니다\nAH-CONTEXT-OK\nrequest_id: ${id}`;
 const job={id,role:"Cue",body:"참고 자료 5 · 업무 번호 root",wireText:"outgoing",origin:{runId:"run",stepId:"root"}} as AndroidJob;
 const app={package:"ai.manus.agents",response:{className:"android.view.View",resource:"",description:""}};
 const screen=(parts:string[])=>androidNodes('<node package="ai.manus.agents" class="android.widget.ScrollView"><node package="ai.manus.agents">'+parts.map(text=>'<node package="ai.manus.agents" class="android.view.View" text="'+text+'"/>').join('')+'</node></node>');
 assert.equal(extractAndroidReply(screen(body.split('\n')),app,job),body);
 assert.equal(extractAndroidReply(screen(body.replace(id,"other").split('\n')),app,job),undefined);
 assert.equal(contextAcknowledged(`AH-CONTEXT-OK\nrequest_id: ${id}\nrequest_id: other`,id),false);
 assert.equal(contextAcknowledged(`AH-CONTEXT-OK ${id}\nrequest_id: other`,id),false);
 assert.equal(contextAcknowledged(`AH-DONE ${id} Cue\nAH-CONTEXT-OK\nrequest_id: ${id}`,id),false);
 assert.equal(extractAndroidReply(screen([`Agent Hub owner request ${id}`,"AH-CONTEXT-OK",`request_id: ${id}`]),app,job),undefined);
 const combined=`AH-CONTEXT-OK\nrequest_id: ${id}`;
 const merged='<node package="ai.manus.agents" class="android.view.View" text="'+combined.replaceAll("\n","&#10;")+'"/>';
 const chat='<node package="ai.manus.agents" class="android.widget.ScrollView">'+merged+'</node>';
 assert.equal(extractAndroidReply(androidNodes(chat),app,job),combined);
 assert.equal(extractAndroidReply(androidNodes(merged),app,job),undefined);
 assert.equal(extractAndroidReply(androidNodes(chat),app,job,[combined]),undefined);
});
test("Cue accepts an exact bare nonce on the second acknowledgement line without accepting echoes",()=>{
 const id="34a3ea13-2151-4752-e1fa-f0a973bb9d09",body=`AH-CONTEXT-OK\n${id}`;
 const job={id,role:"Cue",body:"참고 자료 2 · 업무 번호 root",wireText:"outgoing",origin:{runId:"run",stepId:"root"}} as AndroidJob;
 const app={package:"ai.manus.agents",response:{className:"android.view.View",resource:"",description:""}};
 const leaf=(text:string)=>'<node package="ai.manus.agents" class="android.view.View" content-desc="'+text.replaceAll("\n","&#10;")+'"/>';
 const chat=(content:string)=>androidNodes('<node package="ai.manus.agents" class="android.widget.ScrollView">'+content+'</node>');
 assert.equal(contextAcknowledged(body,id),true);
 assert.equal(contextAcknowledged(body.replace(id,"other"),id),false);
 assert.equal(contextAcknowledged(body+"\nother",id),false);
 assert.equal(contextAcknowledged("Owner request\n"+body,id),false);
 assert.equal(extractAndroidReply(chat(leaf(body)),app,job),body);
 assert.equal(extractAndroidReply(chat('<node package="ai.manus.agents">'+leaf("AH-CONTEXT-OK")+leaf(id)+'</node>'),app,job),body);
 assert.equal(extractAndroidReply(chat(leaf("AH-CONTEXT-OK")+leaf(id)),app,job),undefined);
 assert.equal(extractAndroidReply(chat(leaf(body)),app,job,[body]),undefined);
 assert.equal(extractAndroidReply(androidNodes(leaf(body)),app,job),undefined);
});
test("Pickle paging fills observed clipped labels without guessing across conflicting paragraphs",()=>{
 const a="first actual substantial paragraph ".repeat(3),b="second actual substantial paragraph ".repeat(3);
 const old=["AH-DONE id Pickle","ARTIFACT:","1.",a,b],next=["ARTIFACT:",a,"VERIFIED:",b,"AH-END"];
 assert.deepEqual(mergePickleReplyPages(old,next),["AH-DONE id Pickle","ARTIFACT:","1.",a,"VERIFIED:",b,"AH-END"]);
 assert.equal(mergePickleReplyPages([a,"conflicting old",b],[a,"conflicting new",b]),undefined);
 assert.equal(mergePickleReplyPages([a,b],[b,a]),undefined);
 assert.equal(mergePickleReplyPages(["AH-DONE id Pickle",a],[b,"AH-END unrelated"]),undefined);
});
test("Vooy table cells are preserved in displayed row order inside the authenticated chat",()=>{
 const nodes=androidNodes('<node package="com.vooy.mobile" class="android.widget.ScrollView" content-desc="대화 내용"><node package="com.vooy.mobile" class="android.widget.HorizontalScrollView"><node package="com.vooy.mobile" class="android.widget.TextView" text="접수" bounds="[44,100][221,140]"/><node package="com.vooy.mobile" class="android.widget.TextView" text="요청 ID 근거" bounds="[256,100][433,140]"/><node package="com.vooy.mobile" class="android.widget.TextView" text="확인됨" bounds="[681,100][858,140]"/></node><node package="com.vooy.mobile" class="android.widget.Button" content-desc="AH-END" bounds="[24,200][876,240]"/></node><node package="com.vooy.mobile" class="android.widget.TextView" text="outside chat" bounds="[0,0][20,20]"/>');
 assert.deepEqual(vooyReplyBlocks(nodes),["접수","요청 ID 근거","확인됨","AH-END"]);
});
test("a genuine Pickle tail still triggers paging when it quotes the shared evidence verbatim",()=>{
 const quote="Hub가 여섯 원문을 실제 Notion 본문과 대조해 일치를 확인했습니다.".repeat(3);
 const nodes=androidNodes('<node package="com.pickle.client" scrollable="true"><node package="com.pickle.client"><node package="com.pickle.client" class="android.widget.TextView" text="'+quote+'"/><node package="com.pickle.client" class="android.widget.TextView" text="AH-END"/></node></node>');
 const app={package:"com.pickle.client"},job={id:"request"} as AndroidJob;
 assert.equal(hasPagedAndroidReply(nodes,app,job,["outgoing shared evidence: "+quote]),true);
 assert.equal(picklePagedPacket(pickleReplyBlocks(nodes,[]),job),undefined);
});
test("Pickle scrolling stays inside the real message column on wide desktop layouts",()=>{
 const nodes=androidNodes('<node package="com.pickle.client" class="android.view.View" scrollable="true" bounds="[120,0][1600,900]"><node package="com.pickle.client" class="android.widget.TextView" text="actual message" bounds="[158,100][800,450]"/></node>');
 assert.equal(conversationScrollX(nodes,nodes[0]),479);
 assert.ok(conversationScrollX(nodes,nodes[0])!<800);
});

test("Pickle receipt preserves the whole message without including adjacent messages",()=>{
  const app={package:"com.pickle.client",response:{className:"android.widget.TextView",resource:"",description:""}}, job={id:"pickle-id",body:"request",wireText:"Agent Hub owner request pickle-id",origin:{runId:"project"}} as AndroidJob;
  const xml='<node package="com.pickle.client"><node package="com.pickle.client"><node package="com.pickle.client" class="android.widget.TextView" text="AH-DONE abc-123 Pickle&#10;request_id: pickle-id"/><node package="com.pickle.client" class="android.widget.TextView" text="검수 결과"/><node package="com.pickle.client" class="android.widget.TextView" text="AH-END"/></node><node package="com.pickle.client"><node package="com.pickle.client" class="android.widget.TextView" text="unrelated private message"/></node></node>';
  const nodes=androidNodes(xml);
  assert.equal(extractAndroidReply(nodes,app,job),'AH-DONE abc-123 Pickle\nrequest_id: pickle-id\n검수 결과\nAH-END');
  assert.equal(extractAndroidReply(androidNodes(xml.replace('text="AH-END"','text="still writing"')),app,job),undefined);
  const ack=xml.replace("AH-DONE abc-123 Pickle&#10;request_id: pickle-id","AH-CONTEXT-OK pickle-id");
  assert.equal(extractAndroidReply(androidNodes(ack),app,{...job,body:"Context part 1"}),"AH-CONTEXT-OK pickle-id");
  assert.equal(extractAndroidReply(androidNodes(ack),app,{...job,id:"wrong-id",body:"Context part 1"}),undefined);
  const group=pickleReplyGroups(nodes,[]).find(g=>g.includes("AH-END"))!;
  const joined=mergeAndroidReplyPages(group.slice(0,2),group.slice(1))!;
  assert.equal(picklePagedPacket(joined,{...job,id:"abc-123",body:"",role:"Pickle"}),undefined);
  const splitRequest={...job,body:"최종 회신은 첫 줄 AH-DONE aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa Pickle"};
  const receipt=joined.map(t=>t.replace("AH-DONE abc-123","AH-DONE aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"));
  assert.equal(picklePagedPacket(receipt,splitRequest),receipt.join("\n"));
});

test("Vooy reply scrolling uses the bound message column on a wide desktop viewport", () => {
  const p = "com.vooy.mobile";
  const nodes = androidNodes(`<node package="${p}" class="android.widget.FrameLayout">
    <node package="${p}" class="android.widget.TextView" text="Unrelated screen chrome" bounds="[0,48][1600,110]"/>
    <node package="${p}" class="android.widget.ScrollView" content-desc="대화 내용" scrollable="true" bounds="[0,48][1600,900]">
      <node package="${p}" class="android.widget.Button" content-desc="Scheduled reminder" bounds="[24,601][658,658]">
        <node package="${p}" class="android.widget.TextView" text="Scheduled reminder" bounds="[42,613][640,646]"/>
      </node>
    </node>
  </node>`);
  const view = nodes.find(node => node.description === "대화 내용")!;
  assert.equal(replyScrollX(nodes, view, {package:p}, [0,48,1600,900]), 341);
  assert.equal(replyScrollX(nodes, {...view,description:"Other area"}, {package:p}, [0,48,1600,900]), 800);
  assert.equal(replyScrollX(nodes, view, {package:"ai.manus.agents"}, [0,48,1600,900]), 800);
});
test("a paged Cue reply requires an overlapping message, its header, nonce and exact end",()=>{
 const group=(chunks:string[])=>androidNodes('<node package="ai.manus.agents" class="android.widget.ScrollView"><node package="ai.manus.agents" class="android.view.View">'+chunks.map(t=>'<node package="ai.manus.agents" class="android.view.View" text="'+t.replaceAll("\n","&#10;")+'"/>').join("")+"</node></node>");
 const job={id:"abc-123"} as AndroidJob;
 const tail=cueReplyGroups(group(["actual middle","request_id: abc-123\nAH-END"]),[])[0];
 assert.equal(cuePagedPacket(tail,job),undefined);
 const head=cueReplyGroups(group(["AH-DONE abc-123 Cue","actual middle"]),[])[0];
 const joined=mergeAndroidReplyPages(head,tail)!;
 assert.equal(cuePagedPacket(joined,job),joined.join("\n"));
 assert.equal(cuePagedPacket(joined,{...job,id:"different"}),undefined);
 assert.equal(cueReplyGroups(group(["Agent Hub owner request.","request_id: abc-123\nAH-END"]),[]).length,0);
});
test("Cue can put the review and its end marker in adjacent reply bubbles across viewports", () => {
  const id = "12345678-1234-1234-1234-123456789abc";
  const job = {id,role:"Cue",body:"검토"} as AndroidJob;
  const header = `AH-DONE ${id} Cue\nrequest_id: ${id}`;
  const review = "VERIFIED: 실제 지역 자료의 항목을 원본과 대조하고 해당 범위를 별도로 기록했습니다.";
  const tail = "Notion 원문 기록에 근거를 반영했습니다.\nAH-END";
  const row = (text:string, y:number, x=48, right=1319) => '<node package="ai.manus.agents" class="android.view.View">' +
    `<node package="ai.manus.agents" class="android.view.View" bounds="[${x},${y}][${right},${y+100}]" text="${text.replaceAll("\n","&#10;")}"/>` + "</node>";
  const view = (...rows:string[]) => androidNodes('<node package="ai.manus.agents" class="android.widget.ScrollView" bounds="[0,0][1600,780]">' + rows.join("") + '</node>');
  const older = cuePacketGroups(view(row(header,0),row(review,120)),[]);
  const newer = cuePacketGroups(view(row(review,0),row(tail,120)),[]);
  const cueApp = {package:"ai.manus.agents"};
  assert.equal(hasPagedAndroidReply(view(row(header,0),row(review,120)),cueApp,job,[]),true);
  assert.equal(hasPagedAndroidReply(view(row(header,0),row(review,120)),cueApp,{...job,id:"another"},[]),false);
  assert.equal(hasPagedAndroidReply(view(row(review,0),row(tail,120)),cueApp,job,[]),true);
  assert.deepEqual(older,[[header,review]]);
  assert.deepEqual(newer,[[review,tail]]);
  const joined = mergeAndroidReplyPages(older[0],newer[0])!;
  assert.equal(cuePagedPacket(joined,job),[header,review,tail].join("\n"));
  assert.equal(cuePagedPacket(joined,{...job,id:"another"}),undefined);
  assert.equal(cuePagedPacket([header,"request_id: old",review,tail],job),undefined);
  assert.equal(cuePagedPacket([header,"AH-DONE other Cue",review,tail],job),undefined);
  assert.deepEqual(cuePacketGroups(view(row(header,0),row("사용자가 입력한 말",120,300,1575),row(tail,240)),[]),
    [[header],["사용자가 입력한 말"],[tail]]);
  assert.deepEqual(cuePacketGroups(view(row(header,0),row("known quoted outgoing",120),row(tail,240)),["known quoted outgoing"]),
    [[header],[tail]]);
});
test("Cue joins a unique unchanged line when a scroll changes its accessibility node boundaries", () => {
  const id = "12345678-1234-1234-1234-123456789abc";
  const job = {id,role:"Cue",body:"검토"} as AndroidJob;
  const header = `AH-DONE ${id} Cue\n[request_id: ${id}]`;
  const shared = "VERIFIED: 동일 문장을 두 화면에서 다시 확인했으며 날짜와 데이터 항목과 요청 범위를 대조해 검토 대상과 공모전에서 사용할 수 있는 근거를 별도로 기록했습니다.";
  const before = [header, "첫 번째 검토 결과\n" + shared];
  const after = [shared, "마지막 확인 항목\nAH-END"];
  assert.equal(mergeAndroidReplyPages(before,after),undefined);
  assert.equal(cuePagedPacket(mergeCueReplyPages(before,after)!,job),
    [header,"첫 번째 검토 결과",shared,"마지막 확인 항목","AH-END"].join("\n"));
  assert.equal(mergeCueReplyPages([header,"다른 원문\n동일"],["동일","종료\nAH-END"]),undefined);
  assert.equal(mergeCueReplyPages([header,shared+"\n"+shared],after),undefined);
  assert.equal(mergeCueReplyPages(before,[shared.replace("동일 문장","수정 문장"),after[1]]),undefined);
});
test("Cue reads a reply end below an extra wrapper around inline Notion links", () => {
  const id = "12345678-1234-1234-1234-123456789abc";
  const job = {id,role:"Cue",body:"검토"} as AndroidJob;
  const packet = `AH-DONE ${id} Cue\nrequest_id: ${id}\nVERIFIED: 공개 원문 대조`;
  const p = "ai.manus.agents";
  const view = (children: string) => `<node package="${p}" class="android.view.View">${children}</node>`;
  const text = (value: string) => `<node package="${p}" class="android.view.View" bounds="[48,30][920,530]" text="${value.replaceAll("\n","&#10;")}"/>`;
  const link = `<node package="${p}" class="android.widget.Button" bounds="[69,578][240,627]" text="Notion 원문 기록"/>`;
  const end = "Notion에 기록했습니다.\nAH-END";
  const nodes = androidNodes(`<node package="${p}" class="android.widget.ScrollView" bounds="[0,0][1600,780]">${view(text(packet))}${view(view(link + text(end)))}</node>`);
  const groups = cuePacketGroups(nodes, []);
  assert.deepEqual(groups, [[packet, "Notion 원문 기록", end]]);
  assert.equal(cuePagedPacket(groups[0], job), [packet, "Notion 원문 기록", end].join("\n"));
  assert.equal(cuePagedPacket(groups[0], {...job, id:"different"}), undefined);
  assert.equal(cuePacketGroups(nodes, [end]).flat().includes(end), false);
});
test("Pickle's separate paragraph bubbles are ordered on screen and bounded by the exact receipt",()=>{
 const id="12345678-1234-1234-1234-123456789abc",job={id,role:"Pickle",body:"request"} as AndroidJob;
 const paragraph=(text:string,y:number)=>'<node package="com.pickle.client" class="android.view.View"><node package="com.pickle.client" class="android.widget.TextView" bounds="[138,'+y+'][800,'+(y+80)+']" text="'+text.replaceAll("\n","&#10;")+'"/></node>';
 const screen=(content:string)=>androidNodes('<node package="com.pickle.client" scrollable="true">'+content+'</node>');
 const header=`AH-DONE ${id} Pickle\n[request_id: ${id}]`;
 const first=pickleReplyBlocks(screen(paragraph("ARTIFACT: actual check",500)+paragraph(header,300)),["instructions quoting ARTIFACT: actual check"]);
 assert.deepEqual(first,[header,"ARTIFACT: actual check"]);
 const last=pickleReplyBlocks(screen(paragraph("unrelated later message",700)+paragraph("AH-END",500)+paragraph("ARTIFACT: actual check",300)),[]);
 const all=mergeAndroidReplyPages(first,last)!;
 assert.equal(picklePagedPacket(all,job),header+"\nARTIFACT: actual check\nAH-END");
 assert.equal(picklePagedPacket(all,{...job,id:"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}),undefined);
 assert.deepEqual(pickleReplyBlocks(screen(paragraph("quoted outgoing",300)),["quoted outgoing"]),[]);
});
test("a Cue ballot glued to its own header keeps the original app envelope", () => {
  const id = "12345678-1234-1234-1234-123456789abc";
  const footer = "AH-END";
  const merged = `AH-DONE ${id} Cue — VOTE: YES\nVERIFIED: 가상 예시 규칙 확인\nrequest_id: ${id}\n${footer}`;
  const job = {id,role:"Cue",wireFormat:"readable",body:"내부 초안 검증",wireText:"AUTOSS 전달",origin:{runId:"project",stepId:id}} as AndroidJob;
  assert.equal(cuePagedPacket(merged.split("\n"),job),merged);
  assert.equal(cuePagedPacket(merged.replace(footer,"").split("\n"),job),undefined);
  assert.equal(completedPacket(merged,id,"Cue")?.split("\n")[0],"VOTE: YES");
  assert.equal(completedPacket(merged,"unrelated","Cue"),undefined);
});

test("a short readable Cue reply binds its original request header while recovery jobs still require their own nonce",()=>{
 const id="12345678-1234-1234-1234-123456789abc";
 const packet="AH-DONE "+id+" Cue\n한국어 요청 수신 확인\nAH-END";
 const xml='<node package="ai.manus.agents" class="android.widget.ScrollView"><node package="ai.manus.agents" class="android.view.View"><node package="ai.manus.agents" class="android.view.View" text="'+packet.replaceAll("\n","&#10;")+'"/></node></node>';
 const app={package:"ai.manus.agents",response:{resource:"",className:"android.view.View",description:""}};
 const job={id,role:"Cue",wireFormat:"readable",body:"연결 확인",wireText:"AUTOSS 요청",origin:{runId:"project",stepId:id}} as AndroidJob;
 assert.equal(extractAndroidReply(androidNodes(xml),app,job),packet);
 assert.equal(extractAndroidReply(androidNodes(xml.replace('text="AH-DONE','text="접수했어요&#10;AH-DONE')),app,job),packet);
 assert.equal(extractAndroidReply(androidNodes(xml),app,{...job,id:"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}),undefined);
 assert.equal(extractAndroidReply(androidNodes(xml),app,{...job,wireFormat:undefined}),undefined);
 assert.equal(extractAndroidReply(androidNodes(xml),app,job,[packet]),undefined);
});
test("a readable final context chunk can receive its exact parent result without another request",()=>{
 const root="12345678-1234-1234-1234-123456789abc",id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
 const packet=`AH-DONE ${root} Cue\nrequest_id: ${root}\n실제 독립 제안\nAH-END`;
 const xml='<node package="ai.manus.agents" class="android.widget.ScrollView"><node package="ai.manus.agents" class="android.view.View"><node package="ai.manus.agents" class="android.view.View" text="'+packet.replaceAll("\n","&#10;")+'"/></node></node>';
 const app={package:"ai.manus.agents",response:{resource:"",className:"android.view.View",description:""}};
 const job={id,role:"Cue",wireFormat:"readable",body:`참고 자료 3 · 업무 번호 ${root}\n최종 회신은 첫 줄 AH-DONE ${root} Cue, 결과를 쓰세요.`,wireText:"마지막 자료",origin:{runId:"project",stepId:root}} as AndroidJob;
 assert.equal(extractAndroidReply(androidNodes(xml),app,job),packet);
 assert.equal(extractAndroidReply(androidNodes(xml),app,{...job,body:`참고 자료 1 · 업무 번호 ${root}`}),undefined);
 assert.equal(extractAndroidReply(androidNodes(xml),app,{...job,origin:{...job.origin!,stepId:id}}),undefined);
 assert.equal(extractAndroidReply(androidNodes(xml),app,job,[packet]),undefined);
 assert.equal(cuePagedPacket(packet.split("\n"),job),packet);
});
test("Vooy's virtualized reply requires overlapping pages and the complete correlated packet",()=>{
  const header="AH-DONE abc-123 Vooy\nrequest_id: peer-id\nVOOY_TEAM_OK",middle="2., 미확인 항목",tail="3., 다음 확인\nAH-END, 5:41 AM";
  const xml=(body:string)=>`<hierarchy><node package="com.vooy.mobile" class="android.widget.ScrollView" content-desc="대화 내용">${body}</node><node package="com.vooy.mobile" class="android.widget.Button" content-desc="unrelated control"/></hierarchy>`;
  const bubble=(text:string)=>`<node package="com.vooy.mobile" class="android.widget.Button" content-desc="${text.replace(/\n/g,'&#10;')}"/>`;
  const job={id:"peer-id",role:"Vooy",origin:{runId:"project"}} as AndroidJob;
  const bottom=vooyReplyBlocks(androidNodes(xml(bubble(tail))));
  assert.deepEqual(bottom,[tail]);
  const artifact="가상 검증 사례\nAH-END";
  const visibleFooter=vooyReplyBlocks(androidNodes(xml(bubble(artifact+"\uFFFC, 1:16\u202fPM"))));
  const clippedFooter=vooyReplyBlocks(androidNodes(xml(bubble(artifact+"\uFFFC"))));
  assert.deepEqual(mergeAndroidReplyPages([middle,...clippedFooter],visibleFooter),[middle,artifact]);
  const chip=bubble("톱니바퀴 1명").replace("<node ", '<node bounds="[808,159][876,195]" ');
  assert.deepEqual(vooyReplyBlocks(androidNodes(xml(bubble(middle)+chip))),[middle]);
  const position=(text:string,y:number)=>bubble(text).replace("<node ", `<node bounds="[24,${y}][840,${y+45}]" `);
  assert.deepEqual(vooyReplyBlocks(androidNodes(xml(position(middle,500)+position("older ack",180)))),["older ack",middle]);
  assert.equal(vooyPacket(bottom,job),undefined);
  const center=mergeAndroidReplyPages([middle,tail],bottom)!;
  const full=mergeAndroidReplyPages([header,middle],center)!;
  assert.equal(vooyPacket(full,job),[header,middle,"3., 다음 확인\nAH-END"].join("\n"));
  assert.equal(mergeAndroidReplyPages(["disjoint other reply"],bottom),undefined);
  assert.equal(vooyPacket(full,{...job,id:"different-request"}),undefined);
  assert.equal(vooyPacket([header],job),undefined);
  assert.deepEqual(vooyReplyBlocks(androidNodes(xml(bubble("Agent Hub owner request peer-id")))),[]);
});

test("Unicode requests preserve Korean, emoji and shell punctuation", () => {
  const body = "피클 확인 😊 ' \" $() ` & %s \\ 경로\n다음 줄";
  const wire = androidWireText("check-123", body);
  assert.match(wire, /^[\x20-\x7e]+$/);
  assert.ok(!wire.includes("%"));
  assert.deepEqual(JSON.parse(wire.slice(wire.indexOf("{"))), { request_id: "check-123", text: body });
});

test("the native paste path preserves the same request with fewer characters",()=>{
  const body="한국어 입력과 이모지 😊, 따옴표 ' \" 및 %s를 그대로 전달합니다.";
  const unicode=androidWireText("unicode-id",body,true),ascii=androidWireText("unicode-id",body);
  assert.ok(unicode.length<ascii.length);
  assert.deepEqual(JSON.parse(unicode.slice(unicode.indexOf("{"))),{request_id:"unicode-id",text:body});
  assert.ok(androidInputArtifact()?.path.endsWith("agenthub-input.jar"));
});

test("password values and descriptions are excluded from hierarchy output", () => {
  const nodes = androidNodes('<node text="비밀" content-desc="비밀" password="true" class="android.widget.EditText"/><node text="a &amp; b &quot;x&quot; &#54620;" package="com.pickle.client"/>');
  assert.equal(nodes[0].text, "");
  assert.equal(nodes[0].description, "");
  assert.equal(nodes[1].text, 'a & b "x" 한');
});

test("Android's single-quoted XML text preserves a composed JSON draft",()=>{
  const wire=androidWireText("request-id","연결 확인");
  const xml=`<node class="android.widget.EditText" package="com.pickle.client" text='${wire}'/>`;
  assert.equal(androidNodes(xml)[0].text,wire);
});

test("class-only chat controls require the verified chat context",()=>{
  const app={package:"com.pickle.client",requiredMarkers:["첨부 추가","채팅"]};
  const nodes=androidNodes('<node package="com.pickle.client" content-desc="첨부 추가"/><node package="com.pickle.client" text="채팅"/>');
  assert.equal(verifyAndroidChat(nodes,app).length,2);
  assert.throws(()=>verifyAndroidChat(nodes.slice(1),app),/채팅 화면/);
  assert.throws(()=>verifyAndroidChat(androidNodes('<node package="com.pickle.client" password="true"/>'),app),/로그인/);
});

test("app startup waits for the same saved chat markers and stops on authentication or a wrong chat",async()=>{
  const app={package:"ai.manus.agents",requiredMarkers:["Lago","음성 통화"]};
  const ready=androidNodes('<node package="ai.manus.agents" content-desc="Lago"/><node package="ai.manus.agents" content-desc="음성 통화"/>');
  let reads=0,pauses=0;
  assert.deepEqual(await waitAndroidChat(async()=>++reads===1?[]:ready,app,async()=>{pauses++;}),ready);
  assert.equal(reads,2);assert.equal(pauses,1);
  reads=0;await assert.rejects(waitAndroidChat(async()=>{reads++;return ready.slice(0,1);},app,async()=>{}),/채팅 화면/);assert.equal(reads,3);
  reads=0;await assert.rejects(waitAndroidChat(async()=>{reads++;return androidNodes('<node package="ai.manus.agents" password="true"/>');},app,async()=>{throw Error("must not retry authentication");}),/로그인/);assert.equal(reads,1);
});

test("Cue's unnamed send icon is located relative to the current input",()=>{
  const nodes=androidNodes('<node class="android.widget.EditText" bounds="[266,381][1327,549]"/><node class="android.widget.ImageView" clickable="true" bounds="[266,553][320,607]"/><node class="android.widget.ImageView" clickable="true" bounds="[1214,553][1268,607]"/><node class="android.widget.ImageView" clickable="true" bounds="[1280,553][1334,607]"/>');
  const selector={className:"android.widget.ImageView",resource:"",description:"",anchor:"input-bottom-right" as const};
  assert.equal(selectAndroidElement(nodes,selector).index,3);
  assert.throws(()=>selectAndroidElement(nodes.slice(0,3),selector),/하나로/);
  assert.throws(()=>selectAndroidElement([...nodes,{...nodes[3],index:4}],selector),/겹칩니다/);
});

test("Flutter reply descriptions are read without treating an outgoing JSON fragment as a reply",()=>{
  const id="receipt-123",wire=androidWireText(id,"요청 확인"),job={id,wireText:wire,body:"요청 확인"} as AndroidJob;
  const app={package:"ai.manus.agents",response:{className:"android.view.View",resource:"",description:""}};
  const outgoing=androidNodes(`<node package="ai.manus.agents" class="android.view.View" text='${wire.slice(wire.indexOf("{"))}'/>`);
  assert.equal(extractAndroidReply(outgoing,app,job),undefined);
  const response=androidNodes('<node package="ai.manus.agents" class="android.view.View" content-desc="CUE_NATIVE_OK receipt-123"/>');
  assert.equal(extractAndroidReply(response,app,job),"CUE_NATIVE_OK receipt-123");
});
test("a later outgoing quote cannot impersonate an old Cue reply or overwrite a complete receipt",()=>{
 const id="old-receipt-id",wire=androidWireText(id,"old request",true),job={id,role:"Cue",wireText:wire,body:"old request",state:"reply",reply:`AH-DONE abc-123 Cue\nrequest_id: ${id}\noriginal result\nAH-END`,origin:{runId:"project"}} as AndroidJob;
 const quoted=`quoted ${id} in a later outgoing context message`,later=androidWireText("new-id",quoted,true),app={package:"ai.manus.agents",response:{className:"android.view.View",resource:"",description:""}};
 const nodes=androidNodes(`<node package="ai.manus.agents" class="android.view.View" content-desc="${quoted}"/>`);
 assert.equal(extractAndroidReply(nodes,app,job,[wire,later]),undefined);
 const dir=mkdtempSync(join(tmpdir(),"agenthub-cue-receipt-"));
 try {writeFileSync(join(dir,"android-bridge.json"),JSON.stringify({serial:"127.0.0.1:6610",apps:{Cue:app}}));writeFileSync(join(dir,"android-jobs.json"),JSON.stringify([job]));observeAndroidReplies(dir,"Cue",nodes);assert.equal(androidJobs(dir)[0].reply,job.reply);}
 finally {rmSync(dir,{recursive:true,force:true});}
});

test("a persisted request is not sent again and cannot change recipients", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agenthub-adb-test-"));
  try {
    const job = { id: "saved", role: "Pickle", body: "검증", state: "uncertain" };
    writeFileSync(join(dir, "android-jobs.json"), JSON.stringify([job]));
    assert.deepEqual(await sendAndroidMessage(dir, "saved", "Pickle", "검증"), job);
    await assert.rejects(sendAndroidMessage(dir, "saved", "Cue", "검증"), /식별자/);
    await assert.rejects(sendAndroidMessage(dir, "saved", "Pickle", "다른 요청"), /식별자/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("nonlocal ADB addresses are rejected before any connection", async () => {
  for (const target of ["0.0.0.0:5555", "192.168.1.2:5555", "127.0.0.1:99999", "localhost:5555"]) {
    await assert.rejects(connectAndroid(tmpdir(), target), /로컬|설치/);
    await assert.rejects(connectAndroid(tmpdir(), target, "sdk", "Pickle"), /로컬/);
  }
});

test("Google Android Emulator uses its SDK and a dedicated local ADB server", async t => {
  const directory = mkdtempSync(join(tmpdir(), "agenthub-sdk-adb-"));
  const path = join(directory, process.platform === "win32" ? "adb.exe" : "adb");
  const environment = { ...process.env };
  t.after(() => {
    for (const name of ["AGENT_HUB_SDK_ADB_PATH", "AGENT_HUB_ADB_SERVER_PORT", "ADB_SERVER_SOCKET", "ANDROID_ADB_SERVER_ADDRESS"]) {
      if (environment[name] === undefined) delete process.env[name];
      else process.env[name] = environment[name];
    }
    rmSync(directory, { recursive: true, force: true });
  });
  writeFileSync(path, "SDK test fixture");
  process.env.AGENT_HUB_SDK_ADB_PATH = path;
  process.env.AGENT_HUB_ADB_SERVER_PORT = "15037";
  process.env.ADB_SERVER_SOCKET = "tcp:example.invalid:5037";
  process.env.ANDROID_ADB_SERVER_ADDRESS = "example.invalid";
  assert.equal(await androidExecutable("sdk"), path);
  const sdk = androidEnvironment("sdk");
  assert.equal(sdk.ANDROID_ADB_SERVER_PORT, "5039");
  assert.equal(sdk.ADB_SERVER_SOCKET, undefined);
  assert.equal(sdk.ANDROID_ADB_SERVER_ADDRESS, undefined);
  assert.equal(androidEnvironment("app-player").ANDROID_ADB_SERVER_PORT, "15037");
});

test("only one app manipulation runs at a time", async () => {
  let release!: () => void;
  const order: string[] = [];
  const target = {dir:tmpdir()};
  const pending = androidLock(() => new Promise<void>(resolve => { order.push("first"); release = resolve; }),target);
  const second = androidLock(async () => { order.push("second"); throw Error("expected"); },target);
  const third = androidLock(async () => { order.push("third"); return "ready"; },target);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(androidBusy(),true);
  assert.deepEqual(order,["first"]);
  release();
  await pending;
  await assert.rejects(second,/expected/);
  assert.equal(await third,"ready");
  assert.deepEqual(order,["first","second","third"]);
  assert.equal(androidBusy(),false);
});

test("separate devices progress together and an endpoint shared by two roles stays serial",async () => {
  const dir=mkdtempSync(join(tmpdir(),"agenthub-adb-workers-"));
  const path=join(dir,"android-bridge.json");
  writeFileSync(path,JSON.stringify({runtime:"desktop",serial:"127.0.0.1:6610",apps:{},
    devices:{Vooy:{runtime:"app-player",serial:"127.0.0.1:15555"}}}));
  const order:string[]=[];
  let release!:()=>void;
  const cue=androidLock(()=>new Promise<void>(resolve=>{order.push("cue");release=resolve;}),{dir,role:"Cue"});
  const pickle=androidLock(async()=>{order.push("pickle");},{dir,role:"Pickle"});
  await new Promise(resolve=>setImmediate(resolve));
  try {
    assert.equal(androidBusy(dir,"Vooy"),false);
    await androidLock(async()=>{order.push("vooy");},{dir,role:"Vooy"});
    assert.deepEqual(order,["cue","vooy"]);
    assert.equal(androidBusy(dir,"Cue"),true);
    assert.equal(androidBusy(dir,"Pickle"),true);
    assert.equal(androidBusy(dir,"Vooy"),false);
  } finally {release(); await Promise.allSettled([cue,pickle]);rmSync(dir,{recursive:true,force:true});}
  assert.deepEqual(order,["cue","vooy","pickle"]);
  assert.equal(androidBusy(),false);
});

test("a reassigned role never adopts a prepared request or a screen from the old device", () => {
  const dir=mkdtempSync(join(tmpdir(),"agenthub-adb-binding-"));
  try {
    const app={package:"com.pickle.client",response:{className:"android.widget.TextView",resource:"",description:""}};
    const shared={runtime:"desktop" as const,serial:"127.0.0.1:6610"};
    const dedicated={runtime:"app-player" as const,serial:"127.0.0.1:15555"};
    writeFileSync(join(dir,"android-bridge.json"),JSON.stringify({...shared,apps:{Pickle:app},
      devices:{Pickle:dedicated,Vooy:{runtime:"desktop",serial:"127.0.0.1:6611"}}}));
    const old={id:"old",role:"Pickle",body:"old",wireText:androidWireText("old","old"),state:"prepared",
      device:{...shared,package:app.package}} as AndroidJob;
    const recent={...old,id:"new",body:"new",wireText:androidWireText("new","new"),state:"submitted",
      device:{...dedicated,package:app.package}} as AndroidJob;
    writeFileSync(join(dir,"android-jobs.json"),JSON.stringify([old,recent]));
    assert.throws(()=>verifyJobDevice(old,androidDeviceConfig(dir,"Pickle")),/전송했던 Android 기기/);
    assert.doesNotThrow(()=>verifyJobDevice(recent,androidDeviceConfig(dir,"Pickle")));
    const nodes=androidNodes('<node package="com.pickle.client" class="android.widget.TextView" text="OK new"/>');
    observeAndroidReplies(dir,"Pickle",nodes,shared);
    assert.equal(androidJobs(dir)[1].state,"submitted");
    observeAndroidReplies(dir,"Pickle",nodes,dedicated);
    assert.equal(androidJobs(dir)[1].state,"reply");
    useSharedAndroidDevice(dir,"Pickle");
    assert.equal(androidDeviceConfig(dir,"Pickle").serial,shared.serial);
    assert.equal(androidDeviceConfig(dir,"Pickle").apps.Pickle,undefined);
    assert.equal(androidDeviceConfig(dir,"Vooy").serial,"127.0.0.1:6611");
    assert.equal(androidJobs(dir)[0].state,"prepared");
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test("Android chat readiness requires the bound device, its known chat and an available composer", () => {
  const dir=mkdtempSync(join(tmpdir(),"agenthub-adb-chat-readiness-"));
  try {
    const target={serial:"127.0.0.1:5555",runtime:"app-player" as const};
    const pkg="com.pickle.client", editor={className:"android.widget.EditText",resource:"com.pickle.client:id/composer",description:""};
    const app={package:pkg,input:editor,response:{className:"android.widget.TextView",resource:"",description:""},requiredMarkers:["Pickle 1:1"]};
    const config=(requiredMarkers:string[])=>writeFileSync(join(dir,"android-bridge.json"),
      JSON.stringify({...target,apps:{Pickle:{...app,requiredMarkers}}}));
    const screen=(draft="")=>androidNodes(`<node package="${pkg}" text="Pickle 1:1"><node package="${pkg}" class="${editor.className}" resource-id="${editor.resource}" enabled="true" text="${draft}"/></node>`);
    config(app.requiredMarkers);
    observeAndroidReplies(dir,"Pickle",screen(),{...target,serial:"127.0.0.1:15555"});
    assert.equal(recentAndroidChat(dir,"Pickle"),undefined);
    observeAndroidReplies(dir,"Pickle",screen(),target);
    const at=recentAndroidChat(dir,"Pickle");
    assert.ok(at);
    assert.equal(recentAndroidChat(dir,"Pickle",at+150_000),undefined);
    observeAndroidReplies(dir,"Pickle",screen("existing draft"),target);
    assert.equal(recentAndroidChat(dir,"Pickle"),undefined);
    observeAndroidReplies(dir,"Pickle",screen(),target);
    config(["Different chat"]);
    assert.equal(recentAndroidChat(dir,"Pickle"),undefined);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test("an empty composer alone is not evidence of a sent message",()=>{
 const job={id:"visible-id",wireText:androidWireText("visible-id","ping"),body:"ping"} as AndroidJob;
 const app={package:"ai.manus.agents",response:{className:"android.view.View",resource:"",description:""}};
 assert.equal(androidMessageVisible(androidNodes('<node package="ai.manus.agents" class="android.widget.EditText" text=""/>'),app,job),false);
 assert.equal(androidMessageVisible(androidNodes(`<node package="ai.manus.agents" class="android.view.View" text='${job.wireText}'/>`),app,job),true);
});

test("foreground package parsing distinguishes a permission overlay",()=>{
  assert.equal(focusedAndroidPackage('mCurrentFocus=Window{abc u0 com.pickle.client/.MainActivity}'),'com.pickle.client');
  assert.equal(focusedAndroidPackage('mCurrentFocus=Window{abc u0 com.android.permissioncontroller/.GrantPermissionsActivity}'),'com.android.permissioncontroller');
  assert.equal(focusedAndroidPackage('mCurrentFocus=null'),undefined);
});

test("passive replies correlate the request and ignore replies on another device",()=>{
  const dir=mkdtempSync(join(tmpdir(),"agenthub-adb-passive-test-"));
  try {
    const app={package:"com.pickle.client",response:{className:"android.widget.TextView",resource:"",description:""}};
    writeFileSync(join(dir,"android-bridge.json"),JSON.stringify({runtime:"desktop",serial:"127.0.0.1:6610",apps:{Pickle:app}}));
    const job={id:"passive-id",role:"Pickle",body:"ping",wireText:androidWireText("passive-id","ping"),state:"submitted",device:{runtime:"desktop",serial:"127.0.0.1:6610",package:app.package}};
    writeFileSync(join(dir,"android-jobs.json"),JSON.stringify([job,{...job,id:"other-device",device:{...job.device,serial:"127.0.0.1:6611"}}]));
    observeAndroidReplies(dir,"Pickle",androidNodes('<node package="com.pickle.client" class="android.widget.TextView" text="OK passive-id other-device"/>'));
    const jobs=androidJobs(dir);
    assert.equal(jobs[0].state,"reply");
    assert.equal(jobs[1].state,"submitted");
    const at=jobs[0].replyAt;
    observeAndroidReplies(dir,"Pickle",androidNodes('<node package="com.pickle.client" class="android.widget.TextView" text="OK passive-id other-device"/>'));
    assert.equal(androidJobs(dir)[0].replyAt,at);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test("Desktop uses its own ADB server and cannot attach to the old player port",async()=>{
  assert.equal(androidEnvironment("desktop").ANDROID_ADB_SERVER_PORT,"5038");
  assert.equal(androidEnvironment("app-player").ANDROID_ADB_SERVER_PORT,"5037");
  await assert.rejects(connectAndroid(tmpdir(),"127.0.0.1:5555","desktop"),/6610~6619/);
});

test("reading an old job cannot open a different Android device",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"agenthub-adb-device-test-"));
  try {
    writeFileSync(join(dir,"android-jobs.json"),JSON.stringify([{id:"old",role:"Pickle",device:{runtime:"desktop",serial:"127.0.0.1:6610",package:"com.pickle.client"}}]));
    writeFileSync(join(dir,"android-bridge.json"),JSON.stringify({runtime:"app-player",serial:"127.0.0.1:5555",apps:{Pickle:{package:"com.pickle.client"}}}));
    await assert.rejects(readAndroidReply(dir,"old"),/전송했던 Android 기기/);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
test("a paused project leaves its automatic Android reply untouched", async()=>{
 const dir=mkdtempSync(join(tmpdir(),"agenthub-adb-project-pause-"));
 try {
  const job={id:"request",role:"Vooy",state:"submitted",origin:{runId:"project",stepId:"step"}};
  writeFileSync(join(dir,"android-jobs.json"),JSON.stringify([job]));
  writeFileSync(join(dir,"projects.json"),JSON.stringify([{id:"project",paused:true,stages:[]} ]));
  await assert.rejects(readAndroidReply(dir,"request",true,true),{name:"ContextSendDeferred"});
  await assert.rejects(readAndroidReply(dir,"request",false,false,()=>false),{name:"ContextSendDeferred"});
  assert.deepEqual(androidJobs(dir),[job]);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
