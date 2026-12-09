import { toCSV } from "../core.mjs";
import { agreement } from "../crt/research-tools.mjs";
import { connect, isResearcher, listBatches, listRecords, publishBatch, setBatchOpen } from "./cloud.mjs";
import { CURRENT_EXAM_VERSION } from "./content.mjs";
import { makeTables, parseExclusionCSV, parseGradeCSV, replaceGradeFile } from "./research-data.mjs";

const labels = { technical: "기술 검증", pilot: "사람 파일럿", study: "본 실험" };
const main = document.querySelector("#main");
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
let conn, batches = [], selected = null, sessions = [], grades = {}, issues = [];
let exclusions = new Map();
let message = "", busy = false;

const button = (id, label, options = "") => `<button class="secondary" type="button" id="${id}" ${options}>${label}</button>`;
const selectedBatch = () => batches.find(batch => batch.id === selected);
const data = () => makeTables(sessions, grades, exclusions);
const count = status => sessions.filter(session => session.status === status).length;

function dashboard() {
  const batch = selectedBatch();
  const link = batch && new URL(`./pilot.html?batch=${batch.id}`, location.href).href;
  const tables = data();
  const pairs = agreement(Object.fromEntries(tables.items.filter(row => row.rater_1 !== null && row.rater_2 !== null).map(row => [
    row.response_id, { rater1: { score: row.rater_1 }, rater2: { score: row.rater_2 } },
  ])));
  return `<section class="panel"><h2>참여 링크</h2>
    <div class="research-actions"><label class="field" for="batch-select">배정표</label>
      <select id="batch-select"><option value="">선택</option>${batches.map(item => `<option value="${item.id}" ${selected === item.id ? "selected" : ""}>${escape(item.title)} · ${labels[item.mode]}</option>`).join("")}</select>
      ${button("refresh", "새로고침")}</div>
    ${batch ? `<p class="lead">${escape(batch.title)} · ${labels[batch.mode]} · 시험 문항판 ${batch.examVersion ?? 1} · 최대 ${batch.count}명 · ${batch.open ? "접수 중" : "접수 종료"}</p>
      <div class="research-actions"><input type="text" id="share-url" aria-label="참여 링크" readonly value="${escape(link)}">
        ${button("copy", "링크 복사")}${button("toggle", batch.open ? "접수 닫기" : "접수 열기")}</div>` : ""}
    <details class="batch-form"><summary>새 배정표 만들기</summary>
      <form id="batch-form">
        <div class="research-fields">
          <label class="field" for="batch-title">배정표 이름<input id="batch-title" name="title" type="text" required maxlength="70"></label>
          <label class="field" for="batch-count">준비 인원<input id="batch-count" name="count" type="number" min="6" max="120" step="6" value="6" required></label>
          <label class="field" for="mode">종류<select id="mode" name="mode"><option value="technical">기술 검증</option><option value="pilot">사람 파일럿</option><option value="study">본 실험</option></select></label>
        </div>
        <label class="field" for="contact">참여자 문의처<input id="contact" type="text" name="contact" required maxlength="180"></label>
        <label class="field" for="retention">자료 보관 기간과 처리<textarea id="retention" name="retention" rows="2" required maxlength="280"></textarea></label>
        <label class="field" for="withdrawal">중단 및 자료 철회 방법<textarea id="withdrawal" name="withdrawal" rows="2" required maxlength="280"></textarea></label>
        <button class="primary" type="submit">배정표 열기</button>
      </form>
    </details></section>
    ${batch ? `<section class="panel"><h2>수집 현황</h2>
      <dl class="facts"><div><dt>참여 시작</dt><dd>${sessions.length}</dd></div><div><dt>배정됨</dt><dd>${sessions.filter(s => s.allocation).length}</dd></div>
      <div><dt>진행 중</dt><dd>${count("running")}</dd></div><div><dt>완료</dt><dd>${count("completed")}</dd></div><div><dt>철회</dt><dd>${count("withdrawn")}</dd></div></dl>
      ${issues.length ? `<p class="input-error">불러오지 못한 응답 ${issues.length}건 · ${escape(issues[0])}</p>` : ""}
      <div class="research-actions">${button("raw", "보관 JSON", sessions.length ? "" : "disabled")}
      ${button("participants", "참가자·지표 CSV", sessions.length ? "" : "disabled")}${button("items", "문항·채점 CSV", tables.items.length ? "" : "disabled")}
      ${button("learning", "학습 문항 CSV", tables.learning.length ? "" : "disabled")}${button("events", "시도·힌트 CSV", tables.events.length ? "" : "disabled")}</div>
      <details class="batch-form"><summary>연구자 확인 제외 사유</summary>
        <p class="fineprint">중복 duplicate · 기술 오류 technical_error · 기존 노출 prior_exposure · 확인된 외부 도구 confirmed_external_tool</p>
        <div class="research-actions">${button("exclusion-template", "제외 사유 양식", sessions.length ? "" : "disabled")}
        <label class="field" for="exclusions">제외 사유 CSV <input id="exclusions" type="file" accept=".csv,text/csv" ${sessions.length ? "" : "disabled"}></label></div>
      </details></section>
    <section class="panel"><h2>독립 블라인드 채점</h2>
      <p class="lead">두 채점자는 각자 응답을 채점하고 점수 양식을 제출하세요. 불일치에는 합의 점수를 입력합니다.</p>
      <div class="research-actions">${button("blind", "블라인드 응답 CSV", tables.blind.length ? "" : "disabled")}
      ${button("grade-template", "점수 양식 CSV", tables.blind.length ? "" : "disabled")}</div>
      <div class="research-fields">${[["first", "채점자 1"], ["second", "채점자 2"], ["consensus", "합의"]].map(([key, label]) =>
        `<label class="field" for="grade-${key}">${label}${grades[key] ? ` · ${[...grades[key].values()].filter(Number.isFinite).length}건` : ""}
          <input id="grade-${key}" type="file" accept=".csv,text/csv" data-grade="${key}" ${tables.blind.length && (key !== "consensus" || pairs.n) ? "" : "disabled"}></label>`).join("")}</div>
      <p class="fineprint">독립 채점 ${pairs.n}쌍 · 완전 일치 ${pairs.exact === null ? "–" : (pairs.exact * 100).toFixed(1) + "%"} · 선형 가중 카파 ${pairs.weightedKappa === null ? "–" : pairs.weightedKappa.toFixed(3)}</p>
      <p class="fineprint">합의 또는 점수가 필요한 응답 ${tables.blind.filter(row => tables.items.find(item => item.response_id === row.response_id)?.final_score === null).length}건 · 주 지표 계산 가능 ${tables.participants.filter(row => row.primary_ready).length}명</p>
    </section>` : ""}`;
}

