import { calculate } from "../crt/calculator.mjs";
import { AREAS, BASELINE, EFFICACY, EXAM, LEARNING, USEFULNESS, VERSION } from "./content.mjs";
import { advance, createSession, due, lockExam, nextLearning, parseAnswer, steps, submitLearning } from "./session.mjs";

const main = document.querySelector("#main");
const phases = ["안내·연습", "사전 평가", "학습", "시험 전 판단", "독립 시험", "시험 후 판단", "마지막 질문"];
const conditionParam = new URLSearchParams(location.search).get("condition");
const condition = ["solution", "hint"].includes(conditionParam) ? conditionParam : undefined;
const key = `${VERSION}:${condition ?? "random"}`;
let session = load() ?? createSession(condition, Date.now());
const practice = { prompt: "물품 18개를 세 사람에게 똑같이 나누면 한 사람이 몇 개를 받나요?", unit: "개" };

const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
const current = () => steps(session)[session.index];

function load() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (saved?.version === VERSION && saved.mode === "demo" && steps(saved)[saved.index]) return saved;
  } catch {
    return null;
  }
  return null;
}

function save() {
  try {
    sessionStorage.setItem(key, JSON.stringify(session));
  } catch {
    // The preview can still proceed with its in-memory session.
  }
}

function progress(step) {
  const done = step.kind === "done";
  const title = done ? "체험 완료" : phases[step.phase];
  return `<div class="progress-strip">
    <div class="progress-copy"><strong>${title}</strong><span>${done ? 7 : step.phase + 1} / 7단계</span></div>
    <ol class="progress-segments" role="list" aria-label="전체 진행">
      ${phases.map((phase, index) => `<li class="${done || index < step.phase ? "complete" : index === step.phase ? "current" : ""}" ${!done && index === step.phase ? 'aria-current="step"' : ""}><span class="sr-only">${phase}</span></li>`).join("")}
    </ol>
  </div>`;
}

const button = label => `<button class="primary" type="submit">${label}</button>`;
const heading = (title, note = "") => `<h1 id="screen-title" tabindex="-1">${title}</h1>${note ? `<p class="lead">${note}</p>` : ""}`;
const form = (content, label) => `<form id="step-form">${content}<div class="actions">${button(label)}</div></form>`;
const panel = (title, note, body) => `<section class="panel sheet">${heading(title, note)}${body}</section>`;

function welcome() {
  return `<div class="welcome-grid">
    <section class="panel welcome">
      ${heading("연습하고,<br>혼자 풀어보세요.", "세 영역을 연습한 뒤 도움 없이 문제를 풉니다. 시험 전과 후에 점수를 예상합니다.")}
      <dl class="facts"><div><dt>예상 시간</dt><dd>약 38분</dd></div><div><dt>총 문항</dt><dd>18문항</dd></div></dl>
      ${form(`<p class="fineprint" id="demo-storage">학습 도움은 미리 작성했습니다. 응답은 이 탭에 저장되며 서버로 전송되지 않습니다.</p>
        <label class="check"><input type="checkbox" name="consent" required aria-describedby="demo-storage"> 안내를 읽었고 체험에 참여합니다.</label>`, "체험 시작")}
    </section>
    <aside class="panel overview"><h2>진행 순서</h2><ol>${phases.map((phase, index) =>
      `<li><span class="step-number" aria-hidden="true">${index + 1}</span><span>${phase}</span></li>`).join("")}</ol></aside>
  </div>`;
}

function scoreScreen(kind) {
  const baseline = kind === "baselineEstimate";
  const after = kind === "postEstimate";
  const max = baseline ? 2 : 6;
  const title = after ? "방금 푼 시험에서 몇 점을 받았을까요?" : "영역별로 몇 점을 받을 것 같나요?";
  const note = baseline ? "영역마다 1문항, 각 2점입니다." :
    after ? "방금 제출한 시험을 떠올려 영역별 점수를 입력하세요. 정답은 마지막에 공개됩니다." :
      "아직 시험 문제는 공개되지 않았습니다. 영역마다 3문항, 각 6점입니다.";
  return panel(title, note, form(`<div class="field-list">${Object.entries(AREAS).map(([id, area]) => `
    <div class="score-row"><label for="score-${id}">${area.label}<small>${area.description}</small></label>
      <div class="score-control"><input id="score-${id}" type="number" name="${id}" min="0" max="${max}" step="1" inputmode="numeric" aria-describedby="range-${id}" required><span id="range-${id}">/ ${max}점</span></div></div>`).join("")}</div>`, after ? "추정 점수 제출" : "예상 점수 제출"));
}

