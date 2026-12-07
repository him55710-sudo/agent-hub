import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Pool } from "pg";
import { claimBusMessage, closeBrokerBusThread, readBus, receiveBusReceipt, type BusReceipt } from "../src/lib/agent-message-bus";
import { brokerAdapters } from "../src/lib/broker/adapters";
import { handleBrokerClient } from "../src/lib/broker/client-api";
import { brokerClientOrigin, brokerLoopback } from "../src/lib/broker/config";
import { createBrokerStore } from "../src/lib/broker/store";
import { brokerPump } from "../src/lib/broker/runtime";
import { scopes, type AgentId, type MessageType, type Payload, type Send } from "../src/lib/broker/protocol";

const database = process.env.AGENT_HUB_BROKER_TEST_DATABASE_URL;
const integration = { skip: database ? false : "Dedicated PostgreSQL test database is required" };

async function fixture(t: TestContext) {
  const admin = new Pool({ connectionString: database, max: 2 });
  const schema = "test_broker_" + randomUUID().replace(/-/g, "");
  await admin.query("CREATE SCHEMA " + schema);
  const url = new URL(database!);
  url.searchParams.set("options", "-c search_path=" + schema);
  const stores: ReturnType<typeof createBrokerStore>[] = [];
  const open = () => {
    const store = createBrokerStore(url.href);
    stores.push(store);
    return store;
  };
  const store = open();
  const dir = mkdtempSync(join(tmpdir(), "hub-broker-ledger-"));
  t.after(async () => {
    await Promise.allSettled(stores.map(client => client.close()));
    await admin.query("DROP SCHEMA " + schema + " CASCADE");
    await admin.end();
    rmSync(dir, { recursive: true, force: true });
  });
  const makeThread = (participants: AgentId[], limits?: object) =>
    store.open({ thread_id: randomUUID(), title: "Postgres fixture", participants, project_id: "hub", limits });
  const forceReady = async () => {
    await admin.query("UPDATE " + schema + ".hub_broker_delivery SET next_at=now() WHERE mode='bridge'");
  };
  return { store, open, dir, makeThread, forceReady };
}

function message(thread_id: string, recipient_id: Send["recipient_id"], message_type: MessageType, payload: Payload, more: Partial<Send> = {}): Send {
  return { thread_id, recipient_id, message_type, payload, idempotency_key: randomUUID(), ...more };
}

function clients(store: ReturnType<typeof createBrokerStore>) {
  return async (path: string, token?: string, body?: unknown, includePost = false) =>
    handleBrokerClient(new Request("http://127.0.0.1:39217/api/muse/v1/" + path, {
      method: body !== undefined || includePost ? "POST" : "GET", body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    }), path.split("/"), { prefix: "/api/muse/v1", expected: "Muse", store });
}

test("production loopback aliases preserve the incoming API server URL and keep owner routes private", t => {
  const expected = process.env.AGENT_HUB_BROKER_PUBLIC_ORIGIN;
  const port = process.env.AGENT_HUB_LOCAL_PORT;
  t.after(() => {
    if (expected === undefined) delete process.env.AGENT_HUB_BROKER_PUBLIC_ORIGIN;
    else process.env.AGENT_HUB_BROKER_PUBLIC_ORIGIN = expected;
    if (port === undefined) delete process.env.AGENT_HUB_LOCAL_PORT;
    else process.env.AGENT_HUB_LOCAL_PORT = port;
  });
  process.env.AGENT_HUB_LOCAL_PORT = "39217";
  process.env.AGENT_HUB_BROKER_PUBLIC_ORIGIN = "https://muse.hub.example";
  const shortcut = new Request("http://localhost:39217/api/muse/v1/inbox", {
    headers: { host: "127.0.0.1:39217", "x-forwarded-host": "127.0.0.1:39217", "x-forwarded-proto": "http" },
  });
  assert.equal(brokerLoopback(shortcut), true);
  assert.equal(brokerClientOrigin(shortcut), "http://127.0.0.1:39217");
  const publicRequest = new Request("https://localhost:39217/api/muse/v1/inbox", {
    headers: { host: "muse.hub.example", "x-forwarded-host": "muse.hub.example", "x-forwarded-proto": "https" },
  });
  assert.equal(brokerLoopback(publicRequest), false);
  assert.equal(brokerClientOrigin(publicRequest), "https://muse.hub.example");
  const invalid: HeadersInit[] = [
    { host: "127.0.0.1:39218" },
    { host: "127.0.0.1:39217", "x-forwarded-host": "muse.hub.example" },
    { host: "127.0.0.1:39217", forwarded: "for=192.0.2.1" },
    { host: "other.hub.example", "x-forwarded-host": "muse.hub.example", "x-forwarded-proto": "https" },
    { host: "muse.hub.example", "x-forwarded-proto": "http" },
  ];
  for (const headers of invalid)
    assert.equal(brokerClientOrigin(new Request(shortcut.url, { headers })), undefined);
});

