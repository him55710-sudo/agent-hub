import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { listPokeRecords, PokeRecordConflict, readPokeRecord, writePokeRecord } from "../src/lib/poke-records";
import { POST } from "../src/app/api/poke-server-store/route";

test("local records survive a fresh read, stay owner scoped and reserve request UUIDs once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "autoss-poke-store-")), scope = "a".repeat(64), id = randomUUID();
  try {
    const first = writePokeRecord(dir, scope, id, { id, state: "sending" });
    assert.equal(readPokeRecord(dir, scope, id)?.value.state, "sending");
    assert.equal(readPokeRecord(dir, "b".repeat(64), id), undefined);
    assert.throws(() => writePokeRecord(dir, scope, id, { id, state: "sending" }), PokeRecordConflict);
    const changes = await Promise.allSettled(Array.from({ length: 10 }, (_, index) => Promise.resolve().then(() =>
      writePokeRecord(dir, scope, id, { id, state: "waiting", index }, first.etag))));
    assert.equal(changes.filter(change => change.status === "fulfilled").length, 1);
    assert.equal(listPokeRecords(dir, scope).length, 1);
    assert.throws(() => readPokeRecord(dir, "../outside", id));
    assert.throws(() => writePokeRecord(dir, scope, "../outside", {}));
    assert.throws(() => writePokeRecord(dir, scope, randomUUID(), { id: "different" }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("the actual local write route rejects foreign origins and returns a CAS conflict", async () => {
  const dir = mkdtempSync(join(tmpdir(), "autoss-poke-route-")), previous = process.env.AGENT_HUB_LOCAL_DIR;
  process.env.AGENT_HUB_LOCAL_DIR = dir;
  const id = randomUUID(), input = { scope: "c".repeat(64), id, value: { id, state: "sending" } };
  const request = (origin: string) => new Request("http://127.0.0.1:39217/api/poke-server-store", { method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(input) });
  try {
    assert.equal((await POST(request("https://evil.example"))).status, 403);
    assert.equal((await POST(request("http://127.0.0.1:39217"))).status, 200);
    assert.equal((await POST(request("http://127.0.0.1:39217"))).status, 409);
  } finally { if (previous === undefined) delete process.env.AGENT_HUB_LOCAL_DIR; else process.env.AGENT_HUB_LOCAL_DIR = previous; rmSync(dir, { recursive: true, force: true }); }
});