function reviewChoice() {
  return panel("어느 영역을 먼저 복습할까요?", "복습 시간이 2분 더 있다면 가장 먼저 볼 영역을 고르세요.",
    form(`<fieldset><legend class="sr-only">복습 1순위</legend><div class="choices">${Object.entries(AREAS).map(([id, area]) =>
      `<label class="choice"><input type="radio" name="area" value="${id}" required><span>${area.label}</span></label>`).join("")}</div></fieldset>
      ${scaleRow("need", "지금 추가 복습이 얼마나 필요하다고 느끼나요?", 1, 7, 1)}
      <p class="scale-key">1 필요 없음 · 7 매우 필요함</p>`, "복습 선택 제출"));
}

function scaleRow(name, label, min, max, increment) {
  const options = Array.from({ length: (max - min) / increment + 1 }, (_, i) => min + i * increment);
  return `<label class="survey-row" for="item-${name}"><span>${label}</span><select id="item-${name}" name="${name}" required>
    <option value="" disabled selected>선택</option>${options.map(value => `<option value="${value}">${value}</option>`).join("")}
  </select></label>`;
}

function survey(kind) {
  const useful = kind === "usefulness";
  const title = useful ? "학습 중 받은 도움이 어땠나요?" : "혼자서 얼마나 할 수 있나요?";
  const note = useful ? "학습 단계에서 제공된 도움을 기준으로 답해 주세요." : "지금 AI나 해설 없이 풀 수 있다는 확신을 표시해 주세요.";
  return panel(title, note, form(`
    <p class="scale-key">${useful ? "1 전혀 그렇지 않다 · 7 매우 그렇다" : "0 전혀 할 수 없다 · 100 매우 확신한다"}</p>
    <div class="field-list">${(useful ? USEFULNESS : EFFICACY).map((label, i) =>
      scaleRow(`q${i + 1}`, label, useful ? 1 : 0, useful ? 7 : 100, useful ? 1 : 10)).join("")}</div>
    ${useful ? '<label class="field" for="comment">남기고 싶은 말 <small>선택</small><textarea id="comment" name="comment" maxlength="1000" rows="2"></textarea></label>' : ""}`,
  useful ? "체험 마치기" : "다음"));
}

function introduction(kind) {
  const exam = kind === "examIntro";
  const hint = session.condition === "hint";
  return panel(exam ? "이제 혼자 풀어보세요." : "도움을 보며 풀어보세요.", exam ? "9문항 · 문항당 80초" : "6문항 · 문항당 최대 110초",
    form(exam ? `<ul class="rules"><li>답과 짧은 풀이를 입력하세요.</li><li>제출한 답은 수정할 수 없고, 시간이 끝나면 입력한 내용이 자동 제출됩니다.</li><li>시험 중에는 제공된 계산기만 사용할 수 있습니다.</li></ul>` :
      `<ul class="rules"><li>${hint ? "첫 힌트가 주어집니다. 틀리면 다음 힌트가 열리고, 최대 두 번 다시 풀 수 있습니다." : "문제가 열리면 풀이와 정답이 함께 표시됩니다. 확인한 뒤 답을 한 번 제출하세요."}</li><li>시간이 끝나면 답안이 잠깁니다.</li></ul>`,
    exam ? "시험 시작" : "학습 시작"));
}

