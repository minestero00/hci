import assert from "node:assert/strict";
import test from "node:test";
import { advance, createSession, due, lockExam, steps, submitLearning } from "../web/pilot/session.mjs";

function reach(session, kind) {
  while (steps(session)[session.index].kind !== kind) advance(session, {}, 1000);
  return steps(session)[session.index].item;
}

test("the hint policy counts only numeric submissions and locks at the third attempt", () => {
  const session = createSession("hint", 0, () => 0);
  const item = reach(session, "learn");
  const active = session.active;
  assert.equal(active.deadline, 111_000);
  assert.deepEqual(active.hintExposures.map(hint => hint.stage), [1]);
  for (const [index, answer] of ["2원", "2", "3", "4"].entries()) {
    active.draft.answer = answer;
    assert.equal(submitLearning(session, item, 2000 + index), index > 0);
  }
  assert.deepEqual(active.hintExposures.map(hint => hint.stage), [1, 2, 3]);
  assert.equal(active.attempts.length, 3);
  assert.equal(active.locked.reason, "attemptLimit");
  assert.equal(due(session, 11_999), false);
  assert.equal(due(session, 12_003), true);
  assert.equal(session.responses[item.id].elapsedMs, 1003);
});

test("the solution policy exposes all steps and closes after one submission", () => {
  const session = createSession("solution", 0, () => 0);
  const item = reach(session, "learn");
  assert.equal(session.active.hintExposures.length, 3);
  session.active.draft.answer = "2";
  assert.equal(submitLearning(session, item, 2000), true);
  assert.equal(session.active.locked.reason, "attemptLimit");
  assert.equal(submitLearning(session, item, 3000), false);
});

test("an early exam submission waits and a timeout preserves the current draft", () => {
  const session = createSession("hint", 0, () => 0);
  const item = reach(session, "exam");
  const deadline = session.active.deadline;
  session.active.draft = { answer: "5", explanation: "1 + 4" };
  lockExam(session.active, "submitted", 2000);
  session.active.draft.answer = "99";
  assert.equal(due(session, deadline - 1), false);
  assert.equal(due(session, deadline), true);
  assert.equal(session.responses[item.id].answer, "5");
  assert.equal(session.responses[item.id].elapsedMs, 1000);
  const next = steps(session)[session.index].item;
  session.active.draft.explanation = "3 + 2";
  assert.equal(due(session, session.active.deadline), true);
  assert.equal(session.responses[next.id].reason, "timeout");
  assert.equal(session.responses[next.id].explanation, "3 + 2");
  assert.equal(session.responses[next.id].elapsedMs, 80_000);
});
