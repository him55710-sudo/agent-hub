import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import test from "node:test";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";
import { middleware } from "../src/middleware";
import { GET, POST } from "../src/app/api/studio/route";
import { GET as listInvites, POST as inviteAction } from "../src/app/api/studio/invites/route";
import { POST as runner } from "../src/app/api/studio/runner/route";
import type { StudioStore } from "../src/lib/studio-store";

test("a new user's actual HTTP handlers preserve account isolation through a complete fixture collaboration", async () => {
  const directory = mkdtempSync(join(tmpdir(), "autoss-studio-http-"));
  const origin = "http://localhost:39264";
  const settings = {
    AUTOSS_STUDIO_ONLY: "1", AUTOSS_STUDIO_DB: join(directory, "fixture.sqlite"),
    NEXTAUTH_URL: origin, NEXTAUTH_SECRET: "isolated-http-test-secret-longer-than-32-characters",
    GOOGLE_CLIENT_ID: "fixture-google-client", GOOGLE_CLIENT_SECRET: "fixture-google-secret",
    VERCEL: "0", AGENT_HUB_LOCAL_DIR: "", AUTOSS_STUDIO_INVITE_ONLY: "0",
    AUTOSS_STUDIO_ADMIN_EMAILS: "admin@example.test",
  };
  const before = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  const runtime = globalThis as typeof globalThis & { autossStudio?: StudioStore };
  const request = async (owner: string | undefined, path: string, body?: object, bearer?: string, source = origin) => {
    const cookie = owner ? await encode({ secret: settings.NEXTAUTH_SECRET, token: { autossStudio: owner, email: owner + "@example.test" } }) : undefined;
    const input = new NextRequest(origin + path, { method: body ? "POST" : "GET", headers: {
      host: "localhost:39264", origin: source, "Content-Type": "application/json",
      ...(cookie ? { cookie: "next-auth.session-token=" + cookie } : {}),
      ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
    }, body: body ? JSON.stringify(body) : undefined });
    const gate = await middleware(input);
    if (gate.headers.get("x-middleware-next") !== "1") return gate;
    if (path === "/api/studio/invites") return body ? inviteAction(input) : listInvites(input);
    return path === "/api/studio/runner" ? runner(input) : body ? POST(input) : GET(input);
  };
  const action = async (owner: string, body: object) => {
    const response = await request(owner, "/api/studio", body);
    assert.ok(response.ok, "Studio action status " + response.status);
    return response.json();
  };
  const work = async (token: string, body: object) => {
    const response = await request(undefined, "/api/studio/runner", { ...body, protocol: 2 }, token);
    assert.ok(response.ok, "Runner action status " + response.status);
    return response.json();
  };
  try {
    const invites = "/api/studio/invites";
    process.env.AUTOSS_STUDIO_INVITE_ONLY = "1";
    assert.equal((await request("first", "/api/studio")).status, 403);
    assert.equal((await request("admin", "/api/studio")).status, 200);
    assert.equal((await request(undefined, invites, { action: "issue" })).status, 401);
    assert.equal((await request("first", invites, { action: "issue" })).status, 403);
    assert.equal((await request("first", invites)).status, 403);
    const issued = await request("admin", invites, { action: "issue" });
    assert.equal(issued.status, 201);
    const { code } = await issued.json();
    assert.ok(!(await (await request("admin", invites)).text()).includes(code));
    assert.equal((await request("first", invites, { action: "redeem", code }, undefined, "https://wrong.example.test")).status, 403);
    assert.equal((await request("first", invites, { action: "redeem", code })).status, 200);
    assert.equal((await request("first", invites, { action: "redeem", code })).status, 200);
    assert.equal((await request("second", invites, { action: "redeem", code })).status, 403);
    assert.equal((await request("first", "/api/studio")).status, 200);
    assert.equal((await request("second", "/api/studio")).status, 403);
    const cancelled = await (await request("admin", invites, { action: "issue" })).json();
    assert.equal((await request("admin", invites, { action: "revoke", id: cancelled.id })).status, 200);
    assert.equal((await request("second", invites, { action: "redeem", code: cancelled.code })).status, 403);
    process.env.AUTOSS_STUDIO_INVITE_ONLY = "0";
    assert.equal((await request(undefined, "/api/studio")).status, 401);
    assert.equal((await request(undefined, "/api/studio/runner", { action: "claim" })).status, 401);
    assert.equal((await request("first", "/api/studio", { action: "pair", agent: "Cue" }, undefined, "https://wrong.example.test")).status, 403);
    const initial = await (await request("first", "/api/studio")).json();
    assert.equal(initial.runs.length, 0);
    assert.equal(initial.connections.length, 0);
    const pairs = [];
    for (const agent of ["Cue", "Dot"]) {
      const pair = await action("first", { action: "pair", agent });
      pairs.push(pair);
      assert.equal((await work(pair.token, { action: "claim", health: "ready", driver: "hub" })).job, null);
    }
    const start = { action: "start", id: randomUUID(), title: "합성 첫 사용 검사", goal: "격리된 실행기로 단계별 전달과 결과 표시를 검사한다",
      members: [{ agent: "Cue", role: "초안" }, { agent: "Dot", role: "검토" }] };
    const { run } = await action("first", start);
    assert.equal((await action("first", start)).run.id, run.id);
    assert.equal((await (await request("second", "/api/studio")).json()).runs.length, 0);
    assert.equal((await request("second", "/api/studio", { action: "pause", id: run.id })).status, 404);
    for (const phase of ["work", "review", "final"]) {
      for (const pair of pairs) {
        const { job } = await work(pair.token, { action: "claim", health: "ready", driver: "hub" });
        assert.equal(job.phase, phase);
        const receipt = { action: "settle", id: job.id, lease: job.lease, result: {
          text: "[합성 실행기 검사] " + pair.agent + " " + phase, receiptId: randomUUID(), receivedAt: new Date().toISOString(),
        } };
        assert.equal((await work(pair.token, receipt)).state, "done");
        assert.equal((await work(pair.token, receipt)).state, "done");
      }
    }
    const final = await (await request("first", "/api/studio")).json();
    assert.equal(final.runs.length, 1);
    assert.equal(final.runs[0].state, "done");
    assert.equal(final.runs[0].jobs.filter((j: { result?: unknown }) => j.result).length, 6);
    assert.equal((await (await request("second", "/api/studio")).json()).connections.length, 0);
    const downloaded=await request("first", "/api/studio?download=workspace");
    assert.equal(downloaded.status,200);
    assert.ok(downloaded.headers.get("content-disposition")?.includes("autoss-workspace.json"));
    const exported=await downloaded.text();
    assert.ok(exported.includes("合成") || exported.includes("합성"));
    for(const pair of pairs)assert.ok(!exported.includes(pair.token));
    assert.equal((await request("second","/api/studio",{action:"delete-run",id:run.id})).status,404);
    assert.equal((await request("first","/api/studio",{action:"delete-workspace"})).status,400);
    assert.equal((await request("first","/api/studio",{action:"delete-workspace",confirm:"DELETE"},undefined,"https://wrong.example.test")).status,403);
    assert.equal((await (await request("first","/api/studio")).json()).runs.length,1);
    await action("first",{action:"delete-run",id:run.id});
    assert.equal((await (await request("first","/api/studio")).json()).runs.length,0);
    const recovery=await action('first',{...start,id:randomUUID(),title:'합성 회신 복구 검사'});
    await action('first',{action:'pause',id:recovery.run.id});
    assert.equal((await work(pairs[0].token,{action:'claim',health:'unavailable',driver:'hub'})).job,null);
    const pending=await work(pairs[0].token,{action:'pending-replies'});
    assert.equal(pending.jobs.length,1);
    const saved={action:'reconcile-reply',id:pending.jobs[0].id,result:{text:'[합성] 이미 받은 답장',receiptId:randomUUID(),receivedAt:new Date().toISOString()}};
    assert.equal((await request(undefined,'/api/studio/runner',{...saved,protocol:2},pairs[1].token)).status,404);
    assert.equal((await work(pairs[0].token,saved)).state,'done');
    const recovered=await (await request('first','/api/studio')).json();
    assert.equal(recovered.runs[0].state,'paused');assert.equal(recovered.runs[0].jobs.length,2);
    assert.equal(recovered.connections.find((c:{agent:string})=>c.agent==='Cue').health,'unavailable');
    await action('first',{action:'delete-run',id:recovery.run.id});
    assert.equal((await work(pairs[1].token,{action:"disconnect"})).ok,true);
    assert.equal((await request(undefined,"/api/studio/runner",{action:"claim",protocol:2},pairs[1].token)).status,401);
    await action("first", { action: "revoke", agent: "Cue" });
    assert.equal((await request(undefined, "/api/studio/runner", { action: "claim", protocol: 2 }, pairs[0].token)).status, 401);
    await action("first",{action:"delete-workspace",confirm:"DELETE"});
    assert.equal((await (await request("first","/api/studio")).json()).connections.length,0);
  } finally {
    runtime.autossStudio?.close();
    delete runtime.autossStudio;
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    const insideTemp = relative(tmpdir(), directory);
    if (isAbsolute(insideTemp) || insideTemp === ".." || insideTemp.startsWith(".." + sep)) throw Error("Unsafe fixture cleanup");
    rmSync(directory, { recursive: true, force: true });
  }
});
