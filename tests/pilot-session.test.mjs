import assert from "node:assert/strict";
import test from "node:test";
import { advance, applyAssignment, assignmentSlots, createSession, nextLearning, steps, submitExam, submitLearning, validAssignment } from "../web/pilot/session.mjs";

function reach(session, kind) {
  while (steps(session)[session.index].kind !== kind) advance(session, {}, 1000);
  return steps(session)[session.index].item;
}

test("a seeded 30-slot assignment balances six cells in each block", () => {
  let seed = 42;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  assert.deepEqual([6, 12, 30, 120].map(count => assignmentSlots(count, random).length), [6, 12, 30, 120]);
  for (const count of [0, 2, 8, 126]) assert.throws(() => assignmentSlots(count, random), /6의 배수/);
  const orders = ["relations,rates,costs", "rates,costs,relations", "costs,relations,rates"];
  const expected = ["hint", "solution"].flatMap(condition => orders.map(order => `${condition}:${order}`)).sort();
  seed = 42;
  const slots = assignmentSlots(30, random);
  const cells = slots.map(slot => `${slot.condition}:${slot.order.join()}`);
  for (let i = 0; i < cells.length; i += 6) {
    assert.deepEqual(cells.slice(i, i + 6).sort(), expected);
  }
  assert.notDeepEqual(cells.slice(0, 6), cells.slice(6, 12));
  for (const condition of ["hint", "solution"]) {
    assert.equal(slots.filter(slot => slot.condition === condition).length, 15);
  }
  for (const cell of expected) assert.equal(cells.filter(value => value === cell).length, 5);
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
  assert.equal(active.deadline, undefined);
  assert.deepEqual(active.hintExposures.map(hint => hint.stage), [1]);
  for (const [index, answer] of ["2원", "2", "3", "4"].entries()) {
    active.draft.answer = answer;
    assert.equal(submitLearning(session, item, 200_000 + index), index > 0);
  }
  assert.deepEqual(active.hintExposures.map(hint => hint.stage), [1, 2, 3]);
  assert.equal(active.attempts.length, 3);
  assert.equal(active.locked.reason, "attemptLimit");
  nextLearning(session, 300_000);
  assert.equal(session.responses[item.id].elapsedMs, 199_003);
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

test("exam submissions advance immediately even after the former time limit", () => {
  const session = createSession("hint", 0, () => 0);
  const item = reach(session, "exam");
  const index = session.index;
  assert.equal(session.active.deadline, undefined);
  session.active.draft = { answer: " 5 ", explanation: "1 + 4" };
  submitExam(session, "submitted", 100_000);
  assert.equal(session.index, index + 1);
  assert.equal(session.responses[item.id].answer, "5");
  assert.equal(session.responses[item.id].explanation, "1 + 4");
  assert.equal(session.responses[item.id].elapsedMs, 99_000);
  const next = steps(session)[session.index].item;
  submitExam(session, "unknown", 100_001);
  assert.equal(session.index, index + 2);
  assert.equal(session.responses[next.id].reason, "unknown");
  assert.equal(session.responses[next.id].elapsedMs, 1);
});
