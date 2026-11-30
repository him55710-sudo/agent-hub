import test from "node:test";
import assert from "node:assert/strict";
import { openMeeting, phaseDependencies, type Meeting } from "../src/lib/kirio";
import { reviewHandoffRounds, type HandoffTiming } from "../src/lib/handoff-review";
import type { ProjectRun, Step } from "../src/lib/project-plan";

const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
function fixture() {
  const run = { id: "run", mode: "connected", stages: [], council: { rounds: [], dependencies: { Dot: ["Cue"] } } } as unknown as ProjectRun;
  const evidence: HandoffTiming[] = [];
  for (const [index, opened] of [0, 400].entries()) {
    const round = { id: "round-" + index, agenda: "work", opened: iso(opened), closed: iso(opened + 310),
      dispatchDependencies: { Dot: ["Cue"] } } as Meeting;
    run.council!.rounds.push(round);
    for (const [role, started, at] of [["Cue", 2, 100], ["Dot", 210, 300]] as const) {
      const stepId = round.id + "-" + role;
      run.stages.push({ id: stepId, role, roundId: round.id, status: "done" } as Step);
      evidence.push({ runId: run.id, stepId, role, started: (opened + started) * 1000, at: (opened + at) * 1000, source: "실제 서비스" });
    }
  }
  return { run, evidence };
}

test("the work round keeps its own approved dependencies", () => {
  const { run } = fixture();
  openMeeting(run, "work");
  const round = run.council!.rounds.at(-1)!;
  run.council!.dependencies!.Dot = ["Poke"];
  assert.deepEqual(phaseDependencies(run.council!, round)?.Dot, ["Cue"]);
});

test("handoff review distinguishes a repeated dispatch delay from provider time", () => {
  const { run, evidence } = fixture();
  const review = reviewHandoffRounds([run], evidence);
  assert.equal(review.rounds.length, 2);
  assert.equal(review.rounds[0].rows.find(row => row.role === "Dot")?.wait, 110);
  assert.equal(review.rounds[0].rows.find(row => row.role === "Dot")?.response, 90);
  assert.deepEqual(review.repeated, [{ role: "Dot", source: "실제 서비스", rounds: 2, maxWait: 110 }]);
  run.events = [{ text: "일시정지", at: iso(150) }];
  assert.equal(reviewHandoffRounds([run], evidence).repeated.length, 0);
});

test("historic or contradictory graph evidence must not be promoted to a measured gap", () => {
  const { run, evidence } = fixture();
  delete run.council!.rounds[0].dispatchDependencies;
  evidence[3].started = 490_000;
  const review = reviewHandoffRounds([run], evidence);
  assert.ok(review.rounds.every(phase => !phase.graphVerified && phase.rows.every(row => row.wait === null)));
  assert.equal(review.repeated.length, 0);
});
