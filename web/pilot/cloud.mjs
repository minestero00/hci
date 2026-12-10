import { firebaseConfig } from "../cloud-config.mjs";
import { CURRENT_EXAM_VERSION, VERSION, examItems } from "./content.mjs";
import { assignmentSlots, validAssignment } from "./session.mjs";

export const RESEARCH_EMAILS = [
  "superriaco@gmail.com",
  "tigers0214@gmail.com",
  "slightsmille@gmail.com",
];
export const isResearcher = (user) =>
  Boolean(
    user?.emailVerified && RESEARCH_EMAILS.includes(user.email?.toLowerCase()),
  );
export const collectionName = "hintBatches";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const validBatchId = id => typeof id === "string" && uuid.test(id);

export async function connect(role) {
  const sdk = await import("../firebase-sdk.mjs");
  const app = sdk.initializeApp(firebaseConfig, `hci-hints-${role}`);
  const auth = sdk.getAuth(app);
  await auth.authStateReady();
  if (role === "participant" && !auth.currentUser) await sdk.signInAnonymously(auth);
  return { sdk, auth, db: sdk.getFirestore(app) };
}

const refs = (conn, batchId) => {
  const { sdk, db, auth } = conn;
  const batch = sdk.doc(db, collectionName, batchId);
  return {
    batch,
    claim: () => sdk.doc(db, collectionName, batchId, "claims", auth.currentUser.uid),
    counter: () => sdk.doc(db, collectionName, batchId, "state", "counter"),
    slot: sequence => sdk.doc(db, collectionName, batchId, "slots", String(sequence)),
    record: () => sdk.doc(db, collectionName, batchId, "records", auth.currentUser.uid),
    records: () => sdk.collection(db, collectionName, batchId, "records"),
  };
};

export function validatePolicy(policy) {
  if (!policy || typeof policy !== "object") throw Error("참여 안내를 입력하세요.");
  const limits = { contact: 180, retention: 280, withdrawal: 280 };
  return Object.fromEntries(Object.entries(limits).map(([key, limit]) => {
    const value = policy[key]?.trim();
    if (!value || value.length > limit) throw Error("연구 문의처, 보관 기간, 철회 방법을 확인하세요.");
    return [key, value];
  }));
}

export async function publishBatch(conn, { count, mode, policy, title }) {
  const { sdk, auth, db } = conn;
  if (!isResearcher(auth.currentUser)) throw Error("허용된 연구자 계정으로 로그인하세요.");
  if (!["technical", "pilot", "study"].includes(mode) || typeof title !== "string" || !title.trim() || title.length > 70) {
    throw Error("배정표 이름과 수집 종류를 확인하세요.");
  }
  const slots = assignmentSlots(count);
  const batchId = globalThis.crypto.randomUUID();
  const path = refs(conn, batchId);
  const batch = sdk.writeBatch(db);
  batch.set(path.batch, { version: VERSION, examVersion: CURRENT_EXAM_VERSION, title: title.trim(), mode, count, policy: validatePolicy(policy), open: true, createdAt: new Date().toISOString() });
  batch.set(path.counter(), { next: 1 });
  slots.forEach((slot, index) => {
    const sequence = index + 1;
    batch.set(path.slot(sequence), { ...slot, sequence, participantCode: `HCI-${batchId.slice(0, 8)}-${String(sequence).padStart(2, "0")}` });
  });
  await batch.commit();
  return batchId;
}

export async function publicBatch(batchId) {
  if (!validBatchId(batchId)) throw Error("참여 링크를 확인해 주세요.");
  return readBatch(await connect("notice"), batchId);
}

export async function readBatch(conn, batchId) {
  const snapshot = await conn.sdk.getDocFromServer(refs(conn, batchId).batch);
  const config = snapshot.data();
  if (config?.version !== VERSION || !["technical", "pilot", "study"].includes(config.mode)) {
    throw Error("종료됐거나 유효하지 않은 참여 링크입니다. 연구팀에 새 링크를 요청해 주세요.");
  }
  const examVersion = config.examVersion ?? 1;
  examItems(examVersion);
  return { ...config, examVersion, policy: validatePolicy(config.policy) };
}

