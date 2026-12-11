import { AREAS, BASELINE, CURRENT_EXAM_VERSION, VERSION, examItems, learningItems } from "./content.mjs";

const areas = Object.keys(AREAS);
const areaOrders = areas.map((_, index) => [...areas.slice(index), ...areas.slice(0, index)]);
const conditions = ["solution", "hint"];

function shuffle(items, random) {
  const result = [...items];
  for (let end = result.length - 1; end > 0; end--) {
    const index = Math.floor(random() * (end + 1));
    [result[end], result[index]] = [result[index], result[end]];
  }
  return result;
}

const fixed = (id, phase) => ({ id, kind: id, phase });
const questions = (items, kind, phase) => items.map((item, index) => ({
  id: item.id, kind, phase, item, number: index + 1, total: items.length,
}));

export function assignmentSlots(count, random = Math.random) {
  if (!Number.isInteger(count) || count < 6 || count > 120 || count % 6) throw Error("배정 인원은 6~120명 사이의 6의 배수로 입력하세요.");
  const block = conditions.flatMap(condition => areaOrders.map(order => ({ condition, order })));
  return Array.from({ length: count / block.length }, () => shuffle(block, random)).flat();
}

export function validAssignment(value) {
  const order = value?.order;
  return conditions.includes(value?.condition) && Array.isArray(order) &&
    order.length === areas.length && areas.every(area => order.includes(area));
}

function examOrderFor(order, random, version) {
  const exam = examItems(version);
  return order.flatMap(area => shuffle(exam.filter(item => item.area === area), random).map(item => item.id));
}

export function createSession(condition, now, random = Math.random, batchId = null, examVersion = CURRENT_EXAM_VERSION) {
  const order = areaOrders[Math.floor(random() * areaOrders.length)];
  return {
    version: VERSION,
    mode: "demo",
    id: globalThis.crypto.randomUUID(),
    condition: batchId ? null : condition ?? (random() < 0.5 ? "solution" : "hint"),
    order,
    examVersion,
    examOrder: examOrderFor(order, random, examVersion),
    createdAt: now,
    batchId,
    status: "running",
    revision: 0,
    index: 0,
    active: newStep("consent", now),
    responses: {},
  };
}

export function applyAssignment(session, assignment, now, random = Math.random) {
  if (session.condition || steps(session)[session.index].kind !== "learningIntro" || !validAssignment(assignment)) {
    throw Error("배정을 적용할 수 없는 단계입니다.");
  }
  const { condition, order, sequence, participantCode } = assignment;
  Object.assign(session, {
    condition, order, examOrder: examOrderFor(order, random, session.examVersion),
    allocation: { sequence, participantCode, assignedAt: now },
  });
}

export function steps(session) {
  const exam = examItems(session.examVersion);
  const learning = learningItems(session.examVersion);
  return [
    fixed("consent", 0),
    fixed("background", 0),
    fixed("practice", 0),
    fixed("efficacyPre", 0),
    fixed("baselineEstimate", 1),
    ...questions(BASELINE, "baseline", 1),
    fixed("learningIntro", 2),
    ...questions(session.order.flatMap(area => learning.filter(item => item.area === area)), "learn", 2),
    fixed("preEstimate", 3),
    fixed("reviewChoice", 3),
    fixed("examIntro", 4),
    ...questions(session.examOrder.map(id => exam.find(item => item.id === id)), "exam", 4),
    fixed("postEstimate", 5),
    fixed("efficacyPost", 6),
    fixed("usefulness", 6),
    fixed("done", 6),
  ];
}

function newStep(kind, now) {
  return {
    startedAt: now,
    draft: {},
    ...(kind === "learn" && { attempts: [], hintExposures: [] }),
  };
}

export function advance(session, values, now) {
  const sequence = steps(session);
  const current = sequence[session.index];
  const next = sequence[session.index + 1];
  if (!next) return;
  session.responses[current.id] = { startedAt: session.active.startedAt, ...values, submittedAt: now };
  session.index++;
  session.active = newStep(next.kind, now);
  if (next.kind === "done") session.status = "completed";
  if (next.kind === "learn") {
    const count = session.condition === "solution" ? 3 : 1;
    session.active.hintExposures = Array.from({ length: count }, (_, index) => ({ stage: index + 1, at: now }));
  }
}

export function parseAnswer(raw) {
  const value = String(raw ?? "").trim().replaceAll("−", "-");
  if (!/^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)$/.test(value)) return null;
  const number = Number(value.replaceAll(",", ""));
  return Number.isFinite(number) ? number : null;
}

export function submitLearning(session, item, now) {
  const active = session.active;
  if (active.locked) return false;
  const value = parseAnswer(active.draft.answer);
  if (value === null) return false;
  const correct = value === item.value;
  active.attempts.push({ answer: active.draft.answer, value, correct, at: now });
  const max = session.condition === "hint" ? 3 : 1;
  if (correct || active.attempts.length === max) {
    active.locked = { reason: correct ? "correct" : "attemptLimit", at: now };
  } else {
    active.hintExposures.push({ stage: active.attempts.length + 1, at: now });
    active.draft = {};
  }
  return true;
}

export function nextLearning(session, now) {
  const { startedAt, deadline, locked, attempts, hintExposures, draft } = session.active;
  if (!locked) return;
  advance(session, {
    ...(deadline != null && { deadline }), answerDraft: draft.answer ?? "", attempts, hintExposures,
    endedAt: locked.at, reason: locked.reason, elapsedMs: locked.at - startedAt,
  }, now);
}

export function submitExam(session, reason, now) {
  const { startedAt, deadline, locked, draft } = session.active;
  // A legacy session may already hold a submitted answer from before the wait was removed.
  const response = locked ?? {
    reason,
    at: now,
    answer: draft.answer?.trim() ?? "",
    explanation: draft.explanation?.trim() ?? "",
  };
  advance(session, {
    ...response, ...(deadline != null && { deadline }), elapsedMs: response.at - startedAt,
  }, now);
}