function render() {
  const signedIn = isResearcher(conn?.auth.currentUser);
  main.innerHTML = `<div class="research-layout"><section class="panel"><h1>연구자 작업실</h1>
    <p class="lead">${signedIn ? escape(conn.auth.currentUser.email) : "허용된 연구자 Google 계정으로 로그인하세요."}</p>
    <div class="actions">${button(signedIn ? "logout" : "login", signedIn ? "로그아웃" : "Google 로그인", busy ? "disabled" : "")}</div></section>
    ${message ? `<p class="status-note" role="status" id="action-message" tabindex="-1">${escape(message)}</p>` : ""}
    ${signedIn ? dashboard() : ""}</div>`;
  main.setAttribute("aria-busy", String(busy));
}

async function refresh(batchId = selected) {
  const nextBatches = await listBatches(conn);
  const nextSelected = nextBatches.some(batch => batch.id === batchId) ? batchId : null;
  const results = nextSelected ? await listRecords(conn, nextSelected) : { sessions: [], errors: [] };
  if (nextSelected !== selected) resetReviews();
  batches = nextBatches;
  selected = nextSelected;
  sessions = results.sessions;
  issues = results.errors;
}

function resetReviews() {
  grades = {};
  exclusions = new Map();
}

async function perform(task, { focus = true, renderAfterError = true } = {}) {
  if (busy) return;
  busy = true;
  main.setAttribute("aria-busy", "true");
  message = "";
  let failed = false;
  try {
    await task();
  } catch (error) {
    failed = true;
    message = error.code === "permission-denied" ? "서버에서 접근을 거절했습니다. 연구자 계정을 확인해 주세요." : error.message;
  } finally {
    busy = false;
    main.setAttribute("aria-busy", "false");
    if (failed && !renderAfterError) {
      const notice = document.createElement("p");
      notice.className = "input-error";
      notice.setAttribute("role", "alert");
      notice.textContent = message;
      const form = document.getElementById("batch-form");
      form.querySelector(".input-error")?.remove();
      form.prepend(notice);
    } else {
      render();
      if (focus && message) document.getElementById("action-message")?.focus();
    }
  }
}

