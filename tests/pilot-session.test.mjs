import assert from "node:assert/strict";
import test from "node:test";
import { advance, applyAssignment, assignmentSlots, createSession, due, lockExam, steps, submitLearning, validAssignment } from "../web/pilot/session.mjs";

function reach(session, kind) {
  while (steps(session)[session.index].kind !== kind) advance(session, {}, 1000);
  return steps(session)[session.index].item;
}

test("assignment balances each pair and shuffles all six area orders independently", () => {
  let seed = 42;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  assert.deepEqual([2, 6, 8, 30].map(count => assignmentSlots(count, random).length), [2, 6, 8, 30]);
  assert.throws(() => assignmentSlots(5, random), /짝수/);
  const slots = assignmentSlots(120, random);
  for (let i = 0; i < slots.length; i += 2) {
    assert.deepEqual(slots.slice(i, i + 2).map(slot => slot.condition).sort(), ["hint", "solution"]);
  }
  for (const condition of ["hint", "solution"]) {
    assert.equal(new Set(slots.filter(slot => slot.condition === condition).map(slot => slot.order.join())).size, 6);
  }
  assert.ok(slots.every(validAssignment));
  assert.equal(validAssignment({ condition: "hint", order: ["relations", "relations", "costs"] }), false);
});

test("the assigned area order carries through learning and the independent exam", () => {
  const session = createSession(null, 0, () => 0, "batch");
  reach(session, "learningIntro");
  const order = ["costs", "rates", "relations"];
  applyAssignment(session, { condition: "hint", order, sequence: 3, participantCode: "test" }, 2000, () => 0);
  assert.deepEqual(steps(session).filter(step => step.kind === "learn").map(step => step.item.area),
    order.flatMap(area => [area, area]));
  assert.deepEqual(steps(session).filter(step => step.kind === "exam").map(step => step.item.area),
    order.flatMap(area => [area, area, area]));
});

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
