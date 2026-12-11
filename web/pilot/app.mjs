import { calculate } from "./calculator.mjs";
import { AREAS, BASELINE, CURRENT_EXAM_VERSION, EFFICACY, PROHIBITED_TOOL_OPTIONS, TOOL_POLICY, USEFULNESS, VERSION, examItems, learningItems } from "./content.mjs";
import { advance, applyAssignment, createSession, nextLearning, parseAnswer, steps, submitExam, submitLearning } from "./session.mjs";
import { publicBatch, saveRecord } from "./cloud.mjs";
import { claimTab, openConnection, uploader } from "./participant-connection.mjs";

const main = document.querySelector("#main");
const phases = ["안내·연습", "사전 평가", "학습", "시험 전 예상", "독립 시험", "시험 후 추정", "마지막 질문"];
const query = new URLSearchParams(location.search);
const batchId = query.has("batch") ? query.get("batch") || "invalid" : null;
const conditionParam = query.get("condition");
const condition = !batchId && ["solution", "hint"].includes(conditionParam) ? conditionParam : undefined;
const key = batchId ? `${VERSION}:batch:${batchId}` : `${VERSION}:demo:${CURRENT_EXAM_VERSION}:${condition ?? "random"}`;
const storage = batchId ? localStorage : sessionStorage;
const loaded = load();
let session = loaded?.session ?? createSession(condition, Date.now(), Math.random, batchId);
let ownerUid = loaded?.ownerUid;
let config = null, tabHeld = false, upload = null, ack = 0;
let busy = false, message = "", uploadIssue = "";
let memoStep;
const practice = { prompt: "물품 18개를 세 사람에게 똑같이 나누면 한 사람이 몇 개를 받나요?", unit: "개" };

const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
const current = () => steps(session)[session.index];
const serverConfirmed = () => Boolean(upload && ack >= session.revision);

function load() {
  try {
    const wrapper = JSON.parse(storage.getItem(key));
    const saved = wrapper?.session;
    if (saved?.version === VERSION && saved.batchId === batchId && steps(saved)[saved.index]) return wrapper;
  } catch {
    return null;
  }
  return null;
}

function saveLocal() {
  try {
    storage.setItem(key, JSON.stringify({ session, ownerUid }));
  } catch {
    // Submitted collection records can also be recovered from the server.
  }
}

function commit() {
  session.revision++;
  saveLocal();
  flush();
}

function flush() {
  if (upload) upload.send(session).catch(() => {});
}

function updateNetworkNote() {
  const note = document.getElementById("network-status");
  if (!note) return;
  const text = uploadIssue || (session.status !== "running" && serverConfirmed() ? "서버 수신을 확인했습니다." : "");
  const label = document.getElementById("network-label");
  if (label.textContent !== text) label.textContent = text;
  note.hidden = !text;
}

async function openParticipation() {
  if (!tabHeld) {
    tabHeld = Boolean(await claimTab(batchId));
    if (!tabHeld) throw Error("다른 탭에서 이 링크가 열려 있습니다. 그 탭에서 이어서 진행해 주세요.");
  }
  const { conn, config: batch, remote, uid } = await openConnection(batchId);
  config = batch;
  if (remote) {
    if (ownerUid !== uid || session.id !== remote.id || session.revision < remote.revision) session = remote;
    ack = remote.revision;
  } else {
    if (!batch.open) throw Error("이 링크는 참여 접수가 종료되었습니다.");
    const first = createSession(null, Date.now(), Math.random, batchId, batch.examVersion);
    first.mode = batch.mode;
    first.policy = batch.policy;
    advance(first, { consent: "on" }, Date.now());
    first.revision++;
    await saveRecord(conn, batchId, first);
    session = first;
    ack = first.revision;
  }
  ownerUid = uid;
  uploadIssue = "";
  upload = uploader(conn, batchId, ack, result => {
    const wasConfirmed = serverConfirmed();
    ack = result.verified;
    uploadIssue = result.failure ? result.retrying ?
      "연결이 복구되면 자동으로 다시 저장합니다. 이 화면을 열어 두세요." :
      "응답 저장을 확인하지 못했습니다. 연구 담당자에게 문의해 주세요." : "";
    if (session.status !== "running" && !wasConfirmed && serverConfirmed()) render();
    else updateNetworkNote();
  });
  if (resumeSubmittedExam()) commit();
  else {
    saveLocal();
    flush();
  }
}