function download(filename, body, type) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `hci-hints-${selected.slice(0, 8)}-${filename}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

main.addEventListener("click", event => {
  const id = event.target.id;
  if (!id || busy) return;
  if (id === "login") {
    perform(async () => {
      conn ??= await connect("researcher");
      const result = await conn.sdk.signInWithPopup(conn.auth, new conn.sdk.GoogleAuthProvider());
      if (!isResearcher(result.user)) {
        await conn.sdk.signOut(conn.auth);
        throw Error("이 Google 계정에는 연구자 권한이 없습니다.");
      }
      await refresh();
    });
  } else if (id === "logout") {
    perform(async () => {
      await conn.sdk.signOut(conn.auth);
      batches = [];
      selected = null;
      sessions = [];
      resetReviews();
      issues = [];
    });
  } else if (id === "refresh") {
    perform(async () => { await refresh(); message = "서버 기록을 불러왔습니다."; });
  } else if (id === "toggle") {
    perform(async () => {
      const batch = selectedBatch();
      const open = !batch.open;
      await setBatchOpen(conn, batch.id, open);
      batches = batches.map(item => item.id === batch.id ? { ...item, open } : item);
      message = open ? "접수를 열었습니다." : "접수를 닫았습니다.";
    });
  } else if (id === "copy") {
    perform(async () => { await navigator.clipboard.writeText(document.getElementById("share-url").value); message = "참여 링크를 복사했습니다."; });
  } else if (id === "raw" && selected) {
    const review = Object.fromEntries(Object.entries(grades).map(([role, scores]) => [role, Object.fromEntries(scores)]));
    download("raw.json", JSON.stringify({ batch: selectedBatch(), sessions, review, exclusions: Object.fromEntries(exclusions) }, null, 2), "application/json");
  } else if (id === "exclusion-template" && selected) {
    download("exclusion-template.csv", toCSV(sessions.map(session => ({
      session_id: session.id,
      exclusion_reason: exclusions.get(session.id) ?? "",
    }))), "text/csv;charset=UTF-8");
  } else if (["participants", "items", "learning", "events", "blind", "grade-template"].includes(id) && selected) {
    const tables = data();
    const rows = id === "grade-template" ? tables.blind.map(row => ({ response_id: row.response_id, score: "" })) : tables[id];
    download(`${id}.csv`, toCSV(rows), "text/csv;charset=UTF-8");
  }
});

main.addEventListener("submit", event => {
  event.preventDefault();
  if (event.target.id !== "batch-form" || !event.target.reportValidity()) return;
  const { title, mode, count, ...policy } = Object.fromEntries(new FormData(event.target));
  perform(async () => {
    const id = await publishBatch(conn, { title, mode, count: Number(count), policy });
    batches = [{ id, title: title.trim(), mode, count: Number(count), examVersion: CURRENT_EXAM_VERSION, open: true }, ...batches];
    selected = id;
    sessions = [];
    issues = [];
    resetReviews();
    message = "배정표가 열렸습니다.";
  }, { renderAfterError: false });
});

main.addEventListener("change", event => {
  if (event.target.id === "batch-select") {
    const id = event.target.value;
    perform(() => refresh(id));
  }
  const role = event.target.dataset.grade;
  const file = event.target.files?.[0];
  if (event.target.id === "exclusions" && file) {
    perform(async () => {
      exclusions = parseExclusionCSV(await file.text(), new Set(sessions.map(session => session.id)));
      message = "제외 사유를 참가자·지표 CSV에 반영했습니다.";
    });
  }
  if (role && file) {
    perform(async () => {
      const scores = parseGradeCSV(await file.text(), new Set(data().blind.map(row => row.response_id)));
      const previousConsensus = grades.consensus?.size ?? 0;
      grades = replaceGradeFile(grades, role, scores);
      const invalidated = previousConsensus - (grades.consensus?.size ?? 0);
      message = role !== "consensus" && invalidated > 0
        ? `채점 점수를 불러왔습니다. 독립 점수가 바뀐 응답 ${invalidated}건의 합의를 다시 확인해 주세요.`
        : "채점 점수를 불러왔습니다. 문항·채점 CSV에 반영됩니다.";
    });
  }
});

await perform(async () => {
  conn = await connect("researcher");
  if (isResearcher(conn.auth.currentUser)) await refresh();
});
