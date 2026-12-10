import assert from "node:assert/strict";
import test from "node:test";
import { CURRENT_EXAM_VERSION, examItems, learningItems } from "../web/pilot/content.mjs";
import { makeTables, parseExclusionCSV, parseGradeCSV, parseMissingCSV, replaceGradeFile, summarizePilot, toCSV } from "../web/pilot/research-data.mjs";
import { steps } from "../web/pilot/session.mjs";
import { baselineFixture, finishFixture, startFixture } from "./hint-fixtures.mjs";

test("replacing an independent grade releases only the changed response's consensus", () => {
  const first = new Map([["one", 0], ["two", 0], ["agreed", 0]]);
  const second = new Map([["one", 2], ["two", 2], ["agreed", 0]]);
  assert.throws(() => replaceGradeFile({ first }, "consensus", new Map([["one", 1]])), /독립 점수/);
  assert.throws(() => replaceGradeFile({ first, second }, "consensus", new Map([["agreed", 1]])), /독립 점수/);
  const graded = replaceGradeFile({ first, second }, "consensus", new Map([["one", 1], ["two", 1], ["agreed", null]]));
  const revised = replaceGradeFile(graded, "first", new Map([["one", 1], ["two", 0], ["agreed", 0]]));
  assert.deepEqual([...revised.consensus], [["two", 1]]);
  assert.deepEqual([...graded.consensus], [["one", 1], ["two", 1]]);
});

test("research exports derive domain errors after grading, preserve ties, and remove withdrawal content", () => {
  const session = finishFixture(baselineFixture(startFixture(crypto.randomUUID())), {
    condition: "hint", order: ["relations", "rates", "costs"], sequence: 1, participantCode: "test",
  });
  const rows = makeTables([session]);
  const csv = toCSV(rows.blind.map(item => ({ response_id: item.response_id, score: item.item_id.startsWith("T3") ? 1 : 2 })));
  const ids = new Set(rows.blind.map(row => row.response_id));
  const ratings = parseGradeCSV(csv, ids);
  assert.equal(ratings.size, 12);
  assert.throws(() => parseGradeCSV(csv, new Set()), /코드 또는 입력값/);
  assert.equal(rows.blind[0].condition, undefined);
  assert.equal(rows.blind[0].started_at_ms, undefined);
  assert.equal(makeTables([session], { first: ratings }).participants[0].e_pre, null);
  const graded = makeTables([session], { first: ratings, second: ratings }).participants[0];
  assert.equal(graded.a_total, 15);
  assert.equal(graded.e_pre, 1);
  assert.equal(graded.d_pre, -3);
  assert.equal(graded.review_match, 1);
  assert.equal(graded.usefulness_mean, 3.5);
  assert.equal(graded.primary_ready, 1);
  const exclusions = parseExclusionCSV(toCSV([{ session_id: session.id, exclusion_reason: "technical_error" }]), new Set([session.id]));
  const excluded = makeTables([session], { first: ratings, second: ratings }, exclusions).participants[0];
  assert.equal(excluded.primary_ready, 0);
  assert.equal(excluded.exclusion_reason, "technical_error");
  const tied = new Map([...ratings].map(([key]) => [key, 2]));
  const unresolved = makeTables([session], { first: tied, second: ratings }).participants[0];
  assert.equal(unresolved.a_total, null);
  const consensus = makeTables([session], { first: tied, second: ratings, consensus: tied }).participants[0];
  assert.equal(consensus.all_areas_tied, 1);
  assert.equal(consensus.review_match, null);
  const withdrawn = makeTables([{ ...session, status: "withdrawn" }]);
  assert.equal(withdrawn.items.length, 0);
  assert.equal(withdrawn.participants[0].p1_total, undefined);
});

