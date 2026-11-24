import assert from "node:assert/strict";
import { test } from "node:test";
import { applyLivePatch, livePatchPublisher } from "../src/lib/live-patch";
import type { LiveSnapshot } from "../src/lib/live-types";

const snapshot = (): LiveSnapshot => ({
  connection: { ready: true, detail: "connected" }, approvals: [],
  rooms: [{ id: "room", title: "Coding", workspace: "C:/project", createdAt: "now", paused: false,
    sessions: [{ role: "Dot", status: "working" }],
    messages: Array.from({length: 200}, (_,n) => ({id:String(n),at:"now",from:"Dot",to:"오너",kind:"answer",body:"code\n".repeat(300)})) }],
});
const wire = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

test("streamed changes reconstruct full state without retransmitting history", () => {
  const server = snapshot(), publish = livePatchPublisher();
  publish(server);
  const client = wire(server), preserved = client.rooms[0].messages[0];
  server.rooms[0].messages[199].body += "streamed delta";
  server.rooms[0].messages[199].streaming = true;
  const patch = wire(publish(server)!);
  assert.equal(patch.rooms[0].messages.length, 1);
  assert.ok(JSON.stringify(patch).length < JSON.stringify(server).length / 100);
  const next = applyLivePatch(client,patch);
  assert.deepEqual(next, server);
  assert.equal(next.rooms[0].messages[0],preserved);
  assert.equal(publish(server),undefined);
});

test("new rooms, messages, session changes and cleared approvals survive the wire", () => {
  const server = snapshot(), publish = livePatchPublisher(); publish(server);
  let client = wire(server);
  server.approvals.push({id:"approval",roomId:"room",role:"Dot",method:"input",body:"question"});
  server.rooms[0].sessions[0].status = "waiting";
  client = applyLivePatch(client,wire(publish(server)!));
  assert.deepEqual(client,server);
  server.approvals = [];
  server.rooms.push({...snapshot().rooms[0],id:"second",messages:[]});
  server.rooms[0].messages.push({...server.rooms[0].messages[0],id:"new"});
  client = applyLivePatch(client,wire(publish(server)!));
  assert.deepEqual(client,server);
  server.rooms[0].messages.shift();
  server.rooms.pop();
  client = applyLivePatch(client,wire(publish(server)!));
  assert.deepEqual(client,server);
});