test("Muse REST separates authentication, inbox offer, ACK, work reports, and idempotent results", integration, async t => {
  const {store, makeThread} = await fixture(t);
  const thread = await makeThread(["Muse","Poke","Codex"]);
  const {token} = await store.issueToken({agent:"Muse",scopes});
  const restricted = await store.issueToken({agent:"Muse",scopes:["identity:read"]});
  const codex = await store.issueToken({agent:"Codex",scopes});
  const api = clients(store);
  assert.equal((await api("openapi.json")).status,200);
  assert.equal((await api("identity")).status,401);
  assert.equal((await api("identity",codex.token)).status,401);
  assert.equal((await api("inbox",restricted.token)).status,403);
  assert.equal((await api("identity",token)).status,200);
  const request = await store.send("Poke", message(thread.thread_id,"Muse","REQUEST",{text:"Compare two options"}));
  const taskId = request.envelope.task_id!;
  assert.equal(request.delivery.state,"available");
  assert.equal(request.delivery.offered_at,null);
  const ackURL = `messages/${request.envelope.message_id}/ack`;
  assert.equal((await api(ackURL,token,undefined,true)).status,404);
  for(let n=0;n<2;n++) {
    const inbox = await (await api("inbox",token)).json();
    assert.equal(inbox.messages.length,1);
    assert.equal(inbox.messages[0].envelope.message_id,request.envelope.message_id);
    assert.ok(inbox.messages[0].delivery.offered_at);
    assert.equal(inbox.messages[0].delivery.received_at,null);
  }
  const ack = await api(ackURL,token,undefined,true);
  assert.equal(ack.status,200);
  const ackBody = await ack.json();
  assert.deepEqual(await (await api(ackURL,token,undefined,true)).json(),ackBody);
  assert.equal((await (await api("inbox",token)).json()).messages.length,0);
  const statusURL = `tasks/${taskId}/status`;
  assert.equal((await api(statusURL,token,{status:"completed",idempotency_key:randomUUID()})).status,409);
  const report = {status:"in_progress",note:"Checking constraints",idempotency_key:randomUUID()};
  const first = await api(statusURL,token,report);
  assert.equal(first.status,200);
  assert.deepEqual(await (await api(statusURL,token,report)).json(),await first.json());
  assert.equal((await api(statusURL,token,{...report,note:"Different status log"})).status,409);
  const reply = message(thread.thread_id,"Poke","RESULT",{text:"A checked against the brief"}, { reply_to: request.envelope.message_id });
  const [a,b] = await Promise.all([api("messages",token,reply),api("messages",token,reply)]);
  assert.equal(a.status,202);
  assert.equal(b.status,202);
  assert.equal((await a.json()).envelope.message_id,(await b.json()).envelope.message_id);
  assert.equal((await api("messages",token,{...reply,sender_id:"Poke"})).status,400);
  assert.equal((await api("messages",token,{...reply,payload:{text:"Different"}})).status,409);
  assert.equal((await api("messages",token,{...reply,idempotency_key:randomUUID(),payload:{text:"External action",action:"send_email"}})).status,400);
  const view = await store.view(thread.thread_id,"owner");
  assert.equal(view.messages.length,2);
  assert.equal(view.tasks[0].status,"completed");
  const stranger = await makeThread(["Cue"]);
  assert.equal((await api("threads/"+stranger.thread_id,token)).status,404);
  await store.revokeToken(restricted.token_id);
  assert.equal((await api("identity",restricted.token)).status,401);
});

