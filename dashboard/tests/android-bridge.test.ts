import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { androidNodes, androidWireText, sendAndroidMessage, connectAndroid, androidLock, readAndroidReply } from "../src/lib/android-bridge";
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
  const pending = androidLock(() => new Promise<void>(resolve => { release = resolve; }));
  await assert.rejects(androidLock(async () => true), /다른 앱 작업/);
  release();
  await pending;
  assert.equal(await androidLock(async () => "ready"), "ready");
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
