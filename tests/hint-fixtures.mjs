import { advance, applyAssignment, createSession, nextLearning, steps, submitExam, submitLearning } from "../web/pilot/session.mjs";

export function startFixture(batchId, now = 1_000) {
  const session = createSession(null, now, Math.random, batchId);
  session.mode = "technical";
  advance(session, { consent: "on" }, now + 1);
  session.revision++;
  return session;
}

export function baselineFixture(session) {
  const start = session.createdAt;
  while (steps(session)[session.index].kind !== "learningIntro") {
    const kind = steps(session)[session.index].kind;
    const values = {
      background: { eligible: "on", priorExposure: "no" },
      baselineEstimate: { relations: 1, rates: 1, costs: 1 },
      efficacyPre: { q1: 30, q2: 50, q3: 70 },
    }[kind] ?? { answer: "1", explanation: "합성 답안" };
    advance(session, values, start + session.index + 1);
  }
  session.revision++;
  return session;
}

export function finishFixture(session, assignment) {
  const start = session.active.startedAt;
  applyAssignment(session, assignment, start + 1);
  while (session.status === "running") {
    const { kind, item } = steps(session)[session.index];
    const now = session.active.startedAt + 100;
    if (kind === "learn") {
      if (session.condition === "hint") {
        session.active.draft.answer = "-999";
        submitLearning(session, item, now);
      }
      session.active.draft.answer = String(item.value);
      submitLearning(session, item, now + 10);
      nextLearning(session, now + 11);
      continue;
    }
    if (kind === "exam") {
      session.active.draft = { answer: "1", explanation: "합성 시험 답안" };
      submitExam(session, "submitted", now);
      continue;
    }
    const values = {
      preEstimate: { relations: 5, rates: 4, costs: 3 },
      postEstimate: { relations: 4, rates: 4, costs: 3 },
      reviewChoice: { area: "costs", need: 5 },
      efficacyPost: { q1: 40, q2: 60, q3: 80 },
      usefulness: { q1: 1, q2: 2, q3: 3, q4: 4, q5: 5, q6: 6, external: "no", prohibitedTools: ["none"], paperNotes: "yes" },
    }[kind] ?? {};
    advance(session, values, now);
  }
  session.revision++;
  return session;
}
