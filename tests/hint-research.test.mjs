import assert from "node:assert/strict";
import test from "node:test";
import { toCSV } from "../web/core.mjs";
import { makeTables, parseExclusionCSV, parseGradeCSV } from "../web/pilot/research-data.mjs";
import { baselineFixture, finishFixture, startFixture } from "./hint-fixtures.mjs";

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