function resumeSubmittedExam() {
  if (session.status !== "running" || current().kind !== "exam" || !session.active.locked) return false;
  submitExam(session, session.active.locked.reason, Date.now());
  return true;
}

async function perform(action) {
  if (busy) return;
  busy = true;
  message = "";
  const control = document.querySelector("#step-form button");
  if (control) control.disabled = true;
  const status = document.getElementById("connection-message");
  if (status) status.textContent = "서버에 연결하고 있습니다.";
  try {
    await action();
  } catch (error) {
    message = error.code === "permission-denied" ? "서버에서 이 작업을 허용하지 않았습니다. 참여 링크를 확인하거나 연구 담당자에게 문의해 주세요." :
      error.message || "서버 연결이 끊겼습니다. 다시 시도해 주세요.";
  } finally {
    busy = false;
    render(message ? "connection-message" : "screen-title");
  }
}

function progress(step) {
  return `<div class="progress-strip">
    <div class="progress-copy"><strong>${phases[step.phase]}${step.kind === "exam" ? '<span class="exam-mode">· AI 지원 없음</span>' : ""}</strong><span>${step.phase + 1} / 7단계</span></div>
    <ol class="progress-segments" role="list" aria-label="전체 진행">
      ${phases.map((phase, index) => `<li class="${index < step.phase ? "complete" : index === step.phase ? "current" : ""}" ${index === step.phase ? 'aria-current="step"' : ""}><span class="sr-only">${phase}</span></li>`).join("")}
    </ol>
  </div>`;
}

const button = label => `<button class="primary" type="submit">${label}</button>`;
const heading = (title, note = "") => `<h1 id="screen-title" tabindex="-1">${title}</h1>${note ? `<p class="lead">${note}</p>` : ""}`;
const form = (content, label, secondary = "") => `<form id="step-form">${content}<div class="actions">${button(label)}${secondary}</div></form>`;
const panel = (title, note, body) => `<section class="panel sheet">${heading(title, note)}${body}</section>`;

function welcome() {
  const study = Boolean(batchId);
  const guide = new URL("./pilot-guide.html", location.href);
  if (study) guide.searchParams.set("batch", batchId);
  else if (condition) guide.searchParams.set("condition", condition);
  const details = study && config ? `<section class="consent-info" aria-labelledby="data-title">
    <h2 id="data-title">참여와 응답 저장</h2>
    <p>참여는 자발적이며 언제든 중단할 수 있습니다. 남긴 자료의 철회도 따로 요청할 수 있습니다.</p>
    <p>연구팀은 배경 응답, 답·풀이, 점수 예상·설문, 시도·힌트 기록과 문항별 시간을 저장합니다. 이름은 묻지 않습니다.</p>
    <dl><div><dt>문의</dt><dd>${escape(config.policy.contact)}</dd></div><div><dt>보관</dt><dd>${escape(config.policy.retention)}</dd></div><div><dt>철회</dt><dd>${escape(config.policy.withdrawal)}</dd></div></dl></section>` : "";
  return panel(study ? "연구 참여 안내" : "실험 체험", study ?
    "문제 연습과 시험, 짧은 설문으로 학습 과정과 점수 판단을 살펴봅니다." : "문제를 연습하고 혼자 풀어본 뒤 질문에 답합니다.",
    `<p class="duration">약 40~50분</p>
      <p class="fineprint" id="support-notice">학습 중에는 연구팀이 미리 작성한 AI 지원 자료가 표시됩니다. 실시간 대화형 AI는 사용하지 않습니다.${study ? "" : " 체험 응답은 이 탭에 저장됩니다."}</p>
      <p class="fineprint">사용할 수 있는 도구와 어려운 문항의 응답 방법, 도구 사용 보고는 <a href="${escape(guide.href)}#tool-policy">진행 가이드의 도구 사용 안내</a>를 확인해 주세요.</p>
      ${details}
      ${study && !config ? '<div class="actions"><button type="button" class="secondary" id="retry-notice">참여 안내 다시 불러오기</button></div>' :
        form(`<label class="check"><input type="checkbox" name="consent" required aria-describedby="support-notice"> 안내를 읽고 ${study ? "연구 참여와 응답 저장" : "체험 참여"}에 동의합니다.</label>`,
          study ? "참여하기" : "체험 시작", `<a class="guide-button secondary" href="${escape(guide.href)}">진행 가이드</a>`)}`);
}

