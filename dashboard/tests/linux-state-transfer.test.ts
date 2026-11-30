import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const { moveState } = await import(pathToFileURL(resolve("../scripts/linux/Move-HubState.mjs")).href) as {
  moveState: (command: "export" | "import", source: string, destination: string, port?: number) => Promise<number>;
};

test("Windows state transfer preserves in-flight requests and verifies the bundle before restoring", async () => {
  const root = mkdtempSync(join(tmpdir(), "agent-hub-transfer-"));
  const source = join(root, "windows");
  const bundle = join(root, "bundle");
  const target = join(root, "vm");
  const listening = createServer();
  const read = (dir: string, file: string) => JSON.parse(readFileSync(join(dir, file), "utf8"));
  try {
    mkdirSync(source);
    const projects = [{ id: "project-1", stages: [{ id: "request-1", browserJobId: "job-1" }] }];
    const telegram = {
      botId: 56789, username: "fixture_bot", owner: 56790, enabled: true, generation: "generation", offset: 780,
      contestRoom: { chatId: -9876, topicId: 5 },
      requests: [{ id: "project-1", state: "waiting", delivered: { "request-1": "uncertain" } }],
    };
    const bindings = { Dot: { url: "https://chatgpt.com/dots/verified~fixture", recipient: "Dot" } };
    const jobs = [{ id: "job-1", role: "Dot", driver: "ego", state: "uncertain" }];
    const save = (name: string, data: unknown) => writeFileSync(join(source, name), JSON.stringify(data));
    save("projects.json", projects);
    save("telegram-hub.json", { ...telegram, pairCode: "expired-link", pairExpires: 1, token: "host-only" });
    save("browser-bridge.json", { transport: "ego", egoSpaceId: 7, bindings, tokenHash: "host-only", paused: true });
    save("browser-jobs.json", jobs);
    save("android-bridge.json", { runtime: "desktop", serial: "127.0.0.1:4444" });
    save("cue-webhook-setup.json", { secret: "host-only" });

    await new Promise<void>(resolve => listening.listen(0, "127.0.0.1", resolve));
    const address = listening.address();
    assert.ok(address && typeof address !== "string");
    await assert.rejects(moveState("export", source, bundle, address.port), /still listening/);
    assert.equal(existsSync(bundle), false);
    await new Promise<void>(resolve => listening.close(() => resolve()));

    assert.equal(await moveState("export", source, bundle, address.port), 4);
    assert.equal(existsSync(join(bundle, "android-bridge.json")), false);
    assert.equal(existsSync(join(bundle, "cue-webhook-setup.json")), false);
    assert.deepEqual(read(bundle, "telegram-hub.json"), telegram);
    assert.deepEqual(read(bundle, "browser-bridge.json"), { transport: "ego", bindings, paused: true });

    writeFileSync(join(bundle, "browser-jobs.json"), JSON.stringify([{ ...jobs[0], state: "queued" }]));
    await assert.rejects(moveState("import", bundle, target, address.port), /verification failed for browser-jobs/);
    assert.equal(existsSync(target), false);
    writeFileSync(join(bundle, "browser-jobs.json"), JSON.stringify(jobs));

    assert.equal(await moveState("import", bundle, target, address.port), 4);
    assert.deepEqual(read(target, "projects.json"), projects);
    assert.deepEqual(read(target, "browser-jobs.json"), jobs);
    assert.deepEqual(read(target, "telegram-hub.json"), telegram);
    await assert.rejects(moveState("import", bundle, target, address.port), /already exists/);
  } finally {
    if (listening.listening) listening.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('server migration retains project folders, preferences and final binary artifacts',async()=>{
  const root=mkdtempSync(join(tmpdir(),'autoss-files-transfer-')),source=join(root,'source'),bundle=join(root,'bundle'),target=join(root,'target');
  const id='saved-11111111-2222-4333-8444-555555555555';
  const content=Buffer.from([0,255,4,65,13,10]);
  try {
    mkdirSync(join(source,'final-work',id),{recursive:true});
    writeFileSync(join(source,'projects.json'),'[]');
    writeFileSync(join(source,'telegram-hub.json'),JSON.stringify({owner:1,botId:2,requests:[]}));
    writeFileSync(join(source,'project-folders.json'),JSON.stringify([{id:'p',title:'프로젝트'}]));
    writeFileSync(join(source,'project-settings.json'),JSON.stringify({p:{status:'closed'}}));
    writeFileSync(join(source,'final-work',id,'record.json'),JSON.stringify({id,kind:'file',project:'p',filename:'result.pdf'}));
    writeFileSync(join(source,'final-work',id,'content'),content);
    const probe=createServer();await new Promise<void>(resolve=>probe.listen(0,'127.0.0.1',resolve));
    const port=(probe.address() as {port:number}).port;await new Promise<void>(resolve=>probe.close(()=>resolve()));
    await moveState('export',source,bundle,port);await moveState('import',bundle,target,port);
    assert.deepEqual(readFileSync(join(target,'final-work',id,'content')),content);
    assert.equal(JSON.parse(readFileSync(join(target,'project-settings.json'),'utf8')).p.status,'closed');
    const manifest=JSON.parse(readFileSync(join(bundle,'agent-hub-state.json'),'utf8'));
    manifest.files['../outside.json']='bad';writeFileSync(join(bundle,'agent-hub-state.json'),JSON.stringify(manifest));
    await assert.rejects(moveState('import',bundle,join(root,'unsafe'),port),/does not match/);
    assert.equal(existsSync(join(root,'outside.json')),false);
  } finally {rmSync(root,{recursive:true,force:true});}
});