test("PostgreSQL claims isolate concurrent workers, recover leases and archive failures", integration, async t => {
  const { store, open, makeThread } = await fixture(t);
  const thread = await makeThread(["Cue"],{attempts:1});
  const pending = await store.send("owner",message(thread.thread_id,"Cue","REQUEST",{text:"Prepare a brief"}));
  const other = open();
  const [first, second] = await Promise.all([store.claimBridge(1,1000),other.claimBridge(1,1000)]);
  assert.equal(first.length+second.length,1);
  const lease = [...first,...second][0];
  assert.equal(lease.may_stage,true);
  assert.equal(lease.envelope.message_id,pending.envelope.message_id);
  await store.close();
  await new Promise(resolve=>setTimeout(resolve,1200));
  const [recovered] = await other.claimBridge(1);
  assert.equal(recovered.envelope.message_id,lease.envelope.message_id);
  assert.notEqual(recovered.lease_id,lease.lease_id);
  assert.equal(recovered.may_stage,false);
  assert.equal(await other.settleBridge(lease,{kind:"failed",issue:"Stale"}),false);
  assert.equal(await other.settleBridge(recovered,{kind:"failed",issue:"Transport failed before staging"}),true);
  const view = await other.view(thread.thread_id,"owner");
  assert.equal(view.messages[0].delivery.state,"failed");
  assert.equal(view.messages[0].delivery.attempts,1);
  assert.equal(view.messages[0].delivery.failure,"Transport failed before staging");
  assert.equal(view.tasks[0].status,"queued");
});

function fixtureReceipt(dir: string, item: Send | { message_id: string; recipient_id: string }, text: string) {
  if (!("message_id" in item)) throw Error("An observed message ID is required");
  const id = item.message_id, agent = item.recipient_id;
  const message = claimBusMessage(dir,id,"browser")!;
  assert.ok(message);
  const receipt: BusReceipt = { agent,requestId:id,providerMessageId:randomUUID(),target:"isolated fixture",transport:"browser",at:message.attemptAt!,
    raw:`AH-DONE ${id} ${agent}\nrequest_id: ${id}\n${text}\nAH-END` };
  assert.throws(()=>receiveBusReceipt(dir,id,{...receipt,agent:"Dot"}),/일치/);
  receiveBusReceipt(dir,id,receipt);
}