function background() {
  const prior = `<label class="survey-row" for="prior"><span>이 실험의 문제를 전에 본 적 있나요?</span>
      <select id="prior" name="priorExposure" required><option value="">선택</option><option value="no">없어요</option><option value="yes">있어요</option><option value="unsure">잘 모르겠어요</option></select></label>`;
  return panel("시작 전 확인", "", form(`
    <label class="check"><input type="checkbox" name="eligible" required> 만 19~29세 대학생이고 실험 제작에 참여하지 않았습니다.${batchId && config?.mode !== "technical" ? "" : " (체험에서는 확인만 해 주세요.)"}</label>
    ${prior}`, "입력 연습으로"));
}

function scoreScreen(kind) {
  const baseline = kind === "baselineEstimate";
  const after = kind === "postEstimate";
  const max = baseline ? 2 : 6;
  const title = after ? "방금 푼 시험에서 몇 점을 받았을까요?" : "영역별로 몇 점을 받을 것 같나요?";
  const note = baseline ? "영역당 1문항" : after ? "정답은 마지막에 공개됩니다." : "영역당 3문항";
  const introduction = baseline ? "아직 문제를 보지 않은 상태에서, 앞으로 풀 문제의 영역별 점수를 예상해 주세요." :
    after ? "" : "아직 시험 문제를 보지 않은 상태에서, 앞으로 풀 시험의 영역별 점수를 예상해 주세요.";
  const scoring = baseline ? '<p class="scale-key">정답과 타당한 풀이 2점 · 정답만 또는 타당한 풀이에 계산 실수 한 번 1점</p>' : "";
  return panel(title, note, form(`${introduction ? `<p>${introduction}</p>` : ""}${scoring}<div class="field-list">${Object.entries(AREAS).map(([id, area]) => `
    <div class="score-row"><label for="score-${id}">${area.label}${baseline ? `<small>${area.description}</small>` : ""}</label>
      <div class="score-control"><input id="score-${id}" type="number" name="${id}" min="0" max="${max}" step="1" inputmode="numeric" aria-describedby="range-${id}" required><span id="range-${id}">/ ${max}점</span></div></div>`).join("")}</div>`, after ? "추정 점수 제출" : "예상 점수 제출"));
}

function reviewChoice() {
  return panel("복습 시간이 2분이라면 어느 영역을 먼저 볼까요?", "",
    form(`<fieldset><legend class="sr-only">복습 1순위</legend><div class="choices">${Object.entries(AREAS).map(([id, area]) =>
      `<label class="choice"><input type="radio" name="area" value="${id}" required><span>${area.label}</span></label>`).join("")}</div></fieldset>
      <p class="scale-key" id="scale-key">1 필요 없음 · 7 매우 필요함</p>
      ${scaleRow("need", "지금 추가 복습이 얼마나 필요하다고 느끼나요?", 1, 7, 1)}`, "복습 선택 제출"));
}