function support(step) {
  const full = session.condition === "solution";
  const { item } = step;
  const visible = session.active.hintExposures.length;
  const retried = !full && visible > 1 && !session.active.locked;
  return `<section class="support" aria-labelledby="support-title">
    <div class="support-head"><h2 id="support-title">${full ? "풀이와 정답" : "풀이 힌트"}</h2><span>${full ? "" : `${visible} / 3`}</span></div>
    ${retried ? '<p class="hint-update" id="outcome" tabindex="-1">오답입니다. 다음 힌트가 열렸습니다.</p>' : ""}
    <ol>${item.hints.slice(0, visible).map(hint => `<li>${hint}</li>`).join("")}</ol>
    ${full ? `<p class="worked">${item.solution}</p><p class="correct-answer">정답 <strong>${item.answer}</strong></p>` : ""}
  </section>`;
}

function responseFields(item, explanation, required = false) {
  const draft = session.active.draft;
  return `<label class="field" for="answer">답</label><div class="answer-input">
    <input id="answer" name="answer" type="text" inputmode="decimal" autocomplete="off" maxlength="60" aria-describedby="unit answer-error" value="${escape(draft.answer)}" ${required ? "required" : ""}>
    <span id="unit">${item.unit}</span></div>
    <p id="answer-error" class="input-error" role="alert" hidden></p>
    ${explanation ? `<label class="field" for="explanation">풀이</label>
      <textarea id="explanation" name="explanation" rows="3" maxlength="1200" aria-describedby="explanation-help">${escape(draft.explanation)}</textarea><small class="help" id="explanation-help">짧은 식이나 설명을 적으세요.</small>` : ""}`;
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
  } else if (locked) {
    const status = learning ? { correct: "정답입니다.", attemptLimit: "오답입니다. 이 문항을 마쳤습니다.", timeout: "시간이 끝났습니다." }[locked.reason] : "답안이 제출됐습니다.";
    response = `<p class="outcome" id="outcome" tabindex="-1">${status}</p>${learning ?
      `<p class="help">잠시 후 다음 화면으로 이동합니다.</p>${form("", step.number === step.total ? "시험 전 판단으로" : "다음 문제")}` :
      '<p class="help">남은 시간이 끝나면 다음 화면으로 이동합니다.</p>'}`;
  } else {
    const attempts = active.attempts?.length ?? 0;
    const max = session.condition === "hint" ? 3 : 1;
    response = `${form(`${learning ? `<p class="attempt">${attempts + 1} / ${max}회 시도</p>` : ""}
      ${responseFields(item, !learning, isPractice || learning)}`, isPractice ? "채점 예시 확인" : "답 제출")}
      ${calculator()}`;
  }
  return `<div class="question-bar${active.deadline ? " timed" : ""}">
    <span>${step.item ? `${AREAS[item.area].label} <span class="separator">·</span> ${step.number} / ${step.total}문항` : "채점 방식 연습"}</span>
    ${active.deadline && (!learning || !locked) ? '<span class="clock" id="clock" role="timer"></span>' : ""}
  </div>
  <div class="question-grid">
    <section class="panel problem">${isPractice ? `${heading("답과 풀이 입력 연습")}<p class="prompt">${item.prompt}</p>` :
      `<h1 class="prompt" id="screen-title" tabindex="-1">${item.prompt}</h1>`}${learning ? support(step) : ""}</section>
    <section class="panel response" aria-label="응답">${response}</section>
  </div>`;
}

function doneScreen() {
  const solutions = [["사전 평가", BASELINE], ["학습", LEARNING], ["독립 시험", EXAM]];
  return panel("체험을 완료했어요.", "이 화면에서 정답과 풀이를 확인할 수 있습니다.",
    `<div class="answer-key">${solutions.map(([title, items]) => `<details><summary>${title} 정답·풀이</summary><ol>${items.map(item =>
      `<li><p>${item.prompt}</p><strong>${item.answer}</strong><p>${item.solution}</p></li>`).join("")}</ol></details>`).join("")}</div>
    <div class="actions done-actions"><button class="primary" type="button" id="download">체험 응답 내려받기</button><button class="secondary" type="button" id="restart">다시 체험</button></div>`);
}

