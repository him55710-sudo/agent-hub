import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  advancePlanningMeetings, busWireMessage, claimBusMessage, readBus, receiveBusReceipt, startPlanningMeeting, type BusMessage,
} from "../src/lib/agent-message-bus";
import { planningAgents, type PlanningAgent } from "../src/lib/planning-meeting";
import { initializeTaskLedger } from "../src/lib/task-ledger";

function workspace(t: { after: (cleanup: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), "hub-meeting-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeTaskLedger(dir, readBus(dir));
  return dir;
}

function start(dir: string, projectId = "contest") {
  const input = { id: randomUUID(), projectId, title: "아이디어 공모전", brief: "공모 요강. 개인 작업. 추가 비용 0원." };
  const session = startPlanningMeeting(dir, input);
  assert.deepEqual(startPlanningMeeting(dir, input), session);
  return session.id;
}

function session(dir: string, id: string) {
  return readBus(dir).sessions.find(item => item.id === id)!;
}

function answer(dir: string, id: string, raw: string) {
  const message = claimBusMessage(dir, id, "browser")!;
  const receipt = { agent: message.to, requestId: id, target: "fixture",
    providerMessageId: randomUUID(), transport: "browser" as const, at: message.attemptAt!,
    raw: `AH-DONE ${id} ${message.to}\nrequest_id: ${id}\n${raw}\nAH-END` };
  assert.throws(() => receiveBusReceipt(dir, id, { ...receipt, requestId: randomUUID() }), /일치/);
  receiveBusReceipt(dir, id, receipt);
}

const direction = ["EXP", "EXP", "EVD", "EVD", "OPS", "OPS"];
const draft = (agent: PlanningAgent) => `방향: ${direction[planningAgents.indexOf(agent)]}\n기획: ${agent} 제안\n시안: ${agent} 화면 → 결과\n근거: ${agent} 검증 실험`;
const critique = (agent: PlanningAgent, fit = "PASS") => `입장: ${agent}\n비교: 실제 두 화면을 비교\n검증: ${fit}\n근거: ${agent} 자체 확인\n반영: 시안의 결과 화면을 구체화`;

function step(dir: string) {
  advancePlanningMeetings(dir, readBus(dir));
}

function discuss(dir: string, id: string, blocked?: PlanningAgent) {
  const meeting = session(dir, id).planning!, { proposals } = meeting.rounds;
  for (const { id: messageId, agent } of proposals.slice(0, -1)) answer(dir, messageId, draft(agent));
  step(dir);
  assert.equal(session(dir, id).planning?.phase, "proposals");
  const last = proposals.at(-1)!;
  answer(dir, last.id, draft(last.agent) + "\n[TO: Cue]\n외부 요청으로 보내면 안 됩니다.\n[END]");
  const old = readBus(dir);
  assert.equal(old.messages.filter(message => message.sessionId === id).length, 6);
  advancePlanningMeetings(dir, old);
  advancePlanningMeetings(dir, old);
  const discussion = session(dir, id).planning!;
  const messages = new Map(readBus(dir).messages.map(m => [m.id, m]));
  assert.equal(discussion.rounds.discussion.length, 6);
  assert.equal(readBus(dir).messages.filter(message => message.sessionId === id).length, 12);
  for (const { id: messageId, agent } of discussion.rounds.discussion) {
    const peer = discussion.pairs[agent]!;
    assert.equal(discussion.pairs[peer], agent);
    assert.notEqual(direction[planningAgents.indexOf(agent)], direction[planningAgents.indexOf(peer)]);
    assert.match(messages.get(messageId)!.body, new RegExp(peer + " 화면"));
    answer(dir, messageId, critique(agent, peer === blocked ? "UNKNOWN" : "PASS"));
  }
  step(dir);
  const deciding = session(dir, id), decision = deciding.planning!.rounds.decision[0];
  const request = readBus(dir).messages.find(message => message.id === decision.id)!;
  assert.ok(busWireMessage(request, deciding).length <= 3000);
  return decision;
}

test("holds for six isolated proposals, routes real peer replies, and decides without a vote", t => {
  const dir = workspace(t), id = start(dir);
  const messages = readBus(dir).messages;
  assert.equal(messages.length, 6);
  for (const message of messages) {
    assert.equal(message.from, "owner");
    assert.match(message.body, /독립안/);
    for (const other of messages.filter(item => item.to !== message.to)) assert.ok(!message.body.includes(other.to));
  }
  const judgment = discuss(dir, id);
  answer(dir, judgment.id, "결정: 채택\n후보: Pickle\n이유: 근거와 시안 비교에서 우세\n결과: 결과 화면을 수정하고 노트북에서 첫 검증");
  step(dir);
  const finished = session(dir, id).planning!;
  assert.deepEqual(finished.decision, { kind: "evidence", winner: "Pickle", sourceMessageIds: [judgment.id] });
  assert.equal(finished.rounds.vote.length, 0);
  const same = start(dir), different = start(dir, "another");
  assert.equal(Object.keys(session(dir, same).planning!.memory).length, 6);
  assert.deepEqual(session(dir, different).planning!.memory, {});
  const own = readBus(dir).messages.find(message => message.sessionId === same && message.to === "Pickle")!;
  assert.match(own.body, /Pickle 제안.*Pickle 자체 확인/);
  assert.doesNotMatch(own.body, /Cue 제안|Dot 자체 확인/);
});

test("needs actual support and verified constraints before an optional vote", t => {
  const dir = workspace(t), id = start(dir), judgment = discuss(dir, id, "Dot");
  const result = "결정: 투표\n후보: Dot,Cue\n이유: 둘 다 좋아 보임\n결과: 경험과 운용을 비교";
  answer(dir, judgment.id, result);
  step(dir);
  const repair = session(dir, id).planning!.rounds.decision[0];
  assert.equal(repair.firstId, judgment.id);
  assert.notEqual(repair.id, judgment.id);
  answer(dir, repair.id, result);
  step(dir);
  assert.equal(session(dir, id).planning?.phase, "held");
  assert.equal(session(dir, id).planning?.rounds.vote.length, 0);
});

for (const [support, expected] of [[4, "complete"], [3, "held"]] as const) {
  test(`optional six-way ballot with ${support} votes for the leading candidate`, t => {
    const dir = workspace(t), id = start(dir), judgment = discuss(dir, id);
    answer(dir, judgment.id, "결정: 투표\n후보: Cue,Dot\n이유: 심사 점수가 같고 두 시안에 각자 지지가 있음\n결과: 첫 사용자 체험과 확인 가능성 중 무엇을 우선할지 선택");
    step(dir);
    const vote = session(dir, id).planning!.rounds.vote;
    assert.equal(vote.length, 6);
    for (const [i, ballot] of vote.entries()) answer(dir, ballot.id, `선택: ${i < support ? "Cue" : "Dot"}\n이유: 두 시안을 비교한 내 기준`);
    step(dir);
    const finished = session(dir, id).planning!;
    assert.equal(finished.phase, expected);
    assert.deepEqual(finished.tally, { Cue: support, Dot: 6 - support });
    assert.equal(finished.decision?.winner, support > 3 ? "Cue" : undefined);
  });
}

test("records a deadline hold and keeps incomplete proposals out of discussion", t => {
  const dir = workspace(t), id = start(dir), meeting = session(dir, id).planning!;
  const first = meeting.rounds.proposals[0];
  answer(dir, first.id, draft(first.agent));
  advancePlanningMeetings(dir, readBus(dir), Date.parse(meeting.deadlineAt) + 1);
  assert.equal(session(dir, id).planning?.phase, "held");
  assert.equal(session(dir, id).planning?.rounds.discussion.length, 0);
  const messages: BusMessage[] = readBus(dir).messages;
  assert.equal(messages.filter(message => message.stopped).length, 5);
  assert.ok(messages.find(message => message.id === first.id)?.receipt);
});