function scaleRow(name, label, min, max, increment) {
  const ticks = Array.from({ length: (max - min) / increment + 1 }, (_, i) => min + i * increment);
  return `<div class="scale-row">
    <div class="scale-prompt"><label for="item-${name}">${label}</label><span class="scale-value" aria-hidden="true">미선택</span></div>
    <input class="scale-input" id="item-${name}" name="${name}" type="range" min="${min}" max="${max}" step="${increment}" value="${min}" aria-describedby="scale-key" aria-valuetext="미선택">
    <div class="scale-ticks" aria-hidden="true">${ticks.map(value => `<span>${value}</span>`).join("")}</div>
  </div>`;
}

function survey(kind) {
  const useful = kind === "usefulness";
  const title = useful ? "학습 중 받은 도움이 어땠나요?" : "AI나 해설 없이 해낼 수 있다고 얼마나 확신하나요?";
  return panel(title, "", form(`
    <p class="scale-key" id="scale-key">${useful ? "1 전혀 그렇지 않다 · 7 매우 그렇다" : "0 전혀 할 수 없다 · 100 매우 확신한다"}</p>
    <div class="field-list">${(useful ? USEFULNESS : EFFICACY).map((label, i) =>
      scaleRow(`q${i + 1}`, label, useful ? 1 : 0, useful ? 7 : 100, useful ? 1 : 10)).join("")}</div>
    ${useful ? `<fieldset><legend>사용한 금지 도구를 모두 선택</legend>
      <p class="fineprint">실험 진행 중 사용한 도구를 선택해 주세요.</p>
      ${Object.entries(PROHIBITED_TOOL_OPTIONS).map(([code, label]) =>
        `<label class="check"><input type="checkbox" name="prohibitedTools" value="${code}"> ${label}</label>`).join("")}</fieldset>
      <label class="survey-row" for="paper-notes"><span>종이에 메모했나요?</span><select id="paper-notes" name="paperNotes" required>
        <option value="">선택</option><option value="yes">예</option><option value="no">아니오</option></select></label>
      <label class="field" for="comment">남기고 싶은 말 <small>선택</small><textarea id="comment" name="comment" maxlength="1000" rows="2"></textarea></label>` : ""}`,
  useful ? batchId ? "참여 마치기" : "체험 마치기" : "다음"));
}

function introduction(kind) {
  if (kind === "learningIntro" && !session.condition) {
    return panel("학습 준비", "사전 평가 응답을 저장하고 있습니다.", form("", "다시 연결"));
  }
  const exam = kind === "examIntro";
  const hint = session.condition === "hint";
  return panel(exam ? "시험 안내" : "학습 안내", exam ? "9문항" : "6문항",
    form(exam ? `<ul class="rules"><li>AI 지원이 종료됩니다.</li><li>답과 짧은 풀이를 적으세요.</li>
      ${TOOL_POLICY.map(rule => `<li>${rule}</li>`).join("")}</ul>` :
      `<ul class="rules"><li>${hint ? "첫 힌트를 보고 풀어보세요. 첫 두 번의 오답 뒤 다음 힌트가 하나씩 열립니다. 최대 3회 제출할 수 있습니다." : "AI 지원에 전체 풀이와 최종 정답이 처음부터 표시됩니다. 확인한 뒤 답을 한 번 제출하세요."}</li></ul>`,
    exam ? "시험 시작" : "학습 시작"));
}

function support(step) {
  const full = session.condition === "solution";
  const { item } = step;
  const visible = session.active.hintExposures.length;
  const retried = !full && visible > 1 && !session.active.locked;
  return `<section class="support" aria-labelledby="support-title">
    <h2 id="support-title">AI 지원 · ${full ? "전체 풀이와 정답" : `힌트 ${visible} / ${item.hints.length}`}</h2>
    ${full ? `<p class="correct-answer">정답 <strong>${item.answer}</strong></p>` : ""}
    ${retried ? '<p class="hint-update" id="outcome" tabindex="-1">오답입니다. 다음 힌트를 확인하세요.</p>' : ""}
    <ol>${item.hints.slice(0, visible).map(hint => `<li>${hint}</li>`).join("")}</ol>
    ${full ? `<p class="worked">${item.solution}</p>` : ""}
  </section>`;
}

