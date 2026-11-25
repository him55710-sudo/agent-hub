import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { androidNodes, androidWireText, sendAndroidMessage, connectAndroid, androidLock, readAndroidReply, verifyAndroidChat, extractAndroidReply, selectAndroidElement, focusedAndroidPackage, observeAndroidReplies, androidJobs, androidMessageVisible, androidBusy, type AndroidJob } from "../src/lib/android-bridge";
import { androidEnvironment } from "../src/lib/android-runtime";
import { androidInputArtifact } from "../src/lib/android-input";
import { vooyReplyBlocks, mergeAndroidReplyPages, vooyPacket } from "../src/lib/android-bridge";
import { waitAndroidChat } from "../src/lib/android-bridge";

test("Pickle receipt preserves the whole message without including adjacent messages",()=>{
  const app={package:"com.pickle.client",response:{className:"android.widget.TextView",resource:"",description:""}}, job={id:"pickle-id",body:"request",wireText:"Agent Hub owner request pickle-id",origin:{runId:"project"}} as AndroidJob;
  const xml='<node package="com.pickle.client"><node package="com.pickle.client"><node package="com.pickle.client" class="android.widget.TextView" text="AH-DONE abc-123 Pickle&#10;request_id: pickle-id"/><node package="com.pickle.client" class="android.widget.TextView" text="검수 결과"/><node package="com.pickle.client" class="android.widget.TextView" text="AH-END"/></node><node package="com.pickle.client"><node package="com.pickle.client" class="android.widget.TextView" text="unrelated private message"/></node></node>';
  const nodes=androidNodes(xml);
  assert.equal(extractAndroidReply(nodes,app,job),'AH-DONE abc-123 Pickle\nrequest_id: pickle-id\n검수 결과\nAH-END');
  assert.equal(extractAndroidReply(androidNodes(xml.replace('text="AH-END"','text="still writing"')),app,job),undefined);
});

test("Vooy's virtualized reply requires overlapping pages and the complete correlated packet",()=>{
  const header="AH-DONE abc-123 Vooy\nrequest_id: peer-id\nVOOY_TEAM_OK",middle="2., 미확인 항목",tail="3., 다음 확인\nAH-END, 5:41 AM";
  const xml=(body:string)=>`<hierarchy><node package="com.vooy.mobile" class="android.widget.ScrollView" content-desc="대화 내용">${body}</node><node package="com.vooy.mobile" class="android.widget.Button" content-desc="unrelated control"/></hierarchy>`;
  const bubble=(text:string)=>`<node package="com.vooy.mobile" class="android.widget.Button" content-desc="${text.replace(/\n/g,'&#10;')}"/>`;
  const job={id:"peer-id",role:"Vooy",origin:{runId:"project"}} as AndroidJob;
  const bottom=vooyReplyBlocks(androidNodes(xml(bubble(tail))));
  assert.deepEqual(bottom,[tail]);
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
  }
});

test("only one app manipulation runs at a time", async () => {
  let release!: () => void;
  const order: string[] = [];
  const pending = androidLock(() => new Promise<void>(resolve => { order.push("first"); release = resolve; }));
  const second = androidLock(async () => { order.push("second"); throw Error("expected"); });
  const third = androidLock(async () => { order.push("third"); return "ready"; });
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
