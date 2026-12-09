import { allocate, connect, readBatch, readRecord, saveRecord } from "./cloud.mjs";

const transientErrors = new Set(["aborted", "cancelled", "deadline-exceeded", "internal", "resource-exhausted", "unavailable", "unknown"]);

export async function claimTab(batchId) {
  if (!navigator.locks) throw Error("최신 Chrome 또는 Edge에서 참여 링크를 열어 주세요.");
  return new Promise((resolve, reject) => {
    navigator.locks.request(`hci-hints:${batchId}`, { ifAvailable: true }, lock => {
      resolve(lock ? lock.name : null);
      if (lock) return new Promise(() => {});
    }).catch(reject);
  });
}

export async function openConnection(batchId) {
  const conn = await connect("participant");
  const [config, remote] = await Promise.all([readBatch(conn, batchId), readRecord(conn, batchId)]);
  return { conn, config, remote, uid: conn.auth.currentUser.uid };
}

export function uploader(conn, batchId, confirmedRevision, onUpdate) {
  let running = null;
  let latest = null;
  let failure = null;
  let verified = confirmedRevision;
  let retryTimer = null;
  let retryDelay = 1000;

  function pump() {
    if (running) return running;
    clearTimeout(retryTimer);
    retryTimer = null;
    running = Promise.resolve().then(async () => {
      while (latest && latest.revision > verified) {
        const target = latest;
        try {
          await saveRecord(conn, batchId, target, target.status !== "running");
          verified = target.revision;
          failure = null;
          retryDelay = 1000;
        } catch (error) {
          failure = error;
          if (transientErrors.has(error.code)) {
            retryTimer = setTimeout(() => pump().catch(() => {}), retryDelay);
            retryDelay = Math.min(retryDelay * 2, 30_000);
          }
          throw error;
        }
      }
    }).finally(() => {
      running = null;
      onUpdate({ verified, failure, retrying: retryTimer !== null });
    });
    return running;
  }

  return {
    send(session) {
      if (!latest || session.revision > latest.revision) {
        latest = structuredClone(session);
        latest.active.draft = {};
      }
      return pump();
    },
    async assignment(session) {
      await this.send(session);
      return allocate(conn, batchId);
    },
  };
}