function responseFields(item, explanation, required = false) {
  const draft = session.active.draft;
  return `<label class="field" for="answer">답</label><div class="answer-input">
    <input id="answer" name="answer" type="text" inputmode="decimal" autocomplete="off" maxlength="60" aria-describedby="unit answer-error" value="${escape(draft.answer)}" ${required ? "required" : ""}>
    <span id="unit">${item.unit}</span></div>
    <p id="answer-error" class="input-error" role="alert" hidden></p>
    ${explanation ? `<label class="field" for="explanation">풀이 <small>짧은 식 또는 설명</small></label>
      <textarea id="explanation" name="explanation" rows="3" maxlength="1200">${escape(draft.explanation)}</textarea>` : ""}`;
}

function calculator() {
  return `<details class="calculator"><summary>계산기</summary>
    <form id="calculator"><label class="sr-only" for="expression">계산식</label><div class="calculator-row">
      <input id="expression" name="expression" type="text" maxlength="120" placeholder="예: (18 + 6) / 3" autocomplete="off">
      <button type="submit" class="secondary">계산</button></div><output aria-live="polite" for="expression"></output>
    </form></details>`;
}

function question(step) {
  const isPractice = step.kind === "practice";
  const learning = step.kind === "learn";
  const isExam = step.kind === "exam";
  const active = session.active;
  const locked = active.locked;
  const item = step.item ?? practice;
  let response;
  if (isPractice && active.practiceChecked) {
    response = `<p class="outcome" tabindex="-1" id="outcome">예시 정답은 6개입니다.</p>
      <dl class="rubric"><div><dt>2점</dt><dd>6개, 18 ÷ 3 = 6</dd></div><div><dt>1점</dt><dd>6개만 적음</dd></div><div><dt>0점</dt><dd>틀린 답과 타당한 풀이가 없음</dd></div></dl>
      ${form("", "다음")}`;
  } else if (learning && locked) {
    const status = { correct: "정답입니다.", attemptLimit: "오답입니다. 이 문항을 마쳤습니다." }[locked.reason] ?? "이 문항을 마쳤습니다.";
    response = `<p class="outcome" id="outcome" tabindex="-1">${status}</p>
      ${form("", step.number === step.total ? "점수 예상으로" : "다음 문제")}`;
  } else {
    const attempts = active.attempts?.length ?? 0;
    const max = session.condition === "hint" ? 3 : 1;
    const secondary = isPractice ? '<button class="secondary" id="skip-practice" type="button">입력 연습 건너뛰기</button>' :
      step.kind === "baseline" || isExam ? '<button class="secondary" name="unknown" value="yes" type="submit">모르겠음</button>' : "";
    response = `${form(`${learning && max > 1 ? `<p class="attempt">${attempts + 1} / ${max}회 시도</p>` : ""}
      ${responseFields(item, !learning, isPractice || learning)}`, isPractice ? "채점 예시 확인" : "답 제출", secondary)}
      ${calculator()}`;
  }
  if (step.item) response += `<details class="calculator" id="question-memo"><summary>화면 메모장</summary>
    <label class="sr-only" for="memo-text">문항 메모</label><textarea id="memo-text" rows="3" autocomplete="off"></textarea></details>`;
  return `<div class="question-bar">
    <span>${step.item ? `${AREAS[item.area].label} <span class="separator">·</span> ${step.number} / ${step.total}문항` : "채점 방식 연습"}</span>
  </div>
  <div class="question-grid">
    <section class="panel problem">${isPractice ? `${heading("답과 풀이 입력 연습")}<p class="prompt">${item.prompt}</p>` :
      `<h1 class="prompt" id="screen-title" tabindex="-1">${item.prompt}</h1>`}${learning ? support(step) : ""}</section>
    <section class="panel response" aria-label="응답">${response}</section>
  </div>`;
}