export async function allocate(conn, batchId) {
  const { sdk, db } = conn;
  const path = refs(conn, batchId);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const sequence = await sdk.runTransaction(db, async tx => {
        const [batch, claim] = await Promise.all([tx.get(path.batch), tx.get(path.claim())]);
        if (claim.exists()) return claim.data().sequence;
        const config = batch.data();
        if (config?.version !== VERSION || !config.open) throw Error("현재 새 배정을 받을 수 없습니다.");
        const n = (await tx.get(path.counter())).data()?.next;
        if (!Number.isInteger(n) || n > config.count) throw Error("준비된 참여 순번이 모두 사용되었습니다.");
        tx.set(path.claim(), { sequence: n });
        tx.set(path.counter(), { next: n + 1 });
        return n;
      });
      const assignment = (await sdk.getDocFromServer(path.slot(sequence))).data();
      if (!validAssignment(assignment) || assignment.sequence !== sequence) throw Error("배정을 확인하지 못했습니다.");
      return assignment;
    } catch (error) {
      if (attempt === 5 || !["permission-denied", "aborted"].includes(error.code)) throw error;
      await new Promise(resolve => setTimeout(resolve, 50 * (attempt + 1) + Math.random() * 80));
    }
  }
}

export async function readRecord(conn, batchId) {
  const data = (await conn.sdk.getDocFromServer(refs(conn, batchId).record())).data();
  return data ? decodeRecord(data, batchId) : null;
}

export function decodeRecord(data, batchId) {
  const session = JSON.parse(data.payload);
  if (session.version !== VERSION || session.batchId !== batchId || session.revision !== data.revision ||
      session.status !== data.status || !Number.isInteger(session.index) || !session.id || !session.responses) {
    throw Error("서버 응답의 버전 또는 제출 상태가 일치하지 않습니다.");
  }
  return session;
}

export async function saveRecord(conn, batchId, session, confirm = false) {
  const { sdk, db } = conn;
  const record = refs(conn, batchId).record();
  const payload = JSON.stringify(session);
  // No queued client write can overwrite a later, acknowledged revision.
  await sdk.runTransaction(db, async tx => {
    const existing = (await tx.get(record)).data();
    if (existing?.revision === session.revision && existing.payload === payload) return;
    if (existing && existing.revision >= session.revision) throw Error("서버에 더 최근 응답이 있습니다. 이 탭을 새로고침해 주세요.");
    tx.set(record, {
      payload, revision: session.revision, status: session.status,
      baselineReady: Boolean(session.responses.B3),
      updatedAt: sdk.serverTimestamp(),
    });
  });
  if (confirm && (await sdk.getDocFromServer(record)).data()?.payload !== payload) {
    throw Error("서버에서 최종 응답을 확인하지 못했습니다.");
  }
}

export async function listBatches(conn) {
  const { sdk, db, auth } = conn;
  if (!isResearcher(auth.currentUser)) throw Error("자료 조회 권한이 없습니다.");
  return (await sdk.getDocsFromServer(sdk.collection(db, collectionName))).docs
    .map(doc => ({ id: doc.id, ...doc.data() }))
    .filter(batch => batch.version === VERSION)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function setBatchOpen(conn, batchId, open) {
  if (!isResearcher(conn.auth.currentUser)) throw Error("배정표 관리 권한이 없습니다.");
  await conn.sdk.setDoc(refs(conn, batchId).batch, { open }, { merge: true });
}

export async function listRecords(conn, batchId) {
  if (!isResearcher(conn.auth.currentUser)) throw Error("자료 조회 권한이 없습니다.");
  const snapshots = await conn.sdk.getDocsFromServer(refs(conn, batchId).records());
  const sessions = [], errors = [];
  for (const doc of snapshots.docs) {
    try {
      const data = doc.data();
      sessions.push({ ...decodeRecord(data, batchId), serverUpdatedAt: data.updatedAt?.toDate().toISOString() ?? null });
    } catch (error) {
      errors.push(error.message);
    }
  }
  return { sessions, errors };
}
