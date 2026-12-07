import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { StudioStore } from "../src/lib/studio-store";

const startAt = Date.parse("2026-11-30T00:00:00Z");
const members = [{ agent: "Cue", role: "요구사항 분석" }, { agent: "Instinct", role: "제안 검토" }];
const input = () => ({ id: randomUUID(), title: "새 프로젝트", goal: "사용자 의견을 정리한다", members });
const payload = (id: string, lease: string, text: string, receivedAt: number) => ({
  id, lease, result: { text, receiptId: randomUUID(), receivedAt: new Date(receivedAt).toISOString() },
});

function prepared(store: StudioStore, owner: string) {
  const cue = store.pair(owner, "Cue").token;
  const instinct = store.pair(owner, "Instinct").token;
  assert.equal(store.claim(cue, startAt).job, null);
  assert.equal(store.claim(instinct, startAt).job, null);
  return [cue, instinct];
}

test("isolates accounts, rotates connection credentials, and binds replies to the claimed role", () => {
  const store = new StudioStore(":memory:");
  try {
    const [cue, instinct] = prepared(store, "customer-one");
    const otherCue = store.pair("customer-two", "Cue").token;
    const settings = input();
    const run = store.start("customer-one", settings, startAt);
    assert.equal(store.start("customer-one", settings, startAt).id, run.id);
    assert.equal(store.snapshot("customer-two").runs.length, 0);
    assert.equal(store.claim(otherCue, startAt).job, null);
    assert.throws(() => store.pause("customer-two", run.id, true, startAt), { status: 404 });
    const job = store.claim(cue, startAt).job!;
    assert.equal(store.claim(cue, startAt).job, null);
    const reply = payload(job.id, job.lease, "실제 응답 원문", startAt);
    assert.throws(() => store.settle(otherCue, reply, startAt), { status: 409 });
    assert.throws(() => store.settle(instinct, reply, startAt), { status: 409 });
    store.revoke("customer-one", "Cue");
    assert.throws(() => store.claim(cue, startAt), { status: 401 });
    const replacement = store.pair("customer-one", "Cue").token;
    const reclaimed = store.claim(replacement, startAt).job!;
    assert.equal(reclaimed.id, job.id);
    assert.notEqual(reclaimed.lease, job.lease);
    assert.throws(() => store.settle(replacement, reply, startAt), { status: 409 });
  } finally { store.close(); }
});

test("preserves job identity across restarts and automatically hands verified output to a peer", () => {
  const temp = mkdtempSync(join(tmpdir(), "autoss-studio-"));
  const file = join(temp, "studio.sqlite");
  let store = new StudioStore(file);
  try {
    const tokens = prepared(store, "customer");
    const goal = store.start("customer", input(), startAt);
    const first = store.claim(tokens[0], startAt).job!;
    store.close();
    store = new StudioStore(file);
    let time = startAt + 61_000;
    const again = store.claim(tokens[0], time).job!;
    assert.equal(again.id, first.id);
    assert.throws(() => store.settle(tokens[0], payload(first.id, first.lease, "늦은 응답", time), time), { status: 409 });
    for (const phase of ["work", "review", "final"]) {
      for (const [index, token] of tokens.entries()) {
        const job = phase === "work" && index === 0 ? again : store.claim(token, time).job!;
        assert.equal(job.phase, phase);
        if (phase === "review") assert.match(job.prompt, new RegExp("실측 work " + (1 - index)));
        if (phase === "final") assert.match(job.prompt, new RegExp("실측 review " + (1 - index)));
        const reply = payload(job.id, job.lease, "실측 " + phase + " " + index, time);
        assert.equal(store.settle(token, reply, time).state, "done");
        assert.equal(store.settle(token, reply, time).state, "done");
      }
      time += 1000;
    }
    const [run] = store.snapshot("customer").runs;
    assert.equal(run.id, goal.id);
    assert.equal(run.state, "done");
    assert.equal(run.jobs.filter(job => job.result).length, 6);
  } finally { store.close(); rmSync(temp, { recursive: true }); }
});

test("records provider blocks and does not advance paused or expired work", () => {
  const store = new StudioStore(":memory:");
  try {
    const [cue, instinct] = prepared(store, "customer");
    const run = store.start("customer", input(), startAt);
    const first = store.claim(cue, startAt).job!;
    store.pause("customer", run.id, true, startAt);
    assert.equal(store.claim(instinct, startAt).job, null);
    assert.equal(store.settle(cue, { id: first.id, lease: first.lease }, startAt).state, "paused");
    store.settle(cue, payload(first.id, first.lease, "답변이 도착했습니다", startAt), startAt);
    assert.equal(store.snapshot("customer").runs[0].phase, "work");
    store.pause("customer", run.id, false, startAt);
    store.expire(startAt + 31 * 60_000);
    assert.equal(store.snapshot("customer").runs[0].state, "blocked");
    const time = startAt + 32 * 60_000;
    store.pause("customer", run.id, false, time);
    const job = store.claim(instinct, time).job!;
    store.settle(instinct, { ...payload(job.id, job.lease, "외부 승인 필요", time), blocked: true }, time);
    const [blocked] = store.snapshot("customer").runs;
    assert.equal(blocked.state, "blocked");
    assert.equal(blocked.jobs.find(j => j.id === job.id)?.result?.text, "외부 승인 필요");
    assert.throws(() => store.pause("customer", run.id, false, time), { status: 409 });
  } finally { store.close(); }
});

