import assert from "node:assert/strict";
import test from "node:test";
import { uploader } from "../web/pilot/participant-connection.mjs";

test("the final upload retries readback automatically and only acknowledges the confirmed snapshot", { timeout: 5000 }, async () => {
  let server, writes = 0, reads = 0;
  const conn = { auth: { currentUser: { uid: "participant" } }, sdk: {
    doc: () => ({}),
    serverTimestamp: () => 1,
    runTransaction: (_, perform) => perform({
      get: async () => ({ data: () => server }),
      set: (_, value) => { server = value; writes++; },
    }),
    getDocFromServer: async () => {
      if (++reads === 1) throw Object.assign(new Error("offline"), { code: "unavailable" });
      return { data: () => server };
    },
  } };
  const states = [];
  let finish;
  const confirmed = new Promise(resolve => { finish = resolve; });
  const upload = uploader(conn, "test", 11, state => {
    states.push(state);
    if (state.verified === 12) finish();
  });
  const session = {
    revision: 12, status: "completed", responses: { usefulness: { q1: 4 }, B3: {} },
    active: { draft: { temporary: "local only" } },
  };
  await assert.rejects(upload.send(session), /offline/);
  assert.equal(states[0].verified, 11);
  assert.equal(states[0].retrying, true);
  await confirmed;
  assert.equal(writes, 1);
  assert.equal(reads, 2);
  assert.deepEqual(states[1], { verified: 12, failure: null, retrying: false });
  assert.deepEqual(JSON.parse(server.payload).responses, session.responses);
  assert.deepEqual(JSON.parse(server.payload).active.draft, {});
});
