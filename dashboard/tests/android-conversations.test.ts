import assert from "node:assert/strict";
import {test} from "node:test";
import {visibleConversation} from "../src/lib/android-conversations";
import {androidNote} from "../src/lib/android-notion";
import type {AndroidJob} from "../src/lib/android-bridge";

test("actual Pickle messages are collected without composer text or inferred sender",()=>{
 const xml='<hierarchy><node package="com.pickle.client" scrollable="true"><node package="com.pickle.client" class="android.widget.TextView" text="수신 확인입니다. 계속할까요?"/><node package="com.pickle.client" class="android.widget.EditText"><node package="com.pickle.client" text="개인 초안"/></node></node></hierarchy>';
 const result=visibleConversation(xml,"Pickle")!;
 assert.match(result.body,/수신 확인/);
 assert.ok(!result.body.includes('개인 초안'));
 assert.deepEqual(result.questions,[]);
 assert.equal(visibleConversation(xml.replace('class="android.widget.EditText"','class="android.widget.EditText" password="true"'),"Pickle"),undefined);
});

test("only confirmed native replies produce stable Notion receipt markers",()=>{
 const job={id:"note-id",role:"Cue",body:"작업",state:"submitted",wireText:"",device:{runtime:"desktop",serial:"127.0.0.1:6610",package:"ai.manus.agents"}} as AndroidJob;
 assert.equal(androidNote(job),undefined);
 const reply={...job,state:"reply" as const,reply:"CUE_OK note-id"};
 assert.equal(androidNote(reply)!.marker,androidNote({...reply,replyAt:"later"})!.marker);
 assert.notEqual(androidNote(reply)!.marker,androidNote({...reply,reply:"Updated note-id"})!.marker);
 assert.match(androidNote(reply)!.content,/실행 주체: ai.manus.agents/);
});