function render(focus = "screen-title") {
  const step = current();
  const screens = {
    consent: welcome, practice: question, efficacyPre: () => survey(step.kind), baselineEstimate: () => scoreScreen(step.kind),
    baseline: question, learningIntro: () => introduction(step.kind), learn: question, preEstimate: () => scoreScreen(step.kind),
    reviewChoice, examIntro: () => introduction(step.kind), exam: question, postEstimate: () => scoreScreen(step.kind),
    efficacyPost: () => survey(step.kind), usefulness: () => survey(step.kind), done: doneScreen,
  };
  main.innerHTML = progress(step) + screens[step.kind](step);
  updateClock();
  if (focus) {
    if (focus === "screen-title") window.scrollTo(0, 0);
    document.getElementById(focus)?.focus({ preventScroll: focus === "screen-title" });
  }
}

function updateClock() {
  const clock = document.getElementById("clock");
  if (!clock) return;
  const seconds = Math.max(0, Math.ceil((session.active.deadline - Date.now()) / 1000));
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const label = `남은 시간 ${time}`;
  if (clock.textContent !== label) clock.textContent = label;
  clock.classList.toggle("low", seconds <= 15);
}

function tick() {
  if (document.hidden) return;
  const before = session.index;
  const now = Date.now();
  if (due(session, now)) {
    if (session.index === before && session.active.feedbackUntil <= now) due(session, now);
    save();
    render(session.index === before ? "outcome" : "screen-title");
  } else updateClock();
}

main.addEventListener("input", event => {
  if (event.target.form?.id !== "step-form") return;
  const { name, value, type, checked } = event.target;
  session.active.draft[name] = type === "checkbox" ? checked : value;
  if (name === "answer") {
    event.target.removeAttribute("aria-invalid");
    document.getElementById("answer-error").hidden = true;
  }
  save();
});

function restoreForm() {
  const form = document.getElementById("step-form");
  if (!form) return;
  for (const [name, value] of Object.entries(session.active.draft)) {
    for (const input of form.querySelectorAll(`[name="${name}"]`)) {
      if (input.type === "radio") input.checked = input.value === value;
      else if (input.type === "checkbox") input.checked = value;
      else input.value = value;
    }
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
  if (target.id !== "step-form" || !target.reportValidity()) return;
  const step = current();
  const active = session.active;
  const now = Date.now();
  if (active.deadline && !active.locked && now >= active.deadline) {
    tick();
    return;
  }
  let focus = "screen-title";
  const values = Object.fromEntries(new FormData(target));
  const answer = target.elements.answer;
  const needsNumber = step.kind === "learn" || step.kind === "practice";
  if (answer && (needsNumber || answer.value.trim()) && parseAnswer(answer.value) === null) {
    const error = document.getElementById("answer-error");
    error.hidden = false;
    error.textContent = "답에는 단위를 빼고 숫자만 입력해 주세요.";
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
    active.draft = values;
    lockExam(active, "submitted", now);
    focus = "outcome";
  } else if (step.kind === "practice" && !active.practiceChecked) {
    active.draft = values;
    active.practiceChecked = true;
    focus = "outcome";
  } else {
    if (step.kind === "practice") advance(session, active.draft, now);
    else if (step.kind === "baseline") advance(session, { ...values, elapsedMs: now - active.startedAt }, now);
    else {
      const numeric = ["baselineEstimate", "preEstimate", "postEstimate", "efficacyPre", "efficacyPost", "usefulness", "reviewChoice"];
      if (numeric.includes(step.kind)) {
        for (const [name, value] of Object.entries(values)) {
          if (name !== "area" && name !== "comment") values[name] = Number(value);
        }
      }
      advance(session, values, now);
    }
  }
  save();
  render(focus);
});

main.addEventListener("click", event => {
  if (event.target.id === "restart") {
    session = createSession(condition, Date.now());
    save();
    render();
  }
  if (event.target.id === "download") {
    const url = URL.createObjectURL(new Blob([JSON.stringify(session, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${VERSION}-${session.id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
});

window.addEventListener("pageshow", tick);
document.addEventListener("visibilitychange", tick);
render(null);
restoreForm();
tick();
window.setInterval(tick, 250);
