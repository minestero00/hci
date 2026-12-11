import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { assertFails, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import * as sdk from "firebase/firestore";
import { allocate, listBatches, listRecords, publishBatch, readBatch, readRecord, saveRecord, setBatchOpen } from "../web/pilot/cloud.mjs";
import { CURRENT_EXAM_VERSION } from "../web/pilot/content.mjs";
import { makeTables, replaceGradeFile } from "../web/pilot/research-data.mjs";
import { loadReview, updateReview } from "../web/pilot/review-store.mjs";
import { baselineFixture, finishFixture, startFixture } from "./hint-fixtures.mjs";

test("HCI hints rules gate assignments, isolate records and recover the final dataset", { timeout: 90_000 }, async () => {
  const env = await initializeTestEnvironment({
    projectId: "demo-hci-hints",
    firestore: { rules: await readFile(new URL("../firestore.rules", import.meta.url), "utf8") },
  });
  try {
    const managerUser = { uid: "hint-manager", email: "superriaco@gmail.com", emailVerified: true };
    const manager = { sdk, auth: { currentUser: managerUser }, db: env.authenticatedContext(managerUser.uid, { email: managerUser.email, email_verified: true }).firestore() };
    const policy = { contact: "internal contact", retention: "test only", withdrawal: "test only" };
    const count = 6;
    const batch = await publishBatch(manager, { title: "Synthetic", mode: "technical", count, policy });
    const visitor = env.unauthenticatedContext().firestore();
    const notice = await readBatch({ sdk, db: visitor }, batch);
    assert.deepEqual(notice.policy, policy);
    assert.equal(notice.examVersion, CURRENT_EXAM_VERSION);
    await assertFails(sdk.getDocsFromServer(sdk.collection(visitor, "hintBatches")));
    const clients = Array.from({ length: count + 1 }, (_, i) => {
      const uid = "hint-client-" + i;
      return { sdk, db: env.authenticatedContext(uid).firestore(), auth: { currentUser: { uid } } };
    });
    const sessions = clients.map(() => startFixture(batch));
    await Promise.all(clients.map((client, i) => saveRecord(client, batch, sessions[i])));
    await assertFails(sdk.getDocFromServer(sdk.doc(clients[0].db, "hintBatches", batch, "slots", "1")));
    await assertFails(sdk.setDoc(sdk.doc(clients[0].db, "hintBatches", batch, "claims", clients[0].auth.currentUser.uid), { sequence: 1 }));
    await assertFails(sdk.getDocFromServer(sdk.doc(clients[0].db, "hintBatches", batch, "records", clients[1].auth.currentUser.uid)));
    await assertFails(sdk.getDocsFromServer(sdk.collection(clients[0].db, "hintBatches", batch, "records")));
    await Promise.all(clients.map((client, i) => saveRecord(client, batch, baselineFixture(sessions[i]))));
    const assigned = await Promise.all(clients.slice(0, count).map(client => allocate(client, batch)));
    const inSequence = [...assigned].sort((a, b) => a.sequence - b.sequence);
    assert.deepEqual(inSequence.map(a => a.sequence), Array.from({ length: count }, (_, i) => i + 1));
    const rotations = ["relations,rates,costs", "rates,costs,relations", "costs,relations,rates"];
    assert.deepEqual(inSequence.map(a => `${a.condition}:${a.order.join()}`).sort(),
      ["hint", "solution"].flatMap(condition => rotations.map(order => `${condition}:${order}`)).sort());
    await assert.rejects(allocate(clients[count], batch), /모두 사용/);
    await setBatchOpen(manager, batch, false);
    assert.equal((await listBatches(manager)).find(item => item.id === batch).open, false);
    assert.deepEqual(await allocate(clients[0], batch), assigned[0]);
    await assertFails(sdk.getDocFromServer(sdk.doc(clients[0].db, "hintBatches", batch, "slots", String(assigned[1].sequence))));
    const stale = structuredClone(sessions[0]);
    for (const condition of ["hint", "solution"]) {
      const index = assigned.findIndex(item => item.condition === condition);
      const completed = finishFixture(sessions[index], assigned[index]);
      await saveRecord(clients[index], batch, completed, true);
      assert.deepEqual(await readRecord(clients[index], batch), completed);
    }
    await assert.rejects(saveRecord(clients[0], batch, { ...stale, id: "different" }), /더 최근/);
    const results = await listRecords(manager, batch);
    assert.equal(results.sessions.length, count + 1);
    assert.equal(results.errors.length, 0);
    const completed = results.sessions.filter(s => s.status === "completed");
    const data = makeTables(completed);
    assert.equal(data.blind.length, 24);
    assert.equal(data.learning.length, 12);
    assert.equal(data.events.filter(r => r.event === "attempt").length, 18);
    assert.equal(data.items.filter(r => r.source === "exam" && r.result === "submitted" && r.elapsed_ms === 100).length, 18);
    assert.equal(data.participants[0].e_pre, null);

    const stopped = { ...sessions[count], status: "stopped", revision: sessions[count].revision + 1, stoppedAt: 4000 };
    await saveRecord(clients[count], batch, stopped, true);
    assert.equal((await readRecord(clients[count], batch)).status, "stopped");
    await assert.rejects(saveRecord(clients[count], batch, { ...stopped, status: "running", revision: stopped.revision + 1 }),
      error => error.code === "permission-denied");
    const withdrawn = { ...stopped, status: "withdrawn", revision: stopped.revision + 1, withdrawnAt: 4500 };
    await saveRecord(clients[count], batch, withdrawn, true);
    assert.equal((await readRecord(clients[count], batch)).withdrawnAt, 4500);

    const reviewPath = db => sdk.doc(db, "hintBatches", batch, "reviews", "current");
    const id = data.blind.find(row => row.item_id === "B1").response_id;
    const missingId = data.items.find(row => row.source === "exam").response_id;
    await Promise.all([
      updateReview(manager, batch, state => ({ ...state, grades: replaceGradeFile(state.grades, "first", new Map([[id, 2]])) })),
      updateReview(manager, batch, state => ({ ...state, grades: replaceGradeFile(state.grades, "second", new Map([[id, 0]])) })),
    ]);
    await updateReview(manager, batch, state => ({
      ...state,
      grades: replaceGradeFile(state.grades, "consensus", new Map([[id, 1]])),
      missing: new Map([[missingId, "technical_error"]]),
    }));
    const review = await loadReview(manager, batch);
    assert.deepEqual([...review.grades.first], [[id, 2]]);
    assert.deepEqual([...review.grades.second], [[id, 0]]);
    assert.deepEqual([...review.grades.consensus], [[id, 1]]);
    assert.deepEqual([...review.missing], [[missingId, "technical_error"]]);
    await assertFails(sdk.getDocFromServer(reviewPath(clients[0].db)));
    await assertFails(sdk.getDocFromServer(reviewPath(visitor)));
    await assertFails(sdk.setDoc(reviewPath(clients[0].db), { payload: "{}", updatedAt: sdk.serverTimestamp() }));
  } finally {
    await env.cleanup();
  }
});