test("keeps added agents account-scoped and lets a team grow beyond the six defaults", () => {
  const store = new StudioStore(":memory:");
  try {
    const owner = "customer-a", other = "customer-b";
    const custom = store.addLocalAgent(owner, { name: "문서 검토", model: "gemma3:4b" });
    assert.equal(store.addLocalAgent(owner, { name: "문서 검토", model: "gemma3:4b" }).id, custom.id);
    assert.equal(store.snapshot(owner).agents.length, 7);
    assert.equal(store.snapshot(other).agents.length, 6);
    assert.throws(() => store.pair(other, custom.id), { status: 404 });
    assert.throws(() => store.start(other, { ...input(), members: [...members, { agent: custom.id, role: "검토" }] }), { status: 404 });
    assert.throws(() => store.addLocalAgent(owner, { name: "모델 혼동", model: "optimus:cloud" }), { status: 400 });
    const chosen = store.snapshot(owner).agents.map(agent => ({ agent: agent.id, role: "분석" }));
    const paired = chosen.map(({ agent }) => store.pair(owner, agent));
    const local = paired.find(pair => pair.agent === custom.id)!;
    assert.equal(store.runnerInfo(local.token).model, "gemma3:4b");
    assert.throws(() => store.claim(local.token, startAt), { status: 409 });
    for (const connection of paired) store.claim(connection.token, startAt, connection.driver);
    const run = store.start(owner, { ...input(), members: chosen }, startAt);
    assert.equal(run.jobs.length, 7);
    assert.equal(run.members.find(member => member.agent === custom.id)?.name, "문서 검토");
    const job = store.claim(local.token, startAt, "ollama").job!;
    assert.match(job.prompt, /내 역할: 분석/);
    store.settle(local.token, payload(job.id, job.lease, "로컬 모델의 점검 응답", startAt), startAt);
    assert.equal(store.snapshot(owner).runs[0].jobs.find(item => item.agent === custom.id)?.state, "done");
  } finally { store.close(); }
});

test("continues with actual peer work when a connected participant does not answer", () => {
  const store = new StudioStore(":memory:");
  try {
    const owner = "customer";
    const [cue, instinct] = prepared(store, owner);
    const vooy = store.pair(owner, "Vooy").token;
    store.claim(vooy, startAt, "hub", "limited");
    const run = store.start(owner, { ...input(), members: [...members, { agent: "Vooy", role: "사실 확인" }] }, startAt);
    assert.equal(store.claim(vooy, startAt, "hub", "limited").job, null);
    assert.equal(store.snapshot(owner).connections.find(c => c.agent === "Vooy")?.health, "limited");
    for (const [agent, token] of [["Cue", cue], ["Instinct", instinct]]) {
      const job = store.claim(token, startAt).job!;
      const reply = payload(job.id, job.lease, agent + " 결과", startAt);
      store.settle(token, reply, startAt);
      assert.throws(() => store.settle(token, { ...reply, blocked: true }, startAt), { status: 409 });
      assert.throws(() => store.settle(token, { ...reply, result: { ...reply.result, text: "변경된 회신" } }, startAt), { status: 409 });
    }
    const time = startAt + 30 * 60_000;
    store.expire(time);
    const review = store.snapshot(owner, run.id).runs[0];
    assert.equal(review.phase, "review");
    assert.equal(review.jobs.find(j => j.agent === "Vooy")?.state, "timed-out");
    assert.equal(review.jobs.find(j => j.agent === "Vooy")?.result, null);
    for (const phase of ["review", "final"]) {
      for (const [token, peer] of [[cue, "Instinct"], [instinct, "Cue"]]) {
        const job = store.claim(token, time).job!;
        assert.equal(job.phase, phase);
        assert.ok(job.prompt.includes(peer));
        assert.equal(job.prompt.includes("undefined"), false);
        const reply = payload(job.id, job.lease, peer + " 동료 검토", time);
        store.settle(token, reply, time);
      }
    }
    assert.equal(store.snapshot(owner, run.id).runs[0].state, "partial");
    assert.equal(store.claim(vooy, time, "hub", "ready").job, null);
  } finally { store.close(); }
});

test("a paused lease does not monopolize the agent and never renews in the background", () => {
  const store = new StudioStore(":memory:");
  try {
    const [cue] = prepared(store, "customer");
    const paused = store.start("customer", input(), startAt);
    const original = store.claim(cue, startAt).job!;
    store.pause("customer", paused.id, true, startAt);
    assert.equal(store.settle(cue, original, startAt + 59_000).state, "paused");
    const next = store.start("customer", { ...input(), title: "다른 목표" }, startAt);
    assert.equal(store.claim(cue, startAt + 59_000).job?.id, next.jobs[0].id);
    assert.throws(() => store.settle(cue, original, startAt + 61_000), { status: 409 });
  } finally { store.close(); }
});

test("migrates existing credentials and keeps the last runner state across restarts", () => {
  const temp = mkdtempSync(join(tmpdir(), "autoss-studio-health-"));
  const file = join(temp, "studio.sqlite");
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE studio_connections (owner TEXT NOT NULL, agent TEXT NOT NULL, digest TEXT NOT NULL UNIQUE, seen_at INTEGER, PRIMARY KEY(owner, agent))");
  old.prepare("INSERT INTO studio_connections VALUES (?, ?, ?, ?)").run("prior", "Cue", "legacy-digest", startAt);
  old.close();
  let store = new StudioStore(file);
  try {
    assert.deepEqual(store.snapshot("prior").connections.map(c => ({ ...c })), [
      { agent: "Cue", seenAt: startAt, health: "unobserved" },
    ]);
    const [cue, instinct] = prepared(store, "customer");
    store.claim(cue, startAt, "hub", "unavailable");
    store.claim(instinct, startAt, "hub", "ready");
    store.close();
    store = new StudioStore(file);
    assert.equal(store.snapshot("customer").connections[0].health, "unavailable");
    assert.throws(() => store.start("customer", input(), startAt), { status: 409 });
  } finally { store.close(); rmSync(temp, { recursive: true }); }
});
