import { test } from "node:test";
import assert from "node:assert/strict";
import { androidApps, androidNodes, recognizeAndroidChat, selectAndroidElement, verifyAndroidComposerSend, type AndroidRole } from "../src/lib/android-bridge";

const profiles = {
  Cue: { markers: ["채팅", "음성 통화"], view: 'class="android.widget.ScrollView"', label: "" },
  Pickle: { markers: ["첨부 추가", "채팅"], view: 'class="android.view.View" scrollable="true"', label: "" },
  Vooy: { markers: ["추가 메뉴", "대화방 메뉴 열기"], view: 'class="android.widget.ScrollView" content-desc="대화 내용"', label: "메시지 입력" },
};
const editor = (label: string, draft = "") => `class="android.widget.EditText" content-desc="${label}" text="${draft}" bounds="[89,711][1437,766]"`;
function chat(role: AndroidRole, extra: string[] = [], draft = "") {
  const profile = profiles[role], pkg = androidApps[role];
  return androidNodes('<hierarchy>' + [profile.view + ' bounds="[0,48][1600,900]"',
    ...profile.markers.map(marker => `class="android.widget.Button" content-desc="${marker}" clickable="true"`),
    editor(profile.label, draft), ...extra,
  ].map(attrs => `<node package="${pkg}" ${attrs}/>`).join("") + '</hierarchy>');
}

test("first Android setup recognizes known open chats whose empty composers hide the send control", () => {
  for (const role of ["Cue", "Pickle", "Vooy"] as const) {
    const nodes = chat(role), profile = recognizeAndroidChat(role, nodes);
    assert.equal(profile.package, androidApps[role]);
    assert.deepEqual(profile.requiredMarkers, profiles[role].markers);
    assert.equal(profile.input?.description, profiles[role].label);
    assert.ok(profile.response?.className);
    assert.equal(profile.verifyComposerSend, true);
    assert.throws(() => selectAndroidElement(nodes, profile.send));
  }
  assert.equal(recognizeAndroidChat("Cue", chat("Cue")).send?.anchor, "input-bottom-right");
  assert.equal(recognizeAndroidChat("Pickle", chat("Pickle")).send?.description, "보내기");
  assert.equal(recognizeAndroidChat("Vooy", chat("Vooy")).send?.description, "메시지 전송");
});

test("automatic Android setup refuses authentication, an unrelated app, a draft, or an ambiguous editor", () => {
  assert.throws(() => recognizeAndroidChat("Vooy", chat("Pickle")));
  assert.throws(() => recognizeAndroidChat("Vooy", chat("Vooy", [editor("") + ' password="true"'])));
  assert.throws(() => recognizeAndroidChat("Cue", chat("Cue", ['class="android.widget.Button" clickable="true" content-desc="Sign in"'])));
  assert.throws(() => recognizeAndroidChat("Cue", chat("Cue", [editor("")])));
  assert.throws(() => recognizeAndroidChat("Pickle", chat("Pickle", [], "기존 초안")));
  assert.throws(() => recognizeAndroidChat("Vooy", chat("Vooy").filter(node => !node.scrollable && node.className !== "android.widget.ScrollView")));
});

test("the automatic preset requires a clickable send control at the real composer", () => {
  const profile = recognizeAndroidChat("Vooy", chat("Vooy"));
  const button = 'class="android.widget.Button" content-desc="메시지 전송"';
  const nodes = chat("Vooy", [button + ' clickable="true" bounds="[1451,712][1511,772]"'], "보낼 원문");
  const input = selectAndroidElement(nodes, profile.input);
  const send = selectAndroidElement(nodes, profile.send);
  assert.doesNotThrow(() => verifyAndroidComposerSend(input, send));
  assert.throws(() => verifyAndroidComposerSend(input, { ...send, bounds: "[1451,402][1511,462]" }));
  assert.throws(() => verifyAndroidComposerSend(input, { ...send, clickable: false }));
});