function doneScreen() {
  if (batchId && !serverConfirmed()) return panel("응답을 저장하고 있어요.", "서버 수신이 확인되면 자동으로 완료됩니다.", "");
  const solutions = [["사전 평가", BASELINE], ["학습", learningItems(session.examVersion)], ["독립 시험", examItems(session.examVersion)]];
  return panel(batchId ? "참여를 완료했어요." : "체험을 완료했어요.", "",
    `${session.allocation ? `<p class="fineprint">참여 코드 ${escape(session.allocation.participantCode)}</p>` : ""}
    <div class="answer-key">${solutions.map(([title, items]) => `<details><summary>${title} 정답·풀이</summary><ol>${items.map(item =>
      `<li><p>${item.prompt}</p><strong>${item.answer}</strong><p>${item.solution}</p></li>`).join("")}</ol></details>`).join("")}
      ${batchId && config ? `<details><summary>자료 철회 안내</summary><p>${escape(config.policy.withdrawal)}</p><p>${escape(config.policy.contact)}</p></details>` : ""}</div>`);
}

function stoppedScreen() {
  const withdrawn = session.status === "withdrawn";
  if (!serverConfirmed()) return panel(withdrawn ? "철회 요청을 저장하고 있어요." : "참여 중단을 저장하고 있어요.", "", "");
  const notice = `<p class="fineprint">${escape(config?.policy?.withdrawal)}</p>`;
  if (withdrawn) return panel("자료 철회 요청이 접수됐어요.", "연구팀이 안내된 절차에 따라 처리합니다.", notice);
  return panel("참여를 중단했어요.", "지금까지 남긴 응답은 참여 안내에 따라 보관합니다.",
    `${notice}<div class="actions"><button type="button" class="secondary" id="request-withdrawal">자료 철회 요청</button></div>`);
}

function render(focus = "screen-title") {
  const step = current();
  const screens = {
    consent: welcome, background, practice: question, efficacyPre: () => survey(step.kind), baselineEstimate: () => scoreScreen(step.kind),
    baseline: question, learningIntro: () => introduction(step.kind), learn: question, preEstimate: () => scoreScreen(step.kind),
    reviewChoice, examIntro: () => introduction(step.kind), exam: question, postEstimate: () => scoreScreen(step.kind),
    efficacyPost: () => survey(step.kind), usefulness: () => survey(step.kind), done: doneScreen,
  };
  const endedEarly = session.status === "stopped" || session.status === "withdrawn";
  const body = batchId && !upload && session.index > 0 ? panel("저장된 응답을 확인하고 있습니다.", "",
    session.status === "running" ? '<button class="secondary" type="button" id="retry-resume">다시 연결</button>' : "") :
    endedEarly ? stoppedScreen() : screens[step.kind](step);
  const connectionNote = batchId ? `<div id="connection-message" class="status-note" role="status" tabindex="-1">${escape(message)}</div>
    <div id="network-status" class="status-note" hidden><span id="network-label" role="status"></span></div>` : "";
  const finish = batchId && upload && step.kind !== "consent" && session.status === "running" ?
    '<footer class="participant-footer"><button type="button" class="text-action" id="stop-participation">참여 중단</button></footer>' : "";
  document.querySelector(".demo-label").textContent = batchId ? ({
    technical: "팀 내부 리허설", study: "연구 참여",
  }[config?.mode] ?? "연구 참여") : "체험용";
  const showProgress = !endedEarly && step.kind !== "consent" && step.kind !== "done";
  const nextMemoStep = !endedEarly && step.item ? `${session.id}:${session.index}` : undefined;
  // Keep the live textarea for this question without putting its contents in session data.
  const memo = nextMemoStep && nextMemoStep === memoStep ? document.getElementById("question-memo") : null;
  memoStep = nextMemoStep;
  main.innerHTML = (showProgress ? progress(step) : "") + connectionNote + body + finish;
  if (memo) document.getElementById("question-memo")?.replaceWith(memo);
  updateNetworkNote();
  restoreForm();
  if (focus) {
    if (focus === "screen-title") window.scrollTo(0, 0);
    document.getElementById(focus)?.focus({ preventScroll: focus === "screen-title" });
  }
}