test("participant prompts and blind keys use the saved version including legacy batches", () => {
  const original = examItems(1);
  const revised = examItems(2);
  assert.deepEqual(revised.filter((item, i) => item.prompt !== original[i].prompt).map(item => item.id), ["T1-c", "T2-c", "T3-c"]);
  assert.deepEqual(revised.filter((item, i) => item.prompt !== original[i].prompt).map(item => item.answer), [
    `${2 * ((74 - 8 - 6) / 4) + 6}명`,
    `${3 + 4 + (40 - 3 * 2 - 4 * (2 + 3)) / 2}분`,
    `${((8 * 7 + 2 * 5 + 2 * 3 - 12 * 4 - 7) * 1000).toLocaleString("en-US")}원`,
  ]);
  const run = finishFixture(baselineFixture(startFixture(crypto.randomUUID())), {
    condition: "hint", order: ["relations", "rates", "costs"], sequence: 1, participantCode: "test",
  });
  const { examVersion, ...legacyRun } = run;
  for (const [session, version] of [[legacyRun, 1], [{ ...run, examVersion: 2 }, 2], [{ ...run, examVersion: 3 }, 3], [run, examVersion]]) {
    const displayed = steps(session).find(step => step.id === "T3-c").item;
    const learning = steps(session).find(step => step.id === "S3-2").item;
    const tables = makeTables([session]);
    const blind = tables.blind.find(row => row.item_id === "T3-c");
    assert.equal(displayed.answer, examItems(version).find(item => item.id === "T3-c").answer);
    assert.equal(blind.question, displayed.prompt);
    assert.equal(blind.correct_answer, displayed.answer);
    assert.equal(tables.participants[0].exam_version, version);
    assert.equal(learning.prompt, learningItems(version).find(item => item.id === "S3-2").prompt);
  }
});

test("item bank 3 keeps its historical item IDs and answers", () => {
  const learning = learningItems(3);
  const exam = examItems(3);
  assert.deepEqual(learning.map(item => item.id), learningItems(2).map(item => item.id));
  assert.deepEqual(exam.map(item => item.id), examItems(2).map(item => item.id));
  assert.deepEqual(learning.map(item => item.value), [
    (66 - 6) / 3 + 6,
    (86 - 6 * 3) / 4,
    3 + 4 + (38 - 3 * 2 - 4 * 5) / 3,
    (36 - 12) / 4 - 12 / 3,
    9 * 8 + 3 * 6 + 2 * 2 - 14 * 4 - 12 - 5,
    110 - 45 - (25 - 17) - 11 - 18 / 2,
  ]);
  assert.deepEqual(exam.map(item => Number.parseInt(item.answer)), [
    2 * ((92 - 12) / 4 + 5) - 3,
    89 - (89 + 4) / 3 - 7,
    2 * (68 / 4 - 4) + 3 - 4,
    2 + 3 + (35 - 2 * 3 - 3 * 5) / 2,
    3 + 24 / 6 + (52 - 24) / 4,
    11 - (57 - 11 * 3) / 4,
    84 - 58 - 7 + 90 - 76 - 90 / 10 - 8,
    (20 + 37 + 15 + 28 - 19) / 0.9,
    9 * 9 + 4 * 7 + (16 - 9 - 4) * 2 - 16 * 5 - 13 - 8,
  ]);
  assert.ok(learning.every(item => item.hints.length === 3));
  assert.ok(learning.every((item, i) => item.prompt !== learningItems(2)[i].prompt));
  assert.ok(exam.every((item, i) => item.prompt !== examItems(2)[i].prompt));
});

test("the latest bank strengthens two exam items per area and fixes all six support progressions", () => {
  const learning = learningItems(CURRENT_EXAM_VERSION);
  const exam = examItems(CURRENT_EXAM_VERSION);
  assert.deepEqual(learning.map(item => item.id), learningItems(3).map(item => item.id));
  assert.deepEqual(exam.map(item => item.id), examItems(3).map(item => item.id));
  assert.deepEqual(exam.filter((item, i) => item.prompt === examItems(3)[i].prompt).map(item => item.id),
    ["T1-b", "T2-b", "T3-b"]);
  assert.deepEqual(learning.map(item => item.value), [
    2 * ((121 + 7) / 4 - 7) + 4 - 5,
    0.9 * ((140 - 23) / 3.9 + 10),
    3 + (36 - 3 * 2) / 6 + 3 + (66 - 36 - 3 * 4) / 6,
    (48 - (12 / 4) * (10 - 2)) / (10 - 4),
    (12 * 10 + 5 * 6) * 0.9 + (20 - 12 - 5) * 3 - 20 * 5 - 11,
    (23 + 48 + 20 - 15 + 24 / 2) / 0.8,
  ]);
  assert.deepEqual(exam.map(item => Number.parseInt(item.answer)), [
    5 * (134 - 4) / 13, 51, (116 - 6) / 10 + 6,
    12 / 4 + 18 / 6 + 2 + (64 - 12 - 18 - 2 * 2) / 6, 14,
    4 + (56 - 4 * 4 - 2 * 2) / 4 + 2,
    150 + 6 * 2 - 24 * 4 - (150 - 100) / 5 - 9, 90,
    (55 - (20 * 4 - 8 - 45 - 10 - 30 + 20)) / (5 * 0.8),
  ]);
  assert.ok(learning.every((item, i) => item.hints.length === 3 && item.prompt !== learningItems(3)[i].prompt));
  assert.ok(learning.every(item => item.hints.every(hint => !hint.includes(item.answer))));
});

