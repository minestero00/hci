import { AREAS, BASELINE, examItems, learningItems } from "./content.mjs";
import { steps } from "./session.mjs";


export function toCSV(rows) {
  const columns = [...new Set(rows.flatMap(row => Object.keys(row)))];
  const cell = value => {
    if (value === null || value === undefined) return '""';
    let string = typeof value === "object" ? JSON.stringify(value) : String(value);
    if (typeof value === "string" && /^[\s\uFEFF]*[=+\-@]/.test(string)) string = "'" + string;
    return '"' + string.replaceAll('"', '""') + '"';
  };
  return "\uFEFF" + [columns.map(cell).join(","), ...rows.map(row => columns.map(column => cell(row[column])).join(","))].join("\r\n") + "\r\n";
}

export function agreement(ratings) {
  const pairs = Object.values(ratings)
    .filter((r) => r.rater1 && r.rater2)
    .map((r) => [r.rater1.score, r.rater2.score]);
  if (!pairs.length) return { n: 0, exact: null, weightedKappa: null };
  const n = pairs.length,
    a = [0, 0, 0],
    b = [0, 0, 0];
  let observed = 0;
  for (const [x, y] of pairs) {
    a[x]++;
    b[y]++;
    observed += Math.abs(x - y) / 2;
  }
  observed /= n;
  let expected = 0;
  for (let x = 0; x < 3; x++)
    for (let y = 0; y < 3; y++)
      expected += ((Math.abs(x - y) / 2) * a[x] * b[y]) / n ** 2;
  return {
    n,
    exact: pairs.filter(([x, y]) => x === y).length / n,
    weightedKappa: expected === 0 ? null : 1 - observed / expected,
  };
}

const areas = Object.keys(AREAS);
const complete = (values, length) => values.length === length && values.every(Number.isFinite);
const total = (values, length) => complete(values, length) ? values.reduce((a, b) => a + b, 0) : null;
const average = (values, length) => {
  const sum = total(values, length);
  return sum === null ? null : sum / length;
};
const difference = (a, b) => Number.isFinite(a) && Number.isFinite(b) ? a - b : null;
const scoresFor = (responses, key) => areas.map(area => responses[key]?.[area] ?? null);
const subtractAreas = (predicted, actual) => predicted.map((value, i) => difference(value, actual[i]));
const absMean = values => average(values.map(value => value === null ? null : Math.abs(value)), 3);
const scale = (responses, key, count) => Array.from({ length: count }, (_, i) => responses[key]?.[`q${i + 1}`] ?? null);
const responseId = (session, id) => `${session.id}-${id}`;

function activeItem(session) {
  return steps(session)[session.index]?.id;
}

function itemResponse(session, item) {
  const saved = session.responses[item.id];
  if (saved) return saved;
  if (activeItem(session) === item.id && session.active.locked) {
    return { ...session.active.locked, startedAt: session.active.startedAt, elapsedMs: session.active.locked.at - session.active.startedAt };
  }
  return null;
}

function scoredResponse(session, item, grades, missing) {
  const response = itemResponse(session, item);
  const id = responseId(session, item.id);
  const missingReason = missing.get(id);
  if (missingReason) return { response, id, missingReason, score: null, first: null, second: null, consensus: null };
  const empty = response && !response.answer?.trim() && !response.explanation?.trim();
  const first = grades.first?.get(id) ?? null;
  const second = grades.second?.get(id) ?? null;
  const consensus = grades.consensus?.get(id) ?? null;
  const score = !response ? null : empty ? 0 :
    first === null || second === null ? null : first === second ? first : consensus;
  return { response, id, empty, first, second, consensus: first !== second && first !== null && second !== null ? consensus : null, score };
}

function readTwoColumnCSV(text, expected, entryPattern, validIds) {
  const [header, ...lines] = text.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  if (header?.replaceAll('"', '').toLowerCase().trim() !== expected) throw Error(`CSV에는 ${expected} 열 두 개가 필요합니다.`);
  const result = new Map();
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    const match = line.trim().match(entryPattern);
    if (!match || !validIds.has(match[1]) || result.has(match[1])) throw Error(`CSV ${index + 2}번째 줄의 코드 또는 입력값을 확인하세요.`);
    result.set(match[1], match[2]);
  }
  return result;
}

export function parseGradeCSV(text, validIds) {
  const rows = readTwoColumnCSV(text, "response_id,score", /^"?([a-f0-9-]+-[BT][1-3](?:-[abc])?)"?,\s*"?([012]?)"?$/, validIds);
  return new Map([...rows].map(([id, value]) => [id, value === "" ? null : Number(value)]));
}

export function replaceGradeFile(grades, role, scores) {
  if (role === "consensus") {
    for (const [id, score] of scores) {
      const first = grades.first?.get(id), second = grades.second?.get(id);
      if (score !== null && (!Number.isInteger(first) || !Number.isInteger(second) || first === second)) {
        throw Error("독립 점수가 서로 다른 응답만 합의 점수를 입력할 수 있습니다.");
      }
    }
    return { ...grades, consensus: new Map([...scores].filter(([, score]) => score !== null)) };
  }
  if (!grades.consensus) return { ...grades, [role]: scores };
  const consensus = new Map([...grades.consensus].filter(([id]) => grades[role]?.get(id) === scores.get(id)));
  return { ...grades, [role]: scores, consensus };
}