function showScaleValue(input, selected) {
  const value = selected ? `${input.value}점` : "미선택";
  const position = (input.valueAsNumber - Number(input.min)) / (Number(input.max) - Number(input.min));
  input.setCustomValidity(selected ? "" : "선에서 값을 선택해 주세요.");
  input.setAttribute("aria-valuetext", value);
  input.style.setProperty("--scale-position", `${position * 100}%`);
  input.closest(".scale-row").querySelector(".scale-value").textContent = value;
}

function toolChoices(form) {
  return [...form.querySelectorAll('input[name="prohibitedTools"]')];
}

function selectedTools(choices, changed) {
  if (changed?.checked) {
    for (const choice of choices) {
      if (choice !== changed && (changed.value === "none" || choice.value === "none")) choice.checked = false;
    }
  }
  const values = choices.filter(choice => choice.checked).map(choice => choice.value);
  choices[0]?.setCustomValidity(values.length ? "" : "금지 도구를 선택하거나 사용하지 않음을 선택해 주세요.");
  return values;
}

function recordInput(input) {
  if (input.form?.id !== "step-form") return;
  const { name, value, type, checked } = input;
  session.active.draft[name] = name === "prohibitedTools" ? selectedTools(toolChoices(input.form), input) :
    type === "checkbox" ? checked : value;
  if (type === "range") showScaleValue(input, true);
  if (name === "answer") {
    input.removeAttribute("aria-invalid");
    document.getElementById("answer-error").hidden = true;
  }
  saveLocal();
}

main.addEventListener("input", event => recordInput(event.target));
// Selecting the thumb's current position may not emit an input event.
main.addEventListener("pointerup", event => {
  if (event.target.type === "range" && event.button === 0) recordInput(event.target);
});
main.addEventListener("keyup", event => {
  if (event.target.type === "range" && /^(Arrow(Left|Right|Up|Down)|Home|End|Page(Up|Down))$/.test(event.key)) recordInput(event.target);
});

function restoreForm() {
  const form = document.getElementById("step-form");
  if (!form) return;
  for (const [name, value] of Object.entries(session.active.draft)) {
    for (const input of form.querySelectorAll(`[name="${name}"]`)) {
      if (input.type === "radio") input.checked = input.value === value;
      else if (name === "prohibitedTools") input.checked = value.includes(input.value);
      else if (input.type === "checkbox") input.checked = value;
      else input.value = value;
    }
  }
  selectedTools(toolChoices(form));
  for (const input of form.querySelectorAll('input[type="range"]')) {
    showScaleValue(input, Object.hasOwn(session.active.draft, input.name));
  }
}

