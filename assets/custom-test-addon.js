(function () {
  "use strict";

  const ADDON_ASSETS_BASE = (document.currentScript && document.currentScript.src)
    ? document.currentScript.src.replace(/\/custom-test-addon\.js(\?.*)?$/i, "")
    : "../assets";
  const MINUTES_PER_Q = 1.5;
  let NORMALIZED_QUESTIONS = [];
  let SECTIONS = [];
  let customState = null;
  let timerId = null;
  let isPaused = false;

  function esc(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function stripHtml(html) {
    if (!html) return "";
    const d = document.createElement("div");
    d.innerHTML = String(html);
    return (d.textContent || d.innerText || "").trim();
  }

  function normalizeOptions(opts) {
    const out = {};
    const letters = ["A", "B", "C", "D", "E", "F", "G", "H", "I"];
    if (!opts) return out;
    if (Array.isArray(opts)) {
      opts.forEach((item, idx) => {
        if (item && typeof item === "object" && "letter" in item) {
          out[String(item.letter).trim().toUpperCase()] = String(item.text || "");
        } else {
          out[letters[idx] || String(idx + 1)] = String(item || "");
        }
      });
    } else if (typeof opts === "object") {
      Object.keys(opts).forEach(k => {
        out[String(k).trim().toUpperCase()] = String(opts[k] || "");
      });
    }
    return out;
  }

  function normalizeAnswerList(rawAns, ansMode) {
    if (ansMode === "cancelled") return { list: [], mode: "cancelled" };
    if (Array.isArray(rawAns)) {
      const list = rawAns.map(x => String(x).trim().toUpperCase()).filter(Boolean);
      return { list, mode: ansMode || (list.length > 1 ? "multi" : "single") };
    }
    if (!rawAns) return { list: [], mode: "none" };
    const s = String(rawAns).trim().toUpperCase();
    if (s === "*" || s.includes("CANCEL") || s.includes("DELET")) {
      return { list: [], mode: "cancelled" };
    }
    const list = s.split(/[,\s/]+/).map(x => x.trim()).filter(x => /^[A-I]$/.test(x));
    return { list, mode: ansMode || (list.length > 1 ? "multi" : "single") };
  }

  function extractQuestions() {
    const payload = window.__PORTAL_DATA__;
    if (!payload) return [];
    const kind = payload.kind;
    const raw = payload.data;
    const out = [];
    let uid = 1;

    if (kind === "QUIZ_DATA" && Array.isArray(raw)) {
      raw.forEach(q => {
        const ansInfo = normalizeAnswerList(
          q.correctAnswers || q.correctAnswer,
          q.ansMode
        );
        const isMultiCheck = ansInfo.mode === "multi" && ansInfo.list.length > 1;
        out.push({
          uid: uid++,
          section: q.topic ? `${q.section} — ${q.topic}` : (q.section || "General"),
          group: q.section || "General",
          passage: q.passage || "",
          question: q.question || "",
          options: normalizeOptions(q.options),
          correctList: ansInfo.list,
          ansMode: isMultiCheck ? "multi" : (ansInfo.mode === "any_of" ? "any_of" : (ansInfo.mode === "cancelled" ? "cancelled" : "single")),
          explanation: q.explanation || "",
          isPrompt: false
        });
      });
    } else if (kind === "RAW_QUESTIONS" && Array.isArray(raw)) {
      raw.forEach(q => {
        if (q.type && q.type !== "mcq" && !q.options) return;
        const ansInfo = normalizeAnswerList(q.answer || q.correctAnswer, null);
        const sec = q.chapter_title || q.section_title || (q.chapter ? `Chapter ${q.chapter}` : (q.section ? `Section ${q.section}` : "General"));
        out.push({
          uid: uid++,
          section: sec,
          group: sec,
          passage: q.passage || "",
          question: q.question || "",
          options: normalizeOptions(q.options),
          correctList: ansInfo.list,
          ansMode: ansInfo.list.length > 1 ? "multi" : "single",
          explanation: q.explanation || "",
          isPrompt: false
        });
      });
    } else if (kind === "quizData" && Array.isArray(raw)) {
      raw.forEach(q => {
        const ansInfo = normalizeAnswerList(q.correctAnswer || q.answer, null);
        const sec = q.test ? `Test ${q.test}` : "Practice Test";
        out.push({
          uid: uid++,
          section: sec,
          group: sec,
          passage: q.passage || "",
          question: q.question || stripHtml(q.formatted_html),
          options: normalizeOptions(q.options),
          correctList: ansInfo.list,
          ansMode: ansInfo.list.length > 1 ? "multi" : "single",
          explanation: stripHtml(q.explanation || ""),
          isPrompt: false
        });
      });
    } else if (kind === "VISION_DATA" && raw && Array.isArray(raw.tests)) {
      raw.tests.forEach(t => {
        const sec = t.title || `Test ${t.code || ""}`;
        (t.questions || []).forEach(q => {
          const ansInfo = normalizeAnswerList(q.answer, null);
          out.push({
            uid: uid++,
            section: sec,
            group: sec,
            passage: q.passage || "",
            question: q.stem || q.question || "",
            options: normalizeOptions(q.options),
            correctList: ansInfo.list,
            ansMode: ansInfo.list.length > 1 ? "multi" : "single",
            explanation: q.explanation || "",
            isPrompt: false
          });
        });
      });
    } else if ((kind === "GRE_BOOK_DATA" || kind === "GRE_DUMMIES_DATA") && raw && Array.isArray(raw.chapters)) {
      raw.chapters.forEach(ch => {
        (ch.drills || []).forEach(d => {
          const sec = d.title ? `${ch.title} — ${d.title}` : ch.title;
          (d.questions || []).forEach(q => {
            const ansInfo = normalizeAnswerList(q.answer, null);
            const expectedMulti = Number(q.expected_multi || 1);
            out.push({
              uid: uid++,
              section: sec || "Chapter Drill",
              group: ch.title || "Chapter",
              passage: q.passage || "",
              question: q.stem || q.question || "",
              options: normalizeOptions(q.options),
              correctList: ansInfo.list,
              rawAnswer: q.answer || "",
              ansMode: expectedMulti > 1 || ansInfo.list.length > 1 ? "multi" : "single",
              explanation: q.explanation || "",
              isPrompt: false
            });
          });
        });
      });
    } else if (kind === "RAW_PROMPTS" && Array.isArray(raw)) {
      raw.forEach(p => {
        const sec = p.chapter_title || `Chapter ${p.chapter || 1}`;
        out.push({
          uid: uid++,
          section: sec,
          group: sec,
          passage: "",
          question: p.prompt || "",
          options: {},
          correctList: [],
          ansMode: "prompt",
          explanation: (p.models && p.models.length) ? p.models.join("\n\n---\n\n") : "Self-timed essay practice prompt. Write your response and review against the chapter rubric.",
          isPrompt: true
        });
      });
    }
    return out;
  }

  function injectPortalBar() {
    const meta = window.__PORTAL_META__ || {};
    const bar = document.createElement("div");
    bar.id = "sq-portal-bar";

    const pdfs = meta.sourcePdfs || [];
    let pdfHtml = "";
    if (pdfs.length === 1) {
      pdfHtml = `<a href="${esc(pdfs[0].href)}" download class="sq-nav-link" title="${esc(pdfs[0].name)}">&#128196; Source PDF</a>`;
    } else if (pdfs.length > 1) {
      const items = pdfs.map(p => `<a href="${esc(p.href)}" download class="sq-pdf-item">&#128196; ${esc(p.name)}</a>`).join("");
      pdfHtml = `
        <div class="sq-pdf-dropdown" id="sq-pdf-dd">
          <button type="button" class="sq-btn sq-btn-ghost" onclick="document.getElementById('sq-pdf-dd').classList.toggle('open')">
            &#128196; Source PDFs (${pdfs.length}) &#9662;
          </button>
          <div class="sq-pdf-menu">${items}</div>
        </div>
      `;
    }

    const customBtnHtml = meta.nativeCustom
      ? `<span style="color:#94a3b8;font-size:11px;">(Use header "+ Custom / Random Test")</span>`
      : `<button type="button" class="sq-btn sq-btn-primary" onclick="window.__SQ_OPEN_MODAL__()">+ Custom / Random Test (1.5m/Q)</button>`;

    bar.innerHTML = `
      <div class="sq-bar-inner">
        <div class="sq-bar-group">
          <span class="sq-brand">StudyQuotients</span>
          <a href="${esc(meta.homeUrl || '../index.html')}" class="sq-nav-link">&larr; Home</a>
          <a href="${esc(meta.sitemapUrl || '../sitemap.html')}" class="sq-nav-link">Site Map</a>
          <a href="${esc(meta.ncertUrl || '../ncert.html')}" class="sq-nav-link">NCERT Books</a>
        </div>
        <div class="sq-bar-group">
          ${pdfHtml}
          ${customBtnHtml}
        </div>
      </div>
    `;
    document.body.insertBefore(bar, document.body.firstChild);

    document.addEventListener("click", function (e) {
      const dd = document.getElementById("sq-pdf-dd");
      if (dd && !dd.contains(e.target)) dd.classList.remove("open");
    });
  }

  function injectModalAndRunner() {
    const meta = window.__PORTAL_META__ || {};
    if (meta.nativeCustom) return;

    const modal = document.createElement("div");
    modal.id = "sq-custom-modal";
    modal.className = "sq-hidden";
    modal.innerHTML = `
      <div class="sq-modal-card">
        <div class="sq-modal-hdr">
          <div>
            <div style="font-size:10px;font-weight:800;text-transform:uppercase;color:#0284c7;letter-spacing:0.05em;">Modified &amp; Random Test Generator</div>
            <h2 style="margin:2px 0 0;font-size:18px;font-weight:800;">${esc(meta.title || "Custom Test")}</h2>
            <p style="margin:2px 0 0;font-size:12px;opacity:0.75;">Change test time &amp; question count, or randomly sample questions at 1.5 minutes per question.</p>
          </div>
          <button type="button" class="sq-btn sq-btn-ghost" onclick="window.__SQ_CLOSE_MODAL__()">&#10005;</button>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <label style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;cursor:pointer;">
            <input id="sq-lock-ratio" type="checkbox" checked onchange="window.__SQ_ON_LOCK__()">
            <span>Auto-calculate at 1.5 min / question (Random Pace Mode)</span>
          </label>
          <span id="sq-pace-hint" style="font-size:11px;font-family:monospace;padding:2px 8px;border-radius:5px;background:#e0f2fe;color:#075985;font-weight:700;">1.50 min / question</span>
        </div>

        <div class="sq-grid-2" style="margin-bottom:14px;">
          <div class="sq-box">
            <div style="display:flex;justify-content:space-between;margin-bottom:6px;font-size:11px;font-weight:700;text-transform:uppercase;">
              <span>Test Time (Minutes)</span>
              <button type="button" onclick="window.__SQ_SYNC_TIME__()" style="background:none;border:none;color:#0284c7;font-weight:700;cursor:pointer;">= Q &times; 1.5</button>
            </div>
            <input id="sq-minutes" type="number" min="1" max="600" step="0.5" value="30" class="sq-input" oninput="window.__SQ_ON_MINS__()">
            <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:8px;">
              <button type="button" class="sq-preset-btn" onclick="window.__SQ_PRESET__(15)">15m (10Q)</button>
              <button type="button" class="sq-preset-btn" onclick="window.__SQ_PRESET__(30)">30m (20Q)</button>
              <button type="button" class="sq-preset-btn" onclick="window.__SQ_PRESET__(60)">60m (40Q)</button>
              <button type="button" class="sq-preset-btn" onclick="window.__SQ_PRESET__(90)">90m (60Q)</button>
            </div>
          </div>

          <div class="sq-box">
            <div style="display:flex;justify-content:space-between;margin-bottom:6px;font-size:11px;font-weight:700;text-transform:uppercase;">
              <span>Number of Questions</span>
              <button type="button" onclick="window.__SQ_SYNC_COUNT__()" style="background:none;border:none;color:#0284c7;font-weight:700;cursor:pointer;">= Time &divide; 1.5</button>
            </div>
            <input id="sq-qcount" type="number" min="1" value="20" class="sq-input" oninput="window.__SQ_ON_COUNT__()">
            <div id="sq-pool-info" style="margin-top:8px;font-size:11px;opacity:0.75;">Available: 0 questions</div>
          </div>
        </div>

        <div class="sq-grid-2" style="margin-bottom:14px;">
          <div>
            <label style="display:block;font-size:11px;font-weight:700;margin-bottom:4px;">Section / Chapter Filter</label>
            <select id="sq-section-select" class="sq-input" onchange="window.__SQ_UPDATE_POOL__()"></select>
          </div>
          <div>
            <label style="display:block;font-size:11px;font-weight:700;margin-bottom:4px;">Question Selection</label>
            <select id="sq-order-select" class="sq-input">
              <option value="random">Randomly Sampled (Shuffled)</option>
              <option value="sequential">Original Order</option>
            </select>
          </div>
        </div>

        <div class="sq-grid-2" style="margin-bottom:14px;">
          <label class="sq-box" style="display:flex;gap:8px;align-items:flex-start;cursor:pointer;">
            <input type="radio" name="sq-grade-mode" value="exam" checked>
            <span>
              <strong style="display:block;font-size:12px;">Timed Exam Mode</strong>
              <span style="font-size:11px;opacity:0.75;">Grade &amp; reveal explanations on Submit or when time ends.</span>
            </span>
          </label>
          <label class="sq-box" style="display:flex;gap:8px;align-items:flex-start;cursor:pointer;">
            <input type="radio" name="sq-grade-mode" value="instant">
            <span>
              <strong style="display:block;font-size:12px;">Instant Feedback Mode</strong>
              <span style="font-size:11px;opacity:0.75;">Grade immediately on each answer while countdown runs.</span>
            </span>
          </label>
        </div>

        <div id="sq-modal-err" style="display:none;padding:8px 12px;border-radius:6px;background:#ffe4e6;color:#9f1239;font-size:12px;font-weight:600;margin-bottom:12px;"></div>

        <div style="display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;padding-top:10px;border-top:1px solid #e2e8f0;">
          <button id="sq-update-time-btn" type="button" class="sq-btn sq-btn-ghost" style="display:none;margin-right:auto;" onclick="window.__SQ_UPDATE_TIME_ONLY__()">Update Time on Active Test</button>
          <button type="button" class="sq-btn sq-btn-ghost" onclick="window.__SQ_CLOSE_MODAL__()">Cancel</button>
          <button type="button" class="sq-btn sq-btn-emerald" onclick="window.__SQ_RANDOM_15__()">Random @ 1.5m/Q</button>
          <button type="button" class="sq-btn sq-btn-primary" onclick="window.__SQ_START_TEST__()">Start Custom Test</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const runner = document.createElement("div");
    runner.id = "sq-custom-runner";
    runner.className = "sq-hidden";
    runner.innerHTML = `
      <div class="sq-runner-hdr">
        <div class="sq-runner-hdr-inner">
          <div>
            <div id="sq-run-title" style="font-size:15px;font-weight:800;">Custom Test</div>
            <div id="sq-run-sub" style="font-size:11px;opacity:0.75;"></div>
          </div>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
            <div id="sq-timer-pill" class="sq-timer-pill">
              <span id="sq-timer-text">30:00</span>
              <button type="button" id="sq-pause-btn" class="sq-preset-btn" onclick="window.__SQ_TOGGLE_PAUSE__()">Pause</button>
            </div>
            <span id="sq-stats-text" style="font-size:12px;font-weight:700;padding:4px 10px;border-radius:6px;background:#f1f5f9;color:#0f172a;border:1px solid #cbd5e1;">0/0</span>
            <button type="button" id="sq-submit-btn" class="sq-btn sq-btn-emerald" onclick="window.__SQ_SUBMIT__(false)">Submit &amp; Grade</button>
            <button type="button" class="sq-btn sq-btn-ghost" onclick="window.__SQ_OPEN_MODAL__()">Modify Test</button>
            <button type="button" class="sq-btn sq-btn-danger" onclick="window.__SQ_EXIT_RUNNER__()">Exit to Normal Test</button>
          </div>
        </div>
      </div>
      <div class="sq-runner-body">
        <aside>
          <div class="sq-panel" style="position:sticky;top:74px;">
            <div style="font-size:11px;font-weight:800;text-transform:uppercase;opacity:0.7;margin-bottom:8px;">Question Navigator</div>
            <div id="sq-qgrid" class="sq-qgrid"></div>
            <div style="margin-top:14px;display:flex;flex-direction:column;gap:6px;">
              <button type="button" class="sq-btn sq-btn-primary" onclick="window.__SQ_REGEN__()">New Random Set</button>
              <button type="button" class="sq-btn sq-btn-ghost" onclick="window.__SQ_EXIT_RUNNER__()">Return to Normal Mode</button>
            </div>
          </div>
        </aside>
        <main>
          <div id="sq-summary-box" class="sq-panel" style="display:none;margin-bottom:16px;border-color:#10b981;"></div>
          <div id="sq-qcards" style="display:flex;flex-direction:column;gap:16px;"></div>
        </main>
      </div>
    `;
    document.body.appendChild(runner);
  }

  function getPool() {
    const sel = document.getElementById("sq-section-select");
    const val = sel ? sel.value : "__ALL__";
    if (val === "__ALL__") return NORMALIZED_QUESTIONS;
    return NORMALIZED_QUESTIONS.filter(q => q.group === val || q.section === val);
  }

  function populateSectionSelect() {
    const sel = document.getElementById("sq-section-select");
    if (!sel || sel.options.length > 0) return;
    const allOpt = document.createElement("option");
    allOpt.value = "__ALL__";
    allOpt.textContent = `All Sections (${NORMALIZED_QUESTIONS.length} Questions)`;
    sel.appendChild(allOpt);
    SECTIONS.forEach(s => {
      const cnt = NORMALIZED_QUESTIONS.filter(q => q.group === s || q.section === s).length;
      const opt = document.createElement("option");
      opt.value = s;
      opt.textContent = `${s} (${cnt})`;
      sel.appendChild(opt);
    });
  }

  function updatePoolInfo() {
    const pool = getPool();
    const info = document.getElementById("sq-pool-info");
    if (info) info.textContent = `Available in selected scope: ${pool.length} questions`;
    const qInp = document.getElementById("sq-qcount");
    if (qInp && pool.length > 0) qInp.max = String(pool.length);
  }

  function updatePaceHint() {
    const m = parseFloat(document.getElementById("sq-minutes").value);
    const c = parseInt(document.getElementById("sq-qcount").value, 10);
    const el = document.getElementById("sq-pace-hint");
    if (!el) return;
    if (isFinite(m) && m > 0 && isFinite(c) && c > 0) {
      el.textContent = `${(m / c).toFixed(2)} min / question`;
    } else {
      el.textContent = "1.50 min / question";
    }
  }

  function syncCountFromTime() {
    const m = parseFloat(document.getElementById("sq-minutes").value);
    if (!isFinite(m) || m <= 0) return;
    const poolLen = getPool().length || 1;
    document.getElementById("sq-qcount").value = String(Math.max(1, Math.min(poolLen, Math.floor(m / MINUTES_PER_Q))));
    updatePaceHint();
  }

  function syncTimeFromCount() {
    const c = parseInt(document.getElementById("sq-qcount").value, 10);
    if (!isFinite(c) || c <= 0) return;
    document.getElementById("sq-minutes").value = String(Math.round(c * MINUTES_PER_Q * 10) / 10);
    updatePaceHint();
  }

  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = copy[i]; copy[i] = copy[j]; copy[j] = t;
    }
    return copy;
  }

  function formatClock(s) {
    const sec = Math.max(0, Math.floor(s));
    const mm = String(Math.floor(sec / 60)).padStart(2, "0");
    const ss = String(sec % 60).padStart(2, "0");
    return `${mm}:${ss}`;
  }

  function updateRunnerTimerUI() {
    if (!customState) return;
    const txt = document.getElementById("sq-timer-text");
    const pill = document.getElementById("sq-timer-pill");
    if (txt) txt.textContent = formatClock(customState.remainingSeconds);
    if (pill) {
      pill.classList.remove("sq-warn", "sq-danger");
      if (customState.remainingSeconds <= 60 || customState.remainingSeconds <= customState.totalSeconds * 0.1) {
        pill.classList.add("sq-danger");
      } else if (customState.remainingSeconds <= customState.totalSeconds * 0.25) {
        pill.classList.add("sq-warn");
      }
    }
  }

  function startRunnerTimer() {
    if (timerId) clearInterval(timerId);
    isPaused = false;
    const pbtn = document.getElementById("sq-pause-btn");
    if (pbtn) pbtn.textContent = "Pause";
    updateRunnerTimerUI();
    timerId = setInterval(() => {
      if (!customState || customState.submitted || isPaused) return;
      if (customState.remainingSeconds > 0) {
        customState.remainingSeconds--;
        updateRunnerTimerUI();
        if (customState.remainingSeconds === 0) {
          submitCustom(true);
        }
      }
    }, 1000);
  }

  function evaluateQuestion(q, pickedList) {
    if (q.ansMode === "cancelled" || q.isPrompt) return true;
    if (!pickedList || pickedList.length === 0) return false;
    if (q.ansMode === "any_of") {
      return q.correctList.includes(pickedList[0]);
    }
    if (q.ansMode === "multi") {
      return pickedList.length === q.correctList.length && pickedList.every(k => q.correctList.includes(k));
    }
    return q.correctList.includes(pickedList[0]);
  }

  function renderRunner() {
    if (!customState) return;
    const isExamPending = customState.gradingMode === "exam" && !customState.submitted;
    const total = customState.questions.length;
    const ansKeys = Object.keys(customState.answers);
    let correctCount = 0;
    if (!isExamPending) {
      ansKeys.forEach(uid => { if (customState.answers[uid].isCorrect) correctCount++; });
    }
    document.getElementById("sq-run-title").textContent = `${(window.__PORTAL_META__ || {}).title || "Custom Test"} — Custom Mode`;
    document.getElementById("sq-run-sub").textContent = `${total} Questions • ${customState.minutes} min (${(customState.minutes / total).toFixed(2)} min/Q) • ${customState.gradingMode === "exam" ? "Timed Exam" : "Instant Feedback"}`;
    document.getElementById("sq-stats-text").textContent = isExamPending
      ? `${ansKeys.length}/${total} Attempted`
      : `${ansKeys.length}/${total} • Score: ${correctCount}`;
    document.getElementById("sq-submit-btn").style.display = customState.submitted ? "none" : "inline-block";

    const grid = document.getElementById("sq-qgrid");
    grid.innerHTML = "";
    const cards = document.getElementById("sq-qcards");
    cards.innerHTML = "";

    customState.questions.forEach((q, idx) => {
      const qNo = idx + 1;
      const ans = customState.answers[q.uid];

      const gBtn = document.createElement("a");
      gBtn.href = `#sq-q-${q.uid}`;
      gBtn.textContent = String(qNo);
      let gCls = "sq-qgrid-btn";
      if (ans) {
        if (isExamPending || q.isPrompt || q.ansMode === "cancelled") gCls += " sq-g-selected";
        else gCls += ans.isCorrect ? " sq-g-correct" : " sq-g-wrong";
      }
      gBtn.className = gCls;
      grid.appendChild(gBtn);

      const card = document.createElement("div");
      card.id = `sq-q-${q.uid}`;
      card.className = "sq-panel";

      const showOutcome = Boolean(ans) && !isExamPending;
      const optKeys = Object.keys(q.options || {});
      const isMulti = q.ansMode === "multi" && q.correctList.length > 1;
      const pendingMulti = customState.pendingMulti[q.uid] || [];

      let optsHtml = "";
      if (q.isPrompt) {
        optsHtml = `
          <textarea class="sq-input" rows="5" placeholder="Draft your timed essay response here..."></textarea>
          ${!ans && !customState.submitted ? `<div style="margin-top:8px;"><button type="button" class="sq-btn sq-btn-primary" onclick="window.__SQ_MARK_PROMPT__(${q.uid})">Complete &amp; View Rubric / Models</button></div>` : ""}
        `;
      } else if (optKeys.length === 0) {
        optsHtml = `
          <div style="font-size:12px;opacity:0.8;margin-bottom:8px;">Free-response / Numeric Entry question (Answer: ${showOutcome ? esc(q.rawAnswer || "See explanation") : "Hidden"})</div>
          ${!ans && !customState.submitted ? `<button type="button" class="sq-btn sq-btn-primary" onclick="window.__SQ_MARK_PROMPT__(${q.uid})">Reveal Answer &amp; Explanation</button>` : ""}
        `;
      } else {
        optsHtml = optKeys.map(k => {
          let cls = "sq-opt-btn";
          if (isExamPending) {
            const picks = ans ? ans.selectedList : [];
            if (picks.includes(k)) cls += " sq-opt-picked";
          } else if (showOutcome) {
            const picks = ans.selectedList || [];
            if (q.correctList.includes(k)) cls += " sq-opt-correct";
            else if (picks.includes(k)) cls += " sq-opt-wrong";
          } else if (isMulti && pendingMulti.includes(k)) {
            cls += " sq-opt-picked";
          }
          const dis = (showOutcome || customState.submitted) ? "disabled" : "";
          return `
            <button type="button" ${dis} class="${cls}" onclick="window.__SQ_PICK__(${q.uid}, '${k}')">
              <span class="sq-opt-key">${esc(k)}</span>
              <span style="white-space:pre-line;">${esc(q.options[k])}</span>
            </button>
          `;
        }).join("");

        if (isMulti && !isExamPending && !showOutcome && !customState.submitted) {
          const ready = pendingMulti.length === q.correctList.length;
          optsHtml += `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;">
              <span style="font-size:11px;opacity:0.75;">Select ${q.correctList.length} choices (${pendingMulti.length} selected)</span>
              <button type="button" ${ready ? "" : "disabled"} class="sq-btn ${ready ? "sq-btn-primary" : "sq-btn-ghost"}" onclick="window.__SQ_CONFIRM_MULTI__(${q.uid})">Confirm Answer</button>
            </div>
          `;
        }
      }

      const passageHtml = q.passage
        ? `<div style="margin-bottom:12px;padding:10px 12px;border-radius:8px;background:rgba(148,163,184,0.12);font-size:12.5px;line-height:1.55;max-height:220px;overflow-y:auto;white-space:pre-line;">${esc(q.passage)}</div>`
        : "";

      const statusBadge = showOutcome
        ? `<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:5px;background:${ans.isCorrect ? "#d1fae5;color:#065f46" : "#ffedd5;color:#9a3412"};">${q.isPrompt ? "Completed" : (ans.isCorrect ? "Correct (+1)" : "Incorrect (0)")}</span>`
        : (isExamPending && ans ? `<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:5px;background:#e0f2fe;color:#075985;">Selected: ${esc(ans.selectedList.join(", "))}</span>` : "");

      const expHtml = showOutcome
        ? `<div class="sq-exp-box"><strong>Answer (${esc(q.correctList.join(", ") || q.rawAnswer || "Note")}):</strong><div style="margin-top:4px;white-space:pre-line;">${esc(q.explanation)}</div></div>`
        : "";

      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <span style="font-size:11px;font-weight:800;color:#0284c7;text-transform:uppercase;">Question ${qNo} &bull; ${esc(q.section)}</span>
          ${statusBadge}
        </div>
        ${passageHtml}
        <div style="font-size:14.5px;font-weight:600;line-height:1.5;margin-bottom:12px;white-space:pre-line;">${esc(q.question)}</div>
        <div>${optsHtml}</div>
        ${expHtml}
      `;
      cards.appendChild(card);
    });
  }

  function submitCustom(isTimeout) {
    if (!customState || customState.submitted) return;
    customState.submitted = true;
    isPaused = true;

    let correct = 0, wrong = 0, attempted = 0;
    customState.questions.forEach(q => {
      const ans = customState.answers[q.uid];
      if (!ans) return;
      attempted++;
      const ok = evaluateQuestion(q, ans.selectedList);
      ans.isCorrect = ok;
      if (ok) correct++; else wrong++;
    });

    const total = customState.questions.length;
    const unattempted = total - attempted;
    const acc = attempted > 0 ? Math.round((correct / attempted) * 100) : 0;
    const used = customState.totalSeconds - customState.remainingSeconds;

    const sum = document.getElementById("sq-summary-box");
    sum.style.display = "block";
    sum.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div>
          <span style="font-size:10px;font-weight:800;text-transform:uppercase;padding:2px 8px;border-radius:4px;background:${isTimeout ? "#fef3c7;color:#92400e" : "#d1fae5;color:#065f46"};">
            ${isTimeout ? "Time's Up — Auto Submitted" : "Test Completed"}
          </span>
          <h3 style="margin:6px 0 0;font-size:16px;font-weight:800;">Custom Test Results</h3>
        </div>
        <div style="font-size:12px;font-family:monospace;">Time Used: <strong>${formatClock(used)}</strong> / ${formatClock(customState.totalSeconds)}</div>
      </div>
      <div class="sq-summary-grid">
        <div class="sq-stat-tile"><div style="font-size:11px;opacity:0.7;">Score</div><div style="font-size:18px;font-weight:900;color:#059669;">${correct} / ${total}</div></div>
        <div class="sq-stat-tile"><div style="font-size:11px;opacity:0.7;">Incorrect</div><div style="font-size:18px;font-weight:900;color:#ea580c;">${wrong}</div></div>
        <div class="sq-stat-tile"><div style="font-size:11px;opacity:0.7;">Unattempted</div><div style="font-size:18px;font-weight:900;">${unattempted}</div></div>
        <div class="sq-stat-tile"><div style="font-size:11px;opacity:0.7;">Accuracy</div><div style="font-size:18px;font-weight:900;color:#0284c7;">${acc}%</div></div>
      </div>
    `;
    renderRunner();
    const runnerEl = document.getElementById("sq-custom-runner");
    if (runnerEl && runnerEl.scrollTo) runnerEl.scrollTo({ top: 0, behavior: "smooth" });
  }

  function launchTest() {
    const mins = parseFloat(document.getElementById("sq-minutes").value);
    const reqCount = parseInt(document.getElementById("sq-qcount").value, 10);
    const pool = getPool();
    const err = document.getElementById("sq-modal-err");

    if (!isFinite(mins) || mins <= 0 || !isFinite(reqCount) || reqCount <= 0 || pool.length === 0) {
      err.textContent = "Please enter valid time (>0), question count (>=1), and a non-empty question pool.";
      err.style.display = "block";
      return;
    }
    err.style.display = "none";

    const count = Math.min(reqCount, pool.length);
    const order = document.getElementById("sq-order-select").value;
    const picked = order === "random" ? shuffle(pool).slice(0, count) : pool.slice(0, count);
    const gradeEl = document.querySelector('input[name="sq-grade-mode"]:checked');
    const gradeMode = gradeEl ? gradeEl.value : "exam";
    const totalSecs = Math.max(1, Math.round(mins * 60));

    customState = {
      questions: picked,
      minutes: mins,
      totalSeconds: totalSecs,
      remainingSeconds: totalSecs,
      gradingMode: gradeMode,
      submitted: false,
      answers: {},
      pendingMulti: {}
    };

    document.getElementById("sq-custom-modal").classList.add("sq-hidden");
    document.getElementById("sq-custom-runner").classList.remove("sq-hidden");
    document.getElementById("sq-summary-box").style.display = "none";
    renderRunner();
    startRunnerTimer();
  }

  // Expose handlers
  window.__SQ_OPEN_MODAL__ = function () {
    populateSectionSelect();
    updatePoolInfo();
    const updBtn = document.getElementById("sq-update-time-btn");
    if (updBtn) updBtn.style.display = customState ? "inline-block" : "none";
    if (customState) {
      document.getElementById("sq-minutes").value = String(customState.minutes);
      document.getElementById("sq-qcount").value = String(customState.questions.length);
    }
    updatePaceHint();
    document.getElementById("sq-custom-modal").classList.remove("sq-hidden");
  };
  window.__SQ_CLOSE_MODAL__ = function () {
    document.getElementById("sq-custom-modal").classList.add("sq-hidden");
  };
  window.__SQ_ON_LOCK__ = function () {
    if (document.getElementById("sq-lock-ratio").checked) syncCountFromTime();
    updatePaceHint();
  };
  window.__SQ_ON_MINS__ = function () {
    if (document.getElementById("sq-lock-ratio").checked) syncCountFromTime();
    updatePaceHint();
  };
  window.__SQ_ON_COUNT__ = function () {
    if (document.getElementById("sq-lock-ratio").checked) syncTimeFromCount();
    updatePaceHint();
  };
  window.__SQ_PRESET__ = function (m) {
    document.getElementById("sq-minutes").value = String(m);
    syncCountFromTime();
  };
  window.__SQ_SYNC_COUNT__ = syncCountFromTime;
  window.__SQ_SYNC_TIME__ = syncTimeFromCount;
  window.__SQ_UPDATE_POOL__ = updatePoolInfo;
  window.__SQ_RANDOM_15__ = function () {
    document.getElementById("sq-lock-ratio").checked = true;
    document.getElementById("sq-order-select").value = "random";
    syncCountFromTime();
    launchTest();
  };
  window.__SQ_START_TEST__ = launchTest;
  window.__SQ_UPDATE_TIME_ONLY__ = function () {
    if (!customState) return;
    const mins = parseFloat(document.getElementById("sq-minutes").value);
    if (!isFinite(mins) || mins <= 0) return;
    const newTot = Math.max(1, Math.round(mins * 60));
    const elapsed = Math.max(0, customState.totalSeconds - customState.remainingSeconds);
    customState.minutes = mins;
    customState.totalSeconds = newTot;
    customState.remainingSeconds = Math.max(1, newTot - elapsed);
    customState.submitted = false;
    isPaused = false;
    document.getElementById("sq-custom-modal").classList.add("sq-hidden");
    renderRunner();
    updateRunnerTimerUI();
  };
  window.__SQ_TOGGLE_PAUSE__ = function () {
    isPaused = !isPaused;
    document.getElementById("sq-pause-btn").textContent = isPaused ? "Resume" : "Pause";
  };
  window.__SQ_PICK__ = function (uid, key) {
    if (!customState || customState.submitted) return;
    const q = customState.questions.find(item => item.uid === uid);
    if (!q) return;
    const isExam = customState.gradingMode === "exam";
    const isMulti = q.ansMode === "multi" && q.correctList.length > 1;

    if (isExam) {
      const cur = customState.answers[uid] ? customState.answers[uid].selectedList.slice() : [];
      if (isMulti) {
        const i = cur.indexOf(key);
        if (i >= 0) cur.splice(i, 1);
        else {
          if (cur.length >= q.correctList.length) cur.shift();
          cur.push(key);
        }
        if (cur.length === 0) delete customState.answers[uid];
        else customState.answers[uid] = { selectedList: cur };
      } else {
        if (cur[0] === key) delete customState.answers[uid];
        else customState.answers[uid] = { selectedList: [key] };
      }
      renderRunner();
      return;
    }

    if (customState.answers[uid]) return;
    if (isMulti) {
      const pm = customState.pendingMulti[uid] || [];
      const i = pm.indexOf(key);
      if (i >= 0) pm.splice(i, 1);
      else {
        if (pm.length >= q.correctList.length) pm.shift();
        pm.push(key);
      }
      customState.pendingMulti[uid] = pm;
      renderRunner();
    } else {
      customState.answers[uid] = {
        selectedList: [key],
        isCorrect: evaluateQuestion(q, [key])
      };
      renderRunner();
    }
  };
  window.__SQ_CONFIRM_MULTI__ = function (uid) {
    if (!customState || customState.submitted) return;
    const q = customState.questions.find(item => item.uid === uid);
    const pm = customState.pendingMulti[uid] || [];
    if (!q || pm.length !== q.correctList.length) return;
    customState.answers[uid] = {
      selectedList: pm.slice(),
      isCorrect: evaluateQuestion(q, pm)
    };
    delete customState.pendingMulti[uid];
    renderRunner();
  };
  window.__SQ_MARK_PROMPT__ = function (uid) {
    if (!customState || customState.submitted) return;
    customState.answers[uid] = { selectedList: ["DONE"], isCorrect: true };
    renderRunner();
  };
  window.__SQ_SUBMIT__ = submitCustom;
  window.__SQ_REGEN__ = function () {
    document.getElementById("sq-order-select").value = "random";
    launchTest();
  };
  window.__SQ_EXIT_RUNNER__ = function () {
    if (timerId) clearInterval(timerId);
    customState = null;
    document.getElementById("sq-custom-runner").classList.add("sq-hidden");
  };

  function boot() {
    NORMALIZED_QUESTIONS = extractQuestions();
    const seen = new Set();
    NORMALIZED_QUESTIONS.forEach(q => {
      if (!seen.has(q.group)) {
        seen.add(q.group);
        SECTIONS.push(q.group);
      }
    });
    injectPortalBar();
    injectModalAndRunner();
    if (!window.__SQ_AUTH_LOADED__) {
      const authScript = document.createElement("script");
      authScript.src = ADDON_ASSETS_BASE + "/auth.js";
      document.body.appendChild(authScript);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
