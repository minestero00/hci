import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { assertFails, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDocFromServer, setDoc } from "firebase/firestore";

test("retired study data is readable only by researchers and closed to client writes", { timeout: 90_000 }, async () => {
  const env = await initializeTestEnvironment({
    projectId: "demo-hci-hints",
    firestore: { rules: await readFile(new URL("../firestore.rules", import.meta.url), "utf8") },
  });
  try {
    const previous = [
      ["runs", "archived-run"],
      ["runs", "archived-run", "receipts", "final"],
      ["crtBatches", "archived-batch"],
      ["crtBatches", "archived-batch", "slots", "1"],
    ];
    const write = { ownerUid: "archive-user", payload: "old record", updatedAt: "old timestamp" };
    await env.withSecurityRulesDisabled(async context => {
      await Promise.all(previous.map(path => setDoc(doc(context.firestore(), ...path), write)));
    });
    const participant = env.authenticatedContext("archive-user").firestore();
    const researcher = env.authenticatedContext("archive-reader", { email: "superriaco@gmail.com", email_verified: true }).firestore();
    for (const path of previous) {
      assert.deepEqual((await getDocFromServer(doc(researcher, ...path))).data(), write);
      await assertFails(getDocFromServer(doc(participant, ...path)));
      await assertFails(setDoc(doc(researcher, ...path), { ...write, payload: "should not overwrite" }));
    }
    await assertFails(setDoc(doc(participant, "runs", "new-run"), write));
    await assertFails(setDoc(doc(researcher, "crtBatches", "new-batch"), { open: true }));
  } finally {
    await env.cleanup();
  }
});