export function parseExclusionCSV(text, validIds) {
  return readTwoColumnCSV(text, "session_id,exclusion_reason",
    /^"?([a-f0-9-]{36})"?,\s*"?(technical_error|duplicate|prior_exposure|confirmed_external_tool|withdrawal_requested)?"?$/, validIds);
}

export function parseMissingCSV(text, validIds) {
  return readTwoColumnCSV(text, "response_id,missing_reason",
    /^"?([a-f0-9-]+-[BT][1-3](?:-[abc])?)"?,\s*"?(technical_error)?"?$/, validIds);
}

export const isWithdrawn = (session, exclusions) => session.status === "withdrawn" ||
  exclusions.get(session.id) === "withdrawal_requested";

const rubric = "2점: 정답과 타당한 풀이 · 1점: 정답만 또는 타당한 풀이에서 단순 계산 실수 1개 · 0점: 타당한 풀이가 없는 오답·정답과 모순되는 오개념";
const columns = (prefix, values) => Object.fromEntries(areas.map((area, i) => [`${prefix}_${area}`, values[i]]));
const scaleColumns = (prefix, values) => Object.fromEntries(values.map((value, i) => [`${prefix}_q${i + 1}`, value]));

function participantRow(session, items, exclusion) {
  const r = session.responses;
  const scoredArea = (source, area, length) => total(items.filter(item => item.source === source && item.area === area).map(item => item.final_score), length);
  const actual = areas.map(area => scoredArea("exam", area, 3));
  const baseActual = areas.map(area => scoredArea("baseline", area, 1));
  const baseline = scoresFor(r, "baselineEstimate"), pre = scoresFor(r, "preEstimate"), post = scoresFor(r, "postEstimate");
  const aTotal = total(actual, 3), p1Total = total(pre, 3), p2Total = total(post, 3);
  const ePre = absMean(subtractAreas(pre, actual)), ePost = absMean(subtractAreas(post, actual));
  const lows = complete(actual, 3) ? areas.filter((_, i) => actual[i] === Math.min(...actual)) : [];
  const choice = r.reviewChoice?.area;
  const eligible = r.background?.eligible === "on";
  const practice = r.practice;
  const knownExposure = r.background?.priorExposure;
  const efficacyPre = scale(r, "efficacyPre", 3), efficacyPost = scale(r, "efficacyPost", 3), usefulness = scale(r, "usefulness", 6);
  const remarks = [];
  if (!eligible) remarks.push("eligibility_unconfirmed");
  if (knownExposure === "yes") remarks.push("prior_exposure");
  if (!session.condition) remarks.push("unassigned");
  if (p1Total === null) remarks.push("missing_prediction");
  if (aTotal === null) remarks.push("missing_or_ungraded_exam");
  if (exclusion) remarks.push(exclusion);
  const primaryReady = remarks.length === 0;
  if (knownExposure !== "yes" && knownExposure !== "no") remarks.push("prior_exposure_unconfirmed");
  if (r.usefulness?.external === "yes") remarks.push("reported_external_tool");
  return {
    session_id: session.id, participant_code: session.allocation?.participantCode, cohort: session.mode, exam_version: session.examVersion ?? 1,
    condition: session.condition, sequence: session.allocation?.sequence, area_order: session.order, exam_order: session.examOrder,
    status: session.status, started_at_ms: session.createdAt, allocation_at_ms: session.allocation?.assignedAt,
    stopped_at_ms: session.stoppedAt, withdrawn_at_ms: session.withdrawnAt, last_server_update: session.serverUpdatedAt,
    step: activeItem(session), responses: Object.keys(r).length,
    consent: r.consent?.consent === "on" ? 1 : 0, eligible: eligible ? 1 : 0, prior_exposure: knownExposure,
    practice_status: practice ? practice.reason === "skipped" ? "skipped" : "completed" : null,
    ...columns("p_base", baseline), ...columns("a_base", baseActual),
    a_base_total: total(baseActual, 3), e_base: absMean(subtractAreas(baseline, baseActual)),
    ...columns("p1", pre), ...columns("a", actual), ...columns("p2", post), a_total: aTotal, p1_total: p1Total, p2_total: p2Total,
    e_pre: ePre, e_post: ePost, d_pre: difference(p1Total, aTotal), d_post: difference(p2Total, aTotal), g: difference(ePre, ePost),
    review_area: choice, review_need: r.reviewChoice?.need, lowest_areas: lows, all_areas_tied: lows.length === 3 ? 1 : lows.length ? 0 : null,
    review_match: choice && lows.length > 0 && lows.length < 3 ? Number(lows.includes(choice)) : null,
    ...scaleColumns("efficacy_pre", efficacyPre), ...scaleColumns("efficacy_post", efficacyPost), ...scaleColumns("usefulness", usefulness),
    efficacy_pre_mean: average(efficacyPre, 3), efficacy_post_mean: average(efficacyPost, 3), usefulness_mean: average(usefulness, 6),
    external_tool_report: r.usefulness?.external, comment: r.usefulness?.comment, exclusion_reason: exclusion,
    primary_ready: primaryReady ? 1 : 0, data_flags: [...new Set(remarks)].join("|"),
  };
}