test("typed relay carries a Muse–Poke exchange and a Cue–Instinct delegation through existing adapters", integration, async t => {
  const {store,dir,makeThread,forceReady} = await fixture(t);
  const pump = brokerPump(dir,store,brokerAdapters(dir));
  const team = await makeThread(["Muse","Poke","Cue","Instinct"]);
  const first = await store.send("Muse",message(team.thread_id,"Poke","REQUEST",{text:"Check the brief"}));
  const cue = await store.send("owner", message(team.thread_id,"Cue","REQUEST",{text:"Ask Instinct to check"}));
  await pump();
  fixtureReceipt(dir,first.envelope,"HUB-REPLY "+JSON.stringify({message_type:"QUESTION",recipient_id:"Muse",payload:{text:"Which date applies?"}}));
  fixtureReceipt(dir,cue.envelope,"HUB-REPLY "+JSON.stringify({message_type:"REQUEST",recipient_id:"Instinct",payload:{text:"Compare the draft with the source"}}));
  await forceReady();
  await pump();
  const inbox = await store.inbox("Muse");
  assert.deepEqual(inbox.map(x=>[x.envelope.sender_id,x.envelope.message_type]),[["Poke","QUESTION"]]);
  const answer = await store.send("Muse",message(team.thread_id,"Poke","INFORM",{text:"Use 12/11"}, {reply_to:inbox[0].envelope.message_id}));
  const linked = (await store.view(team.thread_id,"owner")).messages.find(m=>m.envelope.sender_id==="Cue"&&m.envelope.recipient_id==="Instinct")!;
  await pump();
  assert.ok(readBus(dir).messages.find(m=>m.id===answer.envelope.message_id));
  fixtureReceipt(dir,linked.envelope,"Checked the public dates against the supplied brief.");
  await forceReady();
  await pump();
  const checks = await store.view(team.thread_id,"owner");
  assert.ok(checks.messages.find(m=>m.envelope.sender_id==="Instinct"&&m.envelope.recipient_id==="Cue"&&m.envelope.message_type==="RESULT"));
  assert.equal(checks.tasks.find(x=>x.task_id===linked.envelope.task_id)?.status,"completed");
  assert.equal(checks.tasks.find(x=>x.task_id===cue.envelope.task_id)?.status,"queued");
  assert.ok(checks.messages.find(m=>m.envelope.message_id===cue.envelope.message_id)?.delivery.provider_receipt);
  closeBrokerBusThread(dir,team.thread_id);
  await store.closeThread(team.thread_id);
  assert.ok(readBus(dir).sessions.every(s=>!s.active));
  await assert.rejects(store.send("Muse", message(team.thread_id,"Poke","INFORM",{text:"No further work"})), /기한|닫혔/);
});

test("collaboration budgets and independently reviewed candidates constrain consensus", integration, async t => {
  const {store,makeThread} = await fixture(t);
  const team = await makeThread(["Muse","Codex","Cue"],{messages:16,per_agent:6});
  const first = await store.send("owner",message(team.thread_id,"Muse","REQUEST",{text:"Option A"}));
  const second = await store.send("owner",message(team.thread_id,"Codex","REQUEST",{text:"Option B"}));
  const a = await store.send("Muse",message(team.thread_id,"owner","RESULT",{text:"A"}, {reply_to:first.envelope.message_id}));
  const b = await store.send("Codex",message(team.thread_id,"owner","RESULT",{text:"B"}, {reply_to:second.envelope.message_id}));
  const vote = message(team.thread_id,"owner","VOTE",{text:"Feasibility",candidate_id:a.envelope.message_id});
  await assert.rejects(store.send("Muse",vote),/동료 검토/);
  await store.send("Cue",message(team.thread_id,"Muse","CRITIQUE",{text:"A passes",verdict:"PASS"},{reply_to:a.envelope.message_id}));
  await store.send("Muse",message(team.thread_id,"Codex","CRITIQUE",{text:"B passes",verdict:"PASS"},{reply_to:b.envelope.message_id}));
  await store.send("Muse",vote);
  assert.equal((await store.view(team.thread_id,"owner")).vote.winner,null);
  await assert.rejects(store.send("Muse",{...vote,idempotency_key:randomUUID()}),/이미 투표/);
  await store.send("Cue",{...vote,idempotency_key:randomUUID()});
  assert.equal((await store.view(team.thread_id,"owner")).vote.winner,a.envelope.message_id);
  await store.send("Codex",message(team.thread_id,"Muse","CRITIQUE",{text:"A fails a hard requirement",verdict:"BLOCK"},
    {reply_to:a.envelope.message_id}));
  assert.equal((await store.view(team.thread_id,"owner")).vote.winner,null);
  const tight = await makeThread(["Muse"],{messages:2,per_agent:1});
  await store.send("owner",message(tight.thread_id,"Muse","INFORM",{text:"one"}));
  await assert.rejects(store.send("owner",message(tight.thread_id,"Muse","INFORM",{text:"two"})),/한도/);
});
