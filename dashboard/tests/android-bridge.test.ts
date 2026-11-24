import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { androidNodes, androidWireText, sendAndroidMessage, connectAndroid, androidLock, readAndroidReply, verifyAndroidChat, extractAndroidReply, selectAndroidElement, focusedAndroidPackage, observeAndroidReplies, androidJobs, type AndroidJob } from "../src/lib/android-bridge";
import { androidEnvironment } from "../src/lib/android-runtime";

test("Unicode requests preserve Korean, emoji and shell punctuation", () => {
  const body = "피클 확인 😊 ' \" $() ` & %s \\ 경로\n다음 줄";
  const wire = androidWireText("check-123", body);
  assert.match(wire, /^[\x20-\x7e]+$/);
  assert.ok(!wire.includes("%"));
  assert.deepEqual(JSON.parse(wire.slice(wire.indexOf("{"))), { request_id: "check-123", text: body });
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

test("Cue's unnamed send icon is located relative to the current input",()=>{
  const nodes=androidNodes('<node class="android.widget.EditText" bounds="[266,381][1327,549]"/><node class="android.widget.ImageView" clickable="true" bounds="[266,553][320,607]"/><node class="android.widget.ImageView" clickable="true" bounds="[1214,553][1268,607]"/><node class="android.widget.ImageView" clickable="true" bounds="[1280,553][1334,607]"/>');
  const selector={className:"android.widget.ImageView",resource:"",description:"",anchor:"input-bottom-right" as const};
  assert.equal(selectAndroidElement(nodes,selector).index,3);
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
  assert.deepEqual(order,["first"]);
  release();
  await pending;
  await assert.rejects(second,/expected/);
  assert.equal(await third,"ready");
  assert.deepEqual(order,["first","second","third"]);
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
