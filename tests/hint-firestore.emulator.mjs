import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { assertFails, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import * as sdk from "firebase/firestore";
import { allocate, listBatches, listRecords, publishBatch, readBatch, readRecord, saveRecord, setBatchOpen } from "../web/pilot/cloud.mjs";
import { makeTables } from "../web/pilot/research-data.mjs";
import { baselineFixture, finishFixture, startFixture } from "./hint-fixtures.mjs";

test("HCI hints rules gate assignments, isolate records and recover the final dataset", { timeout: 90_000 }, async () => {
  const env = await initializeTestEnvironment({
    projectId: "demo-hci-crt",
    firestore: { rules: await readFile(new URL("../firestore.rules", import.meta.url), "utf8") },
  });
  try {
    const managerUser = { uid: "hint-manager", email: "superriaco@gmail.com", emailVerified: true };
    const manager = { sdk, auth: { currentUser: managerUser }, db: env.authenticatedContext(managerUser.uid, { email: managerUser.email, email_verified: true }).firestore() };
    const policy = { contact: "internal contact", retention: "test only", withdrawal: "test only" };
    const batch = await publishBatch(manager, { title: "Synthetic", mode: "technical", count: 6, policy });
    const visitor = env.unauthenticatedContext().firestore();
    const notice = await readBatch({ sdk, db: visitor }, batch);
    assert.deepEqual(notice.policy, policy);
    assert.equal(notice.examVersion, 2);
    await assertFails(sdk.getDocsFromServer(sdk.collection(visitor, "hintBatches")));
    const clients = Array.from({ length: 7 }, (_, i) => {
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
    const assigned = await Promise.all(clients.slice(0, 6).map(client => allocate(client, batch)));
    assert.deepEqual(assigned.map(a => a.sequence).sort(), [1, 2, 3, 4, 5, 6]);
    assert.equal(new Set(assigned.map(a => [a.condition, ...a.order].join("|"))).size, 6);
    await assert.rejects(allocate(clients[6], batch), /모두 사용/);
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
    assert.equal(results.sessions.length, 7);
    assert.equal(results.errors.length, 0);
    const completed = results.sessions.filter(s => s.status === "completed");
    const data = makeTables(completed);
    assert.equal(data.blind.length, 24);
    assert.equal(data.learning.length, 12);
    assert.equal(data.events.filter(r => r.event === "attempt").length, 18);
    assert.equal(data.items.filter(r => r.result === "timeout").length, 18);
    assert.equal(data.participants[0].e_pre, null);
  } finally {
    await env.cleanup();
  }
});
