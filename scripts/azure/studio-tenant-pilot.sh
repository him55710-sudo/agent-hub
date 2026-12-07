#!/usr/bin/env bash
set -euo pipefail

# Run as the Studio service account for a loopback-only test.
test "$(id -un)" = autoss-studio
unset DATABASE_URL AUTOSS_STUDIO_DATABASE_URL AUTOSS_STUDIO_DATABASE_DATABASE_URL AUTOSS_STUDIO_DATABASE_POSTGRES_URL VERCEL AGENT_HUB_LOCAL_DIR
umask 077
cd /opt/autoss-studio/dashboard
root="$(mktemp -d /var/lib/autoss-studio/.pilot.XXXXXXXX)"
srv=
cleanup(){ if [ -n "$srv" ]; then kill "$srv" 2>/dev/null || true; wait "$srv" 2>/dev/null || true; fi; }
trap cleanup EXIT
export NODE_ENV=production AUTOSS_STUDIO_ONLY=1 AUTOSS_STUDIO_INVITE_ONLY=1 AUTOSS_STUDIO_DB="$root/test.sqlite" NEXTAUTH_URL=http://127.0.0.1:39252
export NEXTAUTH_SECRET="$(openssl rand -hex 32)" GOOGLE_CLIENT_ID=fixture GOOGLE_CLIENT_SECRET=fixture AUTOSS_STUDIO_ADMIN_EMAILS=pilot-admin@example.test
node=/opt/node-v24.22.3-linux-x64/bin/node
"$node" node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 39252 > "$root/fixture.log" 2>&1 &
srv=$!
for attempt in $(seq 1 10); do if curl --fail -sS "$NEXTAUTH_URL/api/studio/status" >/dev/null 2>&1; then break; fi; sleep 1; done
"$node" --input-type=module <<'JS'
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { encode } from "next-auth/jwt";
const origin = process.env.NEXTAUTH_URL, cookies = {};
for (const user of ["pilot-admin","pilot-one","pilot-two"]) {
  const value = await encode({secret:process.env.NEXTAUTH_SECRET,token:{autossStudio:user,email:user+"@example.test"}});
  cookies[user] = "next-auth.session-token="+value;
}
function ask(path, user, payload, bearer) {
  return fetch(origin+path,{redirect:"manual",headers:{
    ...(user ? {cookie:cookies[user]} : {}), ...(bearer ? {authorization:"Bearer "+bearer} : {}),
    origin, "content-type":"application/json"},method:payload?"POST":"GET",
    body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(6500)});
}
const post=async(path,user,payload,bearer)=> {
  const reply=await ask(path,user,payload,bearer); assert.ok(reply.ok, path+" returned "+reply.status); return reply.json();
};
const root="/api/studio", invites=root+"/invites", runner=root+"/runner";
const admin="pilot-admin", first="pilot-one", second="pilot-two";
const gate=await ask("/studio",first);
assert.equal(gate.status,307);
assert.equal(new URL(gate.headers.get("location"),origin).pathname,"/studio/invite");
assert.equal((await ask(invites,first,{action:"issue"})).status,403);
const {code}=await post(invites,admin,{action:"issue"});
await post(invites,first,{action:"redeem",code});
assert.equal((await ask(invites,second,{action:"redeem",code})).status,403);
const separate=await post(invites,admin,{action:"issue"});
await post(invites,second,{action:"redeem",code:separate.code});
assert.match(await (await ask("/studio",first)).text(),/내 공모전 작업실/);
const members=[{agent:"Cue",role:"공고 검토"},{agent:"Dot",role:"검토 및 개선"}];
const tokens=[];
for(const {agent} of members){
  const pair=await post(root,first,{action:"pair",agent}); tokens.push(pair.token);
  await post(runner,undefined,{action:"claim",protocol:2,driver:"hub",health:"ready"},pair.token);
}
const {run}=await post(root,first,{action:"start",id:randomUUID(),title:"격리된 인프라 시험",goal:"공모전 작업과 계정별 기록 경계를 검증한다",members});
for (const phase of ["work","review","final"]) {
  for(let i=0;i<tokens.length;i++){
    const {job}=await post(runner,undefined,{action:"claim",protocol:2,driver:"hub",health:"ready"},tokens[i]);
    assert.equal(job.phase,phase);
    const receipt=await post(runner,undefined,{action:"settle",protocol:2,id:job.id,lease:job.lease,
      result:{text:"인프라 시험용 회신",receiptId:randomUUID(),receivedAt:new Date().toISOString()}},tokens[i]);
    assert.equal(receipt.state,"done");
  }
}
const a=await (await ask(root,first)).json();
const b=await (await ask(root,second)).json();
assert.equal(a.runs.find(x=>x.id===run.id).state,"done");
assert.equal(a.runs.find(x=>x.id===run.id).jobs.filter(job=>job.result).length,6);
assert.equal(b.runs.length,0); assert.equal(b.connections.length,0);
assert.equal((await ask(root,second,{action:"pause",id:run.id})).status,404);
console.log("Azure isolated pilot passed: two workspaces, single-use invitations, all work/review/final receipts, and access isolation. No external agent calls.");
JS