test("practice skip remains distinct from normal completion and a missing response in exports", () => {
  const newRun = () => startFixture(crypto.randomUUID());
  const missing = newRun();
  const completed = baselineFixture(newRun());
  const skipped = baselineFixture(newRun());
  skipped.responses.practice = { reason: "skipped", startedAt: 10, submittedAt: 11 };
  assert.deepEqual(makeTables([missing, completed, skipped]).participants.map(row => row.practice_status),
    [null, "completed", "skipped"]);
});

test("unconfirmed reports and stopping preserve usable scores, while confirmed exclusions and missing items remove eligibility", () => {
  const session = finishFixture(baselineFixture(startFixture(crypto.randomUUID())), {
    condition: "hint", order: ["relations", "rates", "costs"], sequence: 1, participantCode: "test",
  });
  session.status = "stopped";
  session.stoppedAt = 4000;
  session.responses.background.priorExposure = "unsure";
  session.responses.usefulness.external = "yes";
  const rows = makeTables([session]);
  const scores = new Map(rows.blind.map(row => [row.response_id, 2]));
  const grades = { first: scores, second: scores };
  const participant = makeTables([session], grades).participants[0];
  assert.equal(participant.primary_ready, 1);
  assert.equal(participant.stopped_at_ms, 4000);
  assert.match(participant.data_flags, /prior_exposure_unconfirmed.*reported_external_tool/);

  const confirmed = new Map([[session.id, "confirmed_external_tool"]]);
  assert.equal(makeTables([session], grades, confirmed).participants[0].primary_ready, 0);
  const item = rows.items.find(row => row.source === "exam");
  const missing = parseMissingCSV(toCSV([{ response_id: item.response_id, missing_reason: "technical_error" }]), new Set([item.response_id]));
  const incomplete = makeTables([session], grades, new Map(), missing);
  const marked = incomplete.items.find(row => row.response_id === item.response_id);
  assert.equal(marked.final_score, null);
  assert.equal(marked.missing_reason, "technical_error");
  assert.equal(marked.answer, item.answer);
  assert.equal(marked.explanation, item.explanation);
  assert.equal(marked.elapsed_ms, item.elapsed_ms);
  assert.equal(marked.result, "timeout");
  assert.equal(incomplete.participants[0].primary_ready, 0);
  assert.equal(incomplete.blind.some(row => row.response_id === item.response_id), false);
  const withdrawn = makeTables([session], grades, new Map([[session.id, "withdrawal_requested"]]));
  assert.equal(withdrawn.participants[0].status, "withdrawn");
  assert.equal(withdrawn.items.length, 0);
});

test("pilot diagnostics use graded denominators, count repeated timeouts and exclude flagged records", () => {
  const runs = Array.from({ length: 7 }, (_, i) => {
    const run = finishFixture(baselineFixture(startFixture(crypto.randomUUID())), {
      condition: i < 2 ? "hint" : "solution", order: ["relations", "rates", "costs"], sequence: i + 1, participantCode: "test",
    });
    run.mode = i === 6 ? "technical" : "pilot";
    if (i < 2) {
      run.responses["S1-1"].reason = "timeout";
      run.responses["S1-2"].reason = "timeout";
    }
    return run;
  });
  runs[4].responses.background.priorExposure = "yes";
  const exclusions = new Map([[runs[5].id, "withdrawal_requested"]]);
  const { items } = makeTables(runs, {}, exclusions);
  const scores = new Map(items.map(row => [row.response_id,
    row.area === "relations" ? Number(row.session_id === runs[3].id) : 2,
  ]));
  const missing = new Map([[runs[3].id + "-T3-a", "technical_error"]]);
  const result = summarizePilot(makeTables(runs, { first: scores, second: scores }, exclusions, missing));
  assert.deepEqual(result.exam, { received: 35, timedOut: 35 });
  assert.deepEqual(result.domains, [
    { area: "relations", graded: 4, floor: 3, ceiling: 0, review: true },
    { area: "rates", graded: 4, floor: 0, ceiling: 4, review: true },
    { area: "costs", graded: 3, floor: 0, ceiling: 3, review: true },
  ]);
  assert.deepEqual(result.conditions, [
    { condition: "solution", started: 2, repeatedTimeouts: 0, review: false },
    { condition: "hint", started: 2, repeatedTimeouts: 2, review: true },
  ]);
  assert.ok(summarizePilot(makeTables(runs)).domains.every(row => row.graded === 0 && !row.review));
});