main.addEventListener("submit", event => {
  event.preventDefault();
  const { target } = event;
  if (target.id === "calculator") {
    const result = target.querySelector("output");
    try {
      result.textContent = `= ${calculate(target.elements.expression.value)}`;
    } catch (error) {
      result.textContent = error.message;
    }
    return;
  }
  if (busy || target.id !== "step-form" || !target.reportValidity()) return;
  const step = current();
  if (batchId && step.kind === "consent") {
    perform(openParticipation);
    return;
  }
  if (batchId && step.kind === "learningIntro" && !session.condition) {
    bindAssignment();
    return;
  }
  const active = session.active;
  const now = Date.now();
  let focus = "screen-title";
  const values = Object.fromEntries(new FormData(target));
  const unknown = event.submitter?.name === "unknown";
  const answer = target.elements.answer;
  const needsNumber = step.kind === "learn" || step.kind === "practice";
  const missing = answer && !needsNumber && !answer.value.trim() && !values.explanation?.trim();
  if (!unknown && answer && (missing || ((needsNumber || answer.value.trim()) && parseAnswer(answer.value) === null))) {
    const error = document.getElementById("answer-error");
    error.hidden = false;
    error.textContent = missing ? "답이나 풀이를 입력해 주세요." : "답에는 단위를 빼고 숫자만 입력해 주세요.";
    answer.setAttribute("aria-invalid", "true");
    answer.focus();
    return;
  }
  if (step.kind === "learn") {
    if (active.locked) nextLearning(session, now);
    else {
      active.draft = values;
      if (!submitLearning(session, step.item, now)) return;
      focus = "outcome";
    }
  } else if (step.kind === "exam") {
    active.draft = unknown ? {} : values;
    submitExam(session, unknown ? "unknown" : "submitted", now);
  } else if (step.kind === "practice" && !active.practiceChecked) {
    active.draft = values;
    active.practiceChecked = true;
    focus = "outcome";
  } else {
    if (step.kind === "practice") advance(session, active.draft, now);
    else if (step.kind === "baseline") advance(session, { ...(unknown ? { answer: "", explanation: "", reason: "unknown" } : values), elapsedMs: now - active.startedAt }, now);
    else {
      const numeric = ["baselineEstimate", "preEstimate", "postEstimate", "efficacyPre", "efficacyPost", "usefulness", "reviewChoice"];
      if (numeric.includes(step.kind)) {
        for (const [name, value] of Object.entries(values)) {
          if (!["area", "comment", "paperNotes", "prohibitedTools"].includes(name)) values[name] = Number(value);
        }
      }
      if (step.kind === "usefulness") {
        values.prohibitedTools = selectedTools(toolChoices(target));
        values.external = values.prohibitedTools.includes("none") ? "no" : "yes";
      }
      advance(session, values, now);
    }
  }
  commit();
  render(focus);
  if (batchId && current().kind === "learningIntro" && !session.condition) bindAssignment();
});

function bindAssignment() {
  return perform(async () => {
    try {
      const assignment = await upload.assignment(session);
      if (session.status !== "running") return;
      applyAssignment(session, assignment, Date.now());
      commit();
    } catch (error) {
      if (session.status === "running") throw error;
    }
  });
}

main.addEventListener("click", event => {
  if (event.target.id === "skip-practice" && current().kind === "practice" && !busy) {
    advance(session, { reason: "skipped" }, Date.now());
    commit();
    render();
  }
  if (event.target.id === "retry-notice") perform(showNotice);
  if (event.target.id === "retry-resume") perform(openParticipation);
  if (event.target.id === "stop-participation" && session.status === "running" &&
      window.confirm("참여를 중단할까요? 지금까지 남긴 응답은 보관됩니다.")) {
    session.status = "stopped";
    session.stoppedAt = Date.now();
    commit();
    render();
  }
  if (event.target.id === "request-withdrawal" && session.status === "stopped" && serverConfirmed() &&
      window.confirm("지금까지 남긴 응답의 철회를 요청할까요?")) {
    session.status = "withdrawn";
    session.withdrawnAt = Date.now();
    commit();
    render();
  }
});

async function showNotice() {
  config = await publicBatch(batchId);
  if (!config.open) message = "신규 참여 접수가 종료됐습니다. 이미 시작한 응답은 이어서 열 수 있습니다.";
}

window.addEventListener("online", () => {
  if (batchId && !upload && session.index > 0) perform(openParticipation);
  else flush();
});
if (!batchId && location.hash.startsWith("#invite=")) {
  document.querySelector(".demo-label").textContent = "참여 링크";
  main.innerHTML = panel("종료된 참여 링크입니다.", "연구팀에 새 참여 링크를 요청해 주세요.", "");
} else {
  if (!batchId && resumeSubmittedExam()) commit();
  render(null);
  if (batchId) perform(session.index > 0 ? openParticipation : showNotice);
}
