import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { StudioStore } from "../src/lib/studio-store";
import { verifiedGoogleProfile, googleSessionClaims } from "../src/lib/hosted-access";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";
import { middleware } from "../src/middleware";

test("a saved workspace restores credentials, jobs and profile for one account only", () => {
  const source = new StudioStore(":memory:");
  const restored = new StudioStore(":memory:");
  try {
    source.renameWorkspace("first", "처음 만든 작업실");
    const pairs = ["Cue", "Dot"].map(role => source.pair("first", role));
    for (const pair of pairs) source.claim(pair.token);
    const goal = source.start("first", { id: randomUUID(), title: "기반 검증", goal: "두 담당자가 각각 초안을 만들고 서로 검토한다", members: [{agent:"Cue",role:"초안"},{agent:"Dot",role:"검토"}] });
    source.pair("second", "Poke");
    const packet = source.exportWorkspace("first");
    restored.restoreWorkspace("first", JSON.parse(JSON.stringify(packet)));
    assert.equal(restored.snapshot("first").workspace?.name, "처음 만든 작업실");
    assert.equal(restored.snapshot("first").runs[0].id, goal.id);
    assert.equal(restored.snapshot("second").connections.length, 0);
    assert.equal(restored.claim(pairs[0].token).job?.phase, "work");
    const rejected = new StudioStore(":memory:");
    try { assert.throws(() => rejected.restoreWorkspace("second", packet), { status: 503 }); }
    finally { rejected.close(); }
  } finally { source.close(); restored.close(); }
});

test("workspace recovery accepts a valid history above ten thousand jobs within the storage budget", () => {
  const store=new StudioStore(":memory:"),owner="history-owner",now=Date.now();
  const runs=Array.from({length:5001},()=>({id:randomUUID(),owner,title:"저장 기록",goal:"기록 복원",members:'[{"agent":"Cue","role":"초안"},{"agent":"Dot","role":"검토"}]',state:"running",phase:"work",created_at:now}));
  const jobs=runs.flatMap(run=>["Cue","Dot"].map(agent=>({id:randomUUID(),run_id:run.id,agent,phase:"work",peer:null,prompt:"기록 복원 검사",state:"queued",result:null,lease:null,lease_until:0,deadline:now+1800000})));
  const packet={version:1,tables:{studio_runs:runs,studio_jobs:jobs}};
  assert.ok(Buffer.byteLength(JSON.stringify(packet))<16*1024*1024);
  try { store.restoreWorkspace(owner,packet);assert.equal(store.exportWorkspace(owner).tables.studio_jobs.length,10002); }
  finally { store.close(); }
});

test("public signup gives a new account only Studio access while retaining the private owner's boundary", async () => {
  const settings = { AUTOSS_STUDIO_ENABLED:"1",AUTOSS_STUDIO_ONLY:"0",AUTOSS_HOSTED:"1",AUTH_ALLOWED_EMAILS:"owner@example.test",NEXTAUTH_URL:"http://localhost:39264",NEXTAUTH_SECRET:"foundation-fixture-secret-longer-than-32-characters",GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture" };
  const before=Object.fromEntries(Object.keys(settings).map(key=>[key,process.env[key]]));
  Object.assign(process.env,settings);
  const request=async(path:string,token?:Record<string,unknown>)=>new NextRequest(settings.NEXTAUTH_URL+path,{headers:{host:"localhost:39264",...(token?{cookie:"next-auth.session-token="+await encode({secret:settings.NEXTAUTH_SECRET,token})}:{})}});
  try {
    assert.equal(verifiedGoogleProfile({email:"new-person@example.test",email_verified:true}),true);
    assert.equal(verifiedGoogleProfile({email:"new-person@example.test",email_verified:false}),false);
    const newcomer=googleSessionClaims({email:"new-person@example.test",autossStudio:undefined,autossGoogle:undefined},{provider:"google",providerAccountId:"new-google-user"},{email:"new-person@example.test",email_verified:true});
    assert.equal(newcomer.autossStudio,"new-google-user");
    assert.equal(newcomer.autossGoogle,undefined);
    assert.equal((await middleware(await request("/studio",newcomer))).headers.get("x-middleware-next"),"1");
    assert.equal((await middleware(await request("/api/projects",newcomer))).status,401);
    assert.equal(new URL((await middleware(await request("/",newcomer))).headers.get("location")!).pathname,"/studio");
    assert.equal((await middleware(await request("/welcome"))).headers.get("x-middleware-next"),"1");
    const owner=googleSessionClaims({email:"owner@example.test",autossGoogle:undefined},{provider:"google",providerAccountId:"owner-google"},{email:"owner@example.test",email_verified:true});
    assert.equal(owner.autossGoogle,true);
    assert.equal((await middleware(await request("/api/projects",owner))).headers.get("x-middleware-rewrite")?.includes("/api/hosted/proxy"),true);
  } finally {for(const[key,value]of Object.entries(before)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});
