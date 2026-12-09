import { collectionName, isResearcher } from "./cloud.mjs";

export const emptyReview = () => ({ grades: {}, exclusions: new Map(), missing: new Map() });
const roles = ["first", "second", "consensus"];

export function reviewPayload(review) {
  return {
    grades: Object.fromEntries(roles.filter(role => review.grades[role]).map(role => [role, Object.fromEntries(review.grades[role])])),
    exclusions: Object.fromEntries(review.exclusions),
    missing: Object.fromEntries(review.missing),
  };
}

function read(data) {
  if (!data) return emptyReview();
  const decoded = JSON.parse(data.payload);
  const grades = {};
  for (const role of roles) {
    if (decoded.grades[role]) grades[role] = new Map(Object.entries(decoded.grades[role]));
  }
  return { grades, exclusions: new Map(Object.entries(decoded.exclusions)), missing: new Map(Object.entries(decoded.missing)) };
}

function reviewRef(conn, batchId) {
  if (!isResearcher(conn.auth.currentUser)) throw Error("연구자 계정으로 로그인하세요.");
  return conn.sdk.doc(conn.db, collectionName, batchId, "reviews", "current");
}

export async function loadReview(conn, batchId) {
  const record = await conn.sdk.getDocFromServer(reviewRef(conn, batchId));
  return read(record.data());
}

export async function updateReview(conn, batchId, change) {
  const ref = reviewRef(conn, batchId);
  return conn.sdk.runTransaction(conn.db, async tx => {
    const state = (await tx.get(ref)).data();
    const next = change(read(state));
    const payload = JSON.stringify(reviewPayload(next));
    if (state?.payload !== payload) tx.set(ref, { payload, updatedAt: conn.sdk.serverTimestamp() });
    return next;
  });
}