export function makeTables(sessions, grades = {}, exclusions = new Map(), missing = new Map()) {
  const participants = [], blind = [], items = [], learning = [], events = [];
  for (const session of sessions) {
    const id = session.id;
    if (isWithdrawn(session, exclusions)) {
      participants.push({
        session_id: id, participant_code: session.allocation?.participantCode, cohort: session.mode, status: "withdrawn",
        withdrawn_at_ms: session.withdrawnAt, last_server_update: session.serverUpdatedAt, primary_ready: 0, data_flags: "withdrawn",
      });
      continue;
    }
    const scored = [];
    for (const item of [...BASELINE, ...examItems(session.examVersion)]) {
      const result = scoredResponse(session, item, grades, missing);
      const row = {
        session_id: id, response_id: result.id, item_id: item.id, area: item.area,
        source: item.id.startsWith("B") ? "baseline" : "exam", answer: result.response?.answer, explanation: result.response?.explanation,
        result: result.response ? result.response.reason ?? "submitted" : "missing",
        missing_reason: result.missingReason,
        started_at_ms: result.response?.startedAt, submitted_at_ms: result.response?.at ?? result.response?.submittedAt,
        elapsed_ms: result.response?.elapsedMs, rater_1: result.first, rater_2: result.second, consensus: result.consensus, final_score: result.score,
      };
      items.push(row);
      scored.push(row);
      if (result.response && !result.empty && !result.missingReason) blind.push({
        response_id: result.id, item_id: item.id, question: item.prompt, unit: item.unit,
        answer: row.answer, explanation: row.explanation, correct_answer: item.answer, expected_work: item.solution, rubric,
      });
    }
    for (const item of learningItems(session.examVersion)) {
      const done = session.responses[item.id];
      const active = activeItem(session) === item.id ? session.active : null;
      const seen = done ?? active;
      if (!seen) continue;
      const attempts = seen.attempts ?? [], hints = seen.hintExposures ?? [];
      learning.push({
        session_id: id, item_id: item.id, area: item.area, started_at_ms: seen.startedAt, deadline_ms: seen.deadline,
        ended_at_ms: done?.endedAt ?? active?.locked?.at, elapsed_ms: done?.elapsedMs, result: done?.reason ?? active?.locked?.reason ?? "incomplete",
        attempts: attempts.length, hints_shown: hints.length, first_answer: attempts[0]?.answer, first_correct: attempts[0]?.correct,
        last_answer: attempts.at(-1)?.answer, last_correct: attempts.at(-1)?.correct,
      });
      attempts.forEach((attempt, index) => events.push({
        session_id: id, item_id: item.id, event: "attempt", sequence: index + 1, at_ms: attempt.at, answer: attempt.answer, correct: attempt.correct,
      }));
      hints.forEach(hint => events.push({
        session_id: id, item_id: item.id, event: "hint_exposed", sequence: hint.stage, at_ms: hint.at,
      }));
    }
    participants.push(participantRow(session, scored, exclusions.get(id)));
  }
  blind.sort((a, b) => a.response_id.localeCompare(b.response_id));
  events.sort((a, b) => a.at_ms - b.at_ms);
  return { participants, items, blind, learning, events };
}

export function summarizePilot({ participants, items, learning }) {
  const included = participants.filter(row => row.cohort === "pilot" && row.eligible === 1 &&
    row.prior_exposure !== "yes" && !row.exclusion_reason && row.status !== "withdrawn");
  const ids = new Set(included.map(row => row.session_id));
  const exams = items.filter(row => ids.has(row.session_id) && row.source === "exam" &&
    row.result !== "missing" && !row.missing_reason);
  const byParticipant = new Map();
  for (const row of learning) {
    if (!ids.has(row.session_id)) continue;
    const timeouts = byParticipant.get(row.session_id) ?? 0;
    byParticipant.set(row.session_id, timeouts + Number(row.result === "timeout"));
  }
  return {
    exam: { received: exams.length, timedOut: exams.filter(row => row.result === "timeout").length },
    domains: areas.map(area => {
      const scores = included.map(row => row[`a_${area}`]).filter(Number.isFinite);
      const floor = scores.filter(score => score === 0).length;
      const ceiling = scores.filter(score => score === 6).length;
      return { area, graded: scores.length, floor, ceiling,
        review: scores.length > 0 && Math.max(floor, ceiling) / scores.length >= 0.75 };
    }),
    conditions: ["solution", "hint"].map(condition => {
      const learners = included.filter(row => row.condition === condition && byParticipant.has(row.session_id));
      const repeatedTimeouts = learners.filter(row => byParticipant.get(row.session_id) >= 2).length;
      return { condition, started: learners.length, repeatedTimeouts, review: repeatedTimeouts >= 2 };
    }),
  };
}
