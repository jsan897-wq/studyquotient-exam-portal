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
  let sqTracker = null;
  let sqStopwatchId = null;
  let sqNativeKeys = new Set();
  let sqPendingAuthSave = false;
  let sqIsRestoring = false;
  let sqLastFocusedCardKey = null;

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
    const payload = window.__PORTAL_DATA__ || (typeof QUIZ_DATA !== "undefined" && Array.isArray(QUIZ_DATA) ? { kind: "QUIZ_DATA", data: QUIZ_DATA } : null);
    if (!payload) return [];
    const kind = payload.kind;
    const raw = payload.data;
    const out = [];
    let uid = 1;

    if (kind === "QUIZ_DATA" && Array.isArray(raw)) {
      raw.forEach((q, idx) => {
        const ansInfo = normalizeAnswerList(
          q.correctAnswers || q.correctAnswer,
          q.ansMode
        );
        const isMultiCheck = ansInfo.mode === "multi" && ansInfo.list.length > 1;
        const rawId = q.id !== undefined && q.id !== null ? q.id : uid;
        out.push({
          uid: uid++,
          rawId: String(rawId),
          qNum: Number(q.qnum || q.number || (idx + 1)),
          section: q.topic ? `${q.section} — ${q.topic}` : (q.section || "General"),
          group: q.section || "General",
          yearSection: q.section || "",
          topicSection: q.topic || "",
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
      raw.forEach((q, idx) => {
        if (q.type && q.type !== "mcq" && !q.options) return;
        const ansInfo = normalizeAnswerList(q.answer || q.correctAnswer, null);
        const sec = q.chapter_title || q.section_title || (q.chapter ? `Chapter ${q.chapter}` : (q.section ? `Section ${q.section}` : "General"));
        const rawId = q.id !== undefined && q.id !== null ? q.id : uid;
        out.push({
          uid: uid++,
          rawId: String(rawId),
          qNum: Number(q.qnum || q.number || q.id || (idx + 1)),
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
      raw.forEach((q, idx) => {
        const ansInfo = normalizeAnswerList(q.correctAnswer || q.answer, null);
        const sec = q.test ? `Test ${q.test}` : "Practice Test";
        const rawId = q.number !== undefined && q.number !== null ? q.number : (q.id !== undefined ? q.id : uid);
        out.push({
          uid: uid++,
          rawId: String(rawId),
          qNum: Number(q.number || q.id || (idx + 1)),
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
      raw.tests.forEach((t, ti) => {
        const sec = t.title || `Test ${t.code || ""}`;
        (t.questions || []).forEach((q, qi) => {
          const ansInfo = normalizeAnswerList(q.answer, null);
          out.push({
            uid: uid++,
            rawId: `v:${ti}:${qi}`,
            qNum: Number(q.qnum || (qi + 1)),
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
      raw.chapters.forEach((ch, ci) => {
        (ch.drills || []).forEach((d, di) => {
          const sec = d.title ? `${ch.title} — ${d.title}` : ch.title;
          (d.questions || []).forEach((q, qi) => {
            const ansInfo = normalizeAnswerList(q.answer, null);
            const expectedMulti = Number(q.expected_multi || 1);
            out.push({
              uid: uid++,
              rawId: `g:${ci}:${di}:${qi}`,
              qNum: Number(q.qnum || (qi + 1)),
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
      raw.forEach((p, idx) => {
        const sec = p.chapter_title || `Chapter ${p.chapter || 1}`;
        const rawId = p.id !== undefined && p.id !== null ? p.id : uid;
        out.push({
          uid: uid++,
          rawId: String(rawId),
          qNum: Number(p.id || (idx + 1)),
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

      const cKey = "c:" + q.uid;
      const cTimeRec = sqTracker && sqTracker.questionTimes ? sqTracker.questionTimes[cKey] : null;
      const cIsBm = sqTracker && sqTracker.lastAttempted && sqTracker.lastAttempted.mode === "custom" && sqTracker.lastAttempted.qKey === cKey;
      const cTimeBadge = cTimeRec ? `<span class="sq-q-time-badge" title="Time taken on this question">&#9201; ${esc(formatDurationShort(cTimeRec.seconds))}</span>` : "";
      const cBmBtn = `<button type="button" class="sq-q-bm-btn ${cIsBm ? "active" : ""}" onclick="window.__SQ_BOOKMARK_CUSTOM__(${q.uid}, ${qNo})">${cIsBm ? "&#128278; Bookmarked" : "&#128278; Bookmark"}</button>`;

      const expHtml = showOutcome
        ? `<div class="sq-exp-box"><strong>Answer (${esc(q.correctList.join(", ") || q.rawAnswer || "Note")}):</strong><div style="margin-top:4px;white-space:pre-line;">${esc(q.explanation)}</div></div>`
        : "";

      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
          <span style="font-size:11px;font-weight:800;color:#0284c7;text-transform:uppercase;">Question ${qNo} &bull; ${esc(q.section)}</span>
          <span class="sq-card-tools">${cTimeBadge}${cBmBtn}${statusBadge}</span>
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

    const runner = document.getElementById("sq-custom-runner");
    if (runner) runner.style.paddingTop = "";
    const sum = document.getElementById("sq-summary-box");
    const pace = computePaceStats(sqTracker ? sqTracker.questionTimes : {});
    const paceSummaryHtml = pace.count > 0
      ? `<div style="margin-top:10px;padding:10px 12px;border-radius:8px;background:rgba(14,165,233,0.08);border:1px solid rgba(56,189,248,0.3);font-size:12px;">
          <strong>Question Pace:</strong> Avg <strong>${pace.avgPerQ.toFixed(1)}s / Q</strong> &bull; Est. per 10 Qs: <strong>${esc(formatDurationShort(Math.round(pace.avgPer10Q)))}</strong>
          ${pace.milestones.length ? (" &bull; " + pace.milestones.map(m => `${m.count} Qs: ${m.cumAvgPerQ.toFixed(1)}s/Q (${esc(formatDurationShort(m.cumSeconds))})`).join(" | ")) : ""}
        </div>`
      : "";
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
      ${paceSummaryHtml}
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
    const runnerEl = document.getElementById("sq-custom-runner");
    runnerEl.classList.remove("sq-hidden");
    syncTrackerBarPosition(true);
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
      if (customState.answers[uid]) recordCustomCompletion(q);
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
      recordCustomCompletion(q);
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
    recordCustomCompletion(q);
    renderRunner();
  };
  window.__SQ_MARK_PROMPT__ = function (uid) {
    if (!customState || customState.submitted) return;
    customState.answers[uid] = { selectedList: ["DONE"], isCorrect: true };
    const q = customState.questions.find(item => item.uid === uid);
    if (q) recordCustomCompletion(q);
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
    syncTrackerBarPosition(false);
  };
  window.__SQ_BOOKMARK_CUSTOM__ = function (uid, qNo) {
    if (!customState) return;
    const q = customState.questions.find(item => item.uid === uid);
    setBookmark({
      mode: "custom",
      qKey: "c:" + uid,
      qNum: qNo,
      section: q ? q.section : "Custom Mode",
      label: `Custom Q#${qNo}${q && q.section ? " • " + q.section : ""}`,
      loc: { customUid: uid, qNo: qNo }
    });
    renderRunner();
  };

  /* =========================================================================
   * Universal Question Timing, 10-Q Pace Milestones, Save & Bookmark Engine
   * ========================================================================= */

  function formatDurationShort(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s < 60) return s + "s";
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m ${String(r).padStart(2, "0")}s`;
    return `${m}m ${String(r).padStart(2, "0")}s`;
  }

  function formatClockExact(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function getTestMeta() {
    const meta = window.__PORTAL_META__ || {};
    const fileName = (window.location.pathname.split("/").pop() || "").split("?")[0];
    const id = meta.id || fileName.replace(/\.html$/i, "") || "unknown_test";
    const title = meta.title || document.title || fileName;
    const category = meta.category || "Test Portal";
    const href = fileName ? ("tests/" + fileName) : window.location.pathname.replace(/^\/+/, "");
    return { id, title, category, href, fileName };
  }

  function computePaceStats(questionTimesMap) {
    const entries = Object.keys(questionTimesMap || {}).map(k => {
      const item = questionTimesMap[k];
      return Object.assign({ key: k }, item);
    }).sort((a, b) => (a.order || 0) - (b.order || 0));
    const count = entries.length;
    const totalSec = entries.reduce((acc, e) => acc + (Number(e.seconds) || 0), 0);
    const avgPerQ = count > 0 ? totalSec / count : 0;
    const avgPer10Q = count > 0 ? avgPerQ * 10 : 0;
    const milestones = [];
    for (let m = 10; m <= count; m += 10) {
      const cumSlice = entries.slice(0, m);
      const cumSec = cumSlice.reduce((acc, e) => acc + (Number(e.seconds) || 0), 0);
      const blockSlice = entries.slice(m - 10, m);
      const blockSec = blockSlice.reduce((acc, e) => acc + (Number(e.seconds) || 0), 0);
      milestones.push({
        count: m,
        rangeLabel: `Q${m - 9}–${m}`,
        cumSeconds: Math.round(cumSec),
        cumAvgPerQ: Number((cumSec / m).toFixed(1)),
        cumAvgPer10Q: Math.round((cumSec / m) * 10),
        blockSeconds: Math.round(blockSec),
        blockAvgPerQ: Number((blockSec / 10).toFixed(1))
      });
    }
    return { entries, count, totalSec, avgPerQ, avgPer10Q, milestones };
  }

  function discoverNativeStorageKeys() {
    const keys = new Set();
    document.querySelectorAll("script:not([src])").forEach(s => {
      const txt = s.textContent || "";
      const re = /(?:STORAGE_KEY|STORE_KEY|DRAFT_KEY|STATUS_KEY|LANG_KEY)\s*=\s*(['"])([^'"]+)\1/g;
      let m;
      while ((m = re.exec(txt)) !== null) {
        if (m[2] && !/theme/i.test(m[2])) keys.add(m[2]);
      }
    });
    return keys;
  }

  function installStorageMonitor() {
    if (window.__SQ_LS_HOOKED__) return;
    window.__SQ_LS_HOOKED__ = true;
    try {
      const origSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (this === window.localStorage && typeof k === "string") {
          if (!/^sq_/i.test(k) && !/theme/i.test(k)) {
            sqNativeKeys.add(k);
          }
        }
        return origSet.apply(this, arguments);
      };
    } catch (e) {}
  }

  function readNativeStorageSnapshot() {
    const snap = {};
    sqNativeKeys.forEach(k => {
      try {
        const val = localStorage.getItem(k);
        if (val !== null) snap[k] = val;
      } catch (e) {}
    });
    return snap;
  }

  function detectSingleCardPortal() {
    const p = window.__PORTAL_DATA__;
    if (!p) return null;
    if (p.kind === "VISION_DATA") {
      return { kind: "VISION_DATA", key: "visionias_prelims_gs_quiz_v1" };
    }
    if (p.kind === "GRE_BOOK_DATA") {
      return { kind: "GRE_BOOK_DATA", key: "gre_1014_quiz_state_v1" };
    }
    if (p.kind === "GRE_DUMMIES_DATA") {
      return { kind: "GRE_DUMMIES_DATA", key: "gre_dummies_2022_quiz_v1" };
    }
    return null;
  }

  function getSingleCardContext() {
    const info = detectSingleCardPortal();
    if (!info) return null;
    let st = {};
    try {
      st = JSON.parse(localStorage.getItem(info.key) || "{}") || {};
    } catch (e) { st = {}; }

    if (info.kind === "VISION_DATA") {
      const tests = (window.__PORTAL_DATA__.data && window.__PORTAL_DATA__.data.tests) || [];
      const ti = Math.min(Math.max(0, Number(st.testIdx) || 0), Math.max(0, tests.length - 1));
      const t = tests[ti];
      const qs = (t && t.questions) || [];
      const qi = Math.min(Math.max(0, Number(st.qIdx) || 0), Math.max(0, qs.length - 1));
      const q = qs[qi];
      if (!t || !q) return null;
      return {
        qKey: `q:v:${ti}:${qi}`,
        qNum: Number(q.qnum || (qi + 1)),
        section: t.title || `Test ${t.code || (ti + 1)}`,
        loc: { testIdx: ti, qIdx: qi },
        nativeAnsCount: Object.keys(st.answers || {}).length
      };
    }

    const chaps = (window.__PORTAL_DATA__.data && window.__PORTAL_DATA__.data.chapters) || [];
    const ci = Math.min(Math.max(0, Number(st.chapterIdx) || 0), Math.max(0, chaps.length - 1));
    const ch = chaps[ci];
    const drills = (ch && ch.drills) || [];
    const di = Math.min(Math.max(0, Number(st.drillIdx) || 0), Math.max(0, drills.length - 1));
    const d = drills[di];
    const qs = (d && d.questions) || [];
    const qi = Math.min(Math.max(0, Number(st.qIdx) || 0), Math.max(0, qs.length - 1));
    const q = qs[qi];
    if (!ch || !d || !q || st.viewMode === "guide" || st.viewMode === "essays") return null;
    return {
      qKey: `q:g:${ci}:${di}:${qi}`,
      qNum: Number(q.qnum || (qi + 1)),
      section: d.title ? `${ch.title} — ${d.title}` : ch.title,
      loc: { chapterIdx: ci, drillIdx: di, qIdx: qi, viewMode: st.viewMode || "drill" },
      nativeAnsCount: Object.keys(st.answers || {}).length
    };
  }

  function findQuestionLookup(rawId) {
    const sId = String(rawId);
    for (let i = 0; i < NORMALIZED_QUESTIONS.length; i++) {
      if (NORMALIZED_QUESTIONS[i].rawId === sId) return { q: NORMALIZED_QUESTIONS[i], idx: i };
    }
    return null;
  }

  function getCardElementByRawId(rawId) {
    const sId = String(rawId);
    return (
      document.getElementById("q-" + sId) ||
      document.getElementById("question-" + sId) ||
      document.getElementById("q_card_" + sId) ||
      document.getElementById("qCard_" + sId) ||
      null
    );
  }

  function getCardInfo(cardEl) {
    if (!cardEl) return null;
    if (cardEl.id === "quizWorkspace" || cardEl.closest("#quizWorkspace")) {
      const ctx = getSingleCardContext();
      if (!ctx) return null;
      const ws = document.getElementById("quizWorkspace");
      return {
        el: (ws && ws.querySelector(".card")) || ws,
        qKey: ctx.qKey,
        rawId: ctx.qKey.replace(/^q:/, ""),
        qNum: ctx.qNum,
        section: ctx.section,
        loc: ctx.loc
      };
    }
    const id = cardEl.id || "";
    let rawId = "";
    if (id.startsWith("q-")) rawId = id.slice(2);
    else if (id.startsWith("question-")) rawId = id.slice(9);
    else if (id.startsWith("q_card_")) rawId = id.slice(7);
    else if (id.startsWith("qCard_")) rawId = id.slice(6);
    else return null;

    const found = findQuestionLookup(rawId);
    let qNum = found ? found.q.qNum : (parseInt(rawId, 10) || 1);
    let section = found ? (found.q.group || found.q.section) : "";
    if (!section) {
      const secEl = document.getElementById("activeSectionTitle");
      if (secEl) section = (secEl.textContent || "").trim();
    }
    const bMode = getActiveBrowseMode();
    const loc = { section: section || undefined };
    if (found && found.q.yearSection) loc.yearSection = found.q.yearSection;
    if (found && found.q.topicSection) loc.topicSection = found.q.topicSection;
    if (bMode) {
      loc.browseMode = bMode;
      if (bMode === "topic" && loc.topicSection) {
        section = loc.topicSection;
        loc.section = loc.topicSection;
      } else if (bMode === "year" && loc.yearSection) {
        section = loc.yearSection;
        loc.section = loc.yearSection;
      }
    }
    if (typeof window.goToPage === "function" && found) {
      loc.page = Math.floor(found.idx / 50) + 1;
    }
    return {
      el: cardEl,
      qKey: "q:" + rawId,
      rawId: rawId,
      qNum: qNum,
      section: section,
      loc: loc
    };
  }

  function getActiveBrowseMode() {
    if (typeof window.switchBrowseMode === "function") {
      const tBtn = document.getElementById("modeBtnTopic");
      if (tBtn && (tBtn.className.includes("text-sky-") || tBtn.className.includes("bg-white"))) {
        return "topic";
      }
      return "year";
    }
    return null;
  }

  function getAllVisibleQuestionCards() {
    if (detectSingleCardPortal()) {
      const ctx = getSingleCardContext();
      const ws = document.getElementById("quizWorkspace");
      if (ctx && ws) {
        const card = ws.querySelector(".card") || ws;
        return [{ el: card, qKey: ctx.qKey, rawId: ctx.qKey.replace(/^q:/, ""), qNum: ctx.qNum, section: ctx.section, loc: ctx.loc }];
      }
      return [];
    }
    const nodes = document.querySelectorAll('[id^="q-"], [id^="question-"], [id^="q_card_"], [id^="qCard_"]');
    const list = [];
    nodes.forEach(el => {
      if (el.id.startsWith("q_stem_")) return;
      const info = getCardInfo(el);
      if (info) list.push(info);
    });
    return list;
  }

  function isCardAnswered(cardEl) {
    if (!cardEl) return false;
    if (cardEl.closest("#quizWorkspace") || cardEl.id === "quizWorkspace") {
      const ws = document.getElementById("quizWorkspace");
      if (!ws) return false;
      return Boolean(
        ws.querySelector(".feedback-box, .feedback, .correct-choice, .incorrect-choice, .choice-btn:disabled")
      );
    }
    if (cardEl.classList.contains("status-correct") || cardEl.classList.contains("status-wrong") || cardEl.classList.contains("completed")) {
      return true;
    }
    // Check visible explanation blocks
    const exps = cardEl.querySelectorAll('[id^="exp"], [id^="explanation"], .explanation, .exp-box');
    for (let i = 0; i < exps.length; i++) {
      const ex = exps[i];
      if (ex.classList.contains("show") || ex.classList.contains("visible") || ex.classList.contains("block")) return true;
      if (!ex.classList.contains("hidden")) {
        const disp = window.getComputedStyle(ex).display;
        if (disp && disp !== "none" && (ex.textContent || "").trim().length > 0) return true;
      }
    }
    // Check option buttons disabled or styled as answered
    const opts = cardEl.querySelectorAll("button");
    for (let i = 0; i < opts.length; i++) {
      const b = opts[i];
      if (b.classList.contains("sq-q-bm-btn")) continue;
      const cls = b.className || "";
      if (/\b(correct-choice|incorrect-choice|opt-correct|opt-wrong|correct|wrong)\b/.test(cls)) return true;
      if (b.disabled && /\b(opt|choice|option)\b/i.test(cls)) return true;
      if (b.disabled && (b.onclick || b.getAttribute("onclick") || "").toString().match(/chooseOption|handleOptionClick|handleAnswerSelect|selectOption/)) {
        return true;
      }
    }
    return false;
  }

  function countNativeCompletedQuestions() {
    let count = 0;
    let correct = 0;
    const single = detectSingleCardPortal();
    if (single) {
      try {
        const st = JSON.parse(localStorage.getItem(single.key) || "{}") || {};
        const ans = st.answers || {};
        const keys = Object.keys(ans);
        count = keys.length;
        keys.forEach(k => { if (ans[k] && (ans[k].status === "correct" || ans[k].isCorrect)) correct++; });
      } catch (e) {}
    } else {
      // Check known native keys first
      sqNativeKeys.forEach(k => {
        try {
          const raw = localStorage.getItem(k);
          if (!raw) return;
          const parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== "object") return;
          if (parsed.answers && typeof parsed.answers === "object") {
            const ks = Object.keys(parsed.answers);
            if (ks.length > count) {
              count = ks.length;
              correct = ks.filter(x => parsed.answers[x] && parsed.answers[x].isCorrect).length;
            }
          } else {
            const ks = Object.keys(parsed).filter(x => parsed[x] && (typeof parsed[x] === "object" || typeof parsed[x] === "string"));
            if (ks.length > count && !parsed.viewMode) {
              count = ks.length;
              correct = ks.filter(x => parsed[x] && parsed[x].isCorrect).length;
            }
          }
        } catch (e) {}
      });
    }
    const recordedCount = Object.keys(sqTracker ? sqTracker.questionTimes : {}).length;
    const fallbackCount = Object.keys(sqTracker ? sqTracker.fallbackAnswers : {}).length;
    return {
      completedCount: Math.max(count, recordedCount, fallbackCount),
      correctCount: correct
    };
  }

  function initTrackerState() {
    const meta = getTestMeta();
    sqNativeKeys = discoverNativeStorageKeys();
    sqTracker = {
      testId: meta.id,
      questionTimes: {},
      draftSeconds: {},
      sinceLastAnswerSec: 0,
      activeQKey: null,
      lastAttempted: null,
      fallbackAnswers: {},
      nextOrder: 1,
      lastSavedLabel: ""
    };
  }

  function hydrateTrackerFromUser(prog) {
    if (!sqTracker || !prog || !prog.tests) return;
    const rec = prog.tests[sqTracker.testId];
    if (!rec) return;
    if (rec.questionTimes && typeof rec.questionTimes === "object") {
      Object.keys(rec.questionTimes).forEach(k => {
        if (!sqTracker.questionTimes[k]) {
          sqTracker.questionTimes[k] = rec.questionTimes[k];
        }
      });
    }
    const maxOrder = Object.values(sqTracker.questionTimes).reduce((mx, v) => Math.max(mx, Number(v && v.order) || 0), 0);
    sqTracker.nextOrder = maxOrder + 1;
    if (!sqTracker.lastAttempted && rec.lastAttempted) {
      sqTracker.lastAttempted = rec.lastAttempted;
    }
    if (rec.fallbackAnswers && typeof rec.fallbackAnswers === "object") {
      sqTracker.fallbackAnswers = Object.assign({}, rec.fallbackAnswers, sqTracker.fallbackAnswers);
    }
  }

  function buildSaveRecord() {
    const meta = getTestMeta();
    const total = NORMALIZED_QUESTIONS.length || (typeof QUIZ_DATA !== "undefined" ? QUIZ_DATA.length : 0);
    const pace = computePaceStats(sqTracker.questionTimes);
    const counts = countNativeCompletedQuestions();
    const completed = Math.max(counts.completedCount, pace.count);
    let customSnapshot = null;
    if (customState && Array.isArray(customState.questions)) {
      customSnapshot = {
        questionUids: customState.questions.map(q => q.uid),
        minutes: customState.minutes,
        totalSeconds: customState.totalSeconds,
        remainingSeconds: customState.remainingSeconds,
        gradingMode: customState.gradingMode,
        submitted: Boolean(customState.submitted),
        answers: customState.answers || {}
      };
    }
    return {
      testId: meta.id,
      title: meta.title,
      category: meta.category,
      href: meta.href,
      totalQuestions: total,
      completedCount: completed,
      correctCount: counts.correctCount,
      avgSecondsPerQ: Number(pace.avgPerQ.toFixed(1)),
      avgSecondsPer10Q: Number(pace.avgPer10Q.toFixed(1)),
      totalRecordedSeconds: Math.round(pace.totalSec),
      milestones: pace.milestones,
      questionTimes: sqTracker.questionTimes,
      lastAttempted: sqTracker.lastAttempted,
      nativeStorage: readNativeStorageSnapshot(),
      fallbackAnswers: sqTracker.fallbackAnswers,
      customSnapshot: customSnapshot,
      updatedAt: new Date().toISOString()
    };
  }

  function persistProgress(options) {
    if (!sqTracker || !window.SQAuth) return;
    const opts = options || {};
    const rec = buildSaveRecord();
    window.SQAuth.saveTestProgress(sqTracker.testId, rec, opts);
    const u = window.SQAuth.getUser();
    sqTracker.lastSavedLabel = u
      ? `Saved to ${u.name || u.email || u.phone || u.uid}`
      : "Saved locally (Sign in to sync to your ID)";
    renderTrackerBar();
  }

  function setBookmark(bm) {
    if (!sqTracker) return;
    sqTracker.lastAttempted = Object.assign({}, bm, { updatedAt: new Date().toISOString() });
    persistProgress({ immediate: true });
    decorateAllVisibleCards();
    renderTrackerBar();
  }

  function recordNormalCompletion(info, clickedOptionKey) {
    if (!sqTracker || !info || sqIsRestoring) return;
    if (!sqTracker.questionTimes[info.qKey]) {
      const draft = sqTracker.draftSeconds[info.qKey] || 0;
      const elapsed = draft >= 2 ? draft : Math.max(draft, sqTracker.sinceLastAnswerSec || 1);
      sqTracker.questionTimes[info.qKey] = {
        seconds: Math.max(1, Math.round(elapsed)),
        order: sqTracker.nextOrder++,
        qNum: info.qNum,
        section: info.section || "",
        label: `Q#${info.qNum}${info.section ? " • " + info.section : ""}`,
        completedAt: new Date().toISOString()
      };
      delete sqTracker.draftSeconds[info.qKey];
      sqTracker.sinceLastAnswerSec = 0;
    }
    if (clickedOptionKey) {
      sqTracker.fallbackAnswers[info.qKey] = clickedOptionKey;
    }
    sqTracker.lastAttempted = {
      mode: "normal",
      qKey: info.qKey,
      qNum: info.qNum,
      section: info.section || "",
      label: `Q#${info.qNum}${info.section ? " • " + info.section : ""}`,
      loc: info.loc || {},
      updatedAt: new Date().toISOString()
    };
    advanceActiveQuestionAfter(info.qKey);
    persistProgress({ immediate: true });
    decorateAllVisibleCards();
    renderTrackerBar();
  }

  function recordCustomCompletion(q) {
    if (!sqTracker || !customState || !q) return;
    const cKey = "c:" + q.uid;
    const qNo = customState.questions.findIndex(item => item.uid === q.uid) + 1;
    if (!sqTracker.questionTimes[cKey]) {
      const draft = sqTracker.draftSeconds[cKey] || 0;
      const elapsed = draft >= 2 ? draft : Math.max(draft, sqTracker.sinceLastAnswerSec || 1);
      sqTracker.questionTimes[cKey] = {
        seconds: Math.max(1, Math.round(elapsed)),
        order: sqTracker.nextOrder++,
        qNum: qNo,
        section: q.section || "Custom Mode",
        label: `Custom Q#${qNo}${q.section ? " • " + q.section : ""}`,
        completedAt: new Date().toISOString()
      };
      delete sqTracker.draftSeconds[cKey];
      sqTracker.sinceLastAnswerSec = 0;
    }
    sqTracker.lastAttempted = {
      mode: "custom",
      qKey: cKey,
      qNum: qNo,
      section: q.section || "Custom Mode",
      label: `Custom Q#${qNo}${q.section ? " • " + q.section : ""}`,
      loc: { customUid: q.uid, qNo: qNo },
      updatedAt: new Date().toISOString()
    };
    // Advance active custom question to next unanswered
    const nextQ = customState.questions.find(item => !customState.answers[item.uid]);
    sqTracker.activeQKey = nextQ ? ("c:" + nextQ.uid) : null;
    persistProgress({ immediate: true });
    renderTrackerBar();
  }

  function advanceActiveQuestionAfter(completedKey) {
    const cards = getAllVisibleQuestionCards();
    if (!cards.length) {
      sqTracker.activeQKey = null;
      return;
    }
    const idx = cards.findIndex(c => c.qKey === completedKey);
    for (let i = idx + 1; i < cards.length; i++) {
      if (!sqTracker.questionTimes[cards[i].qKey] && !isCardAnswered(cards[i].el)) {
        sqTracker.activeQKey = cards[i].qKey;
        return;
      }
    }
    for (let i = 0; i < cards.length; i++) {
      if (!sqTracker.questionTimes[cards[i].qKey] && !isCardAnswered(cards[i].el)) {
        sqTracker.activeQKey = cards[i].qKey;
        return;
      }
    }
    sqTracker.activeQKey = null;
  }

  function ensureActiveQuestionKey() {
    if (customState) {
      if (sqTracker.activeQKey && sqTracker.activeQKey.startsWith("c:") && !sqTracker.questionTimes[sqTracker.activeQKey]) {
        return sqTracker.activeQKey;
      }
      const nextQ = customState.questions.find(item => !customState.answers[item.uid]);
      sqTracker.activeQKey = nextQ ? ("c:" + nextQ.uid) : null;
      return sqTracker.activeQKey;
    }
    const cards = getAllVisibleQuestionCards();
    if (!cards.length) return null;
    if (detectSingleCardPortal()) {
      sqTracker.activeQKey = cards[0].qKey;
      return sqTracker.activeQKey;
    }
    if (sqTracker.activeQKey && cards.some(c => c.qKey === sqTracker.activeQKey) && !sqTracker.questionTimes[sqTracker.activeQKey]) {
      return sqTracker.activeQKey;
    }
    const firstOpen = cards.find(c => !sqTracker.questionTimes[c.qKey] && !isCardAnswered(c.el));
    sqTracker.activeQKey = firstOpen ? firstOpen.qKey : cards[0].qKey;
    return sqTracker.activeQKey;
  }

  function isNativeTimerPaused() {
    const tBtn = document.getElementById("toggleTimerBtn") || document.getElementById("timerToggle") || document.getElementById("timerToggleBtn");
    if (!tBtn) return false;
    const txt = (tBtn.textContent || "").trim().toLowerCase();
    return txt === "start" || txt === "resume" || txt.includes("resume");
  }

  function startQuestionStopwatch() {
    if (sqStopwatchId) clearInterval(sqStopwatchId);
    sqStopwatchId = setInterval(() => {
      if (!sqTracker || document.hidden) return;
      if (customState) {
        if (isPaused || customState.submitted) return;
      } else {
        if (isNativeTimerPaused()) return;
      }
      const activeKey = ensureActiveQuestionKey();
      sqTracker.sinceLastAnswerSec++;
      if (activeKey && !sqTracker.questionTimes[activeKey]) {
        sqTracker.draftSeconds[activeKey] = (sqTracker.draftSeconds[activeKey] || 0) + 1;
      }
      updateStopwatchDisplay();
    }, 1000);
  }

  function updateStopwatchDisplay() {
    const elCur = document.getElementById("sq-trk-curq");
    if (!elCur || !sqTracker) return;
    const k = sqTracker.activeQKey;
    let label = "Current Q";
    if (k) {
      if (k.startsWith("c:") && customState) {
        const uid = parseInt(k.slice(2), 10);
        const idx = customState.questions.findIndex(q => q.uid === uid);
        if (idx >= 0) label = `Q#${idx + 1}`;
      } else {
        const found = findQuestionLookup(k.replace(/^q:/, ""));
        if (found) label = `Q#${found.q.qNum}`;
      }
    }
    const sec = k ? (sqTracker.draftSeconds[k] || sqTracker.sinceLastAnswerSec || 0) : sqTracker.sinceLastAnswerSec;
    elCur.innerHTML = `&#9201; ${esc(label)}: <strong>${formatClockExact(sec)}</strong>`;
  }

  function injectTrackerBar() {
    if (document.getElementById("sq-tracker-bar")) return;
    const bar = document.createElement("div");
    bar.id = "sq-tracker-bar";
    bar.innerHTML = `
      <div class="sq-trk-inner">
        <div class="sq-trk-group">
          <span class="sq-trk-pill sq-trk-live" id="sq-trk-curq">&#9201; Current Q: <strong>00:00</strong></span>
          <span class="sq-trk-pill" id="sq-trk-done">Completed: <strong>0/0</strong></span>
          <span class="sq-trk-pill" id="sq-trk-avg">Avg/Q: <strong>--</strong></span>
          <span class="sq-trk-pill sq-trk-milestone" id="sq-trk-10q">10-Q Avg: <strong>--</strong></span>
          <button type="button" class="sq-trk-btn" id="sq-trk-pace-btn">&#128202; Pace Details</button>
        </div>
        <div class="sq-trk-group">
          <button type="button" class="sq-trk-pill sq-trk-bm-link" id="sq-trk-bookmark" title="Jump to last attempted / bookmarked question">&#128278; Last Q: <strong>None</strong></button>
          <button type="button" class="sq-trk-btn sq-trk-btn-save" id="sq-trk-save">&#128190; Save Progress</button>
          <span class="sq-trk-status" id="sq-trk-status"></span>
        </div>
      </div>
      <div id="sq-pace-drawer"></div>
    `;
    const portalBar = document.getElementById("sq-portal-bar");
    if (portalBar && portalBar.parentNode) {
      portalBar.parentNode.insertBefore(bar, portalBar.nextSibling);
    } else {
      document.body.insertBefore(bar, document.body.firstChild);
    }

    document.getElementById("sq-trk-pace-btn").addEventListener("click", () => {
      const dr = document.getElementById("sq-pace-drawer");
      dr.classList.toggle("open");
      if (dr.classList.contains("open")) renderPaceDrawer();
    });

    document.getElementById("sq-trk-bookmark").addEventListener("click", () => {
      if (sqTracker && sqTracker.lastAttempted) {
        resumeToBookmark({ lastAttempted: sqTracker.lastAttempted, fallbackAnswers: sqTracker.fallbackAnswers });
      }
    });

    document.getElementById("sq-trk-save").addEventListener("click", () => {
      if (!window.SQAuth) return;
      const u = window.SQAuth.getUser();
      if (!u) {
        sqPendingAuthSave = true;
        window.SQAuth.openLogin();
        return;
      }
      persistProgress({ immediate: true });
    });
  }

  function syncTrackerBarPosition(isCustomOpen) {
    const bar = document.getElementById("sq-tracker-bar");
    const runner = document.getElementById("sq-custom-runner");
    if (!bar) return;
    if (isCustomOpen) {
      bar.style.position = "fixed";
      bar.style.top = "0";
      bar.style.left = "0";
      bar.style.right = "0";
      bar.style.zIndex = "9997";
      if (runner) runner.style.paddingTop = (bar.offsetHeight || 42) + "px";
    } else {
      bar.style.position = "sticky";
      bar.style.top = "0";
      bar.style.left = "";
      bar.style.right = "";
      bar.style.zIndex = "9980";
      if (runner) runner.style.paddingTop = "";
    }
  }

  function renderTrackerBar() {
    if (!sqTracker) return;
    const total = customState
      ? customState.questions.length
      : (NORMALIZED_QUESTIONS.length || (typeof QUIZ_DATA !== "undefined" ? QUIZ_DATA.length : 0));
    const counts = customState
      ? { completedCount: Object.keys(customState.answers || {}).length }
      : countNativeCompletedQuestions();
    const pace = computePaceStats(sqTracker.questionTimes);

    const elDone = document.getElementById("sq-trk-done");
    const elAvg = document.getElementById("sq-trk-avg");
    const el10q = document.getElementById("sq-trk-10q");
    const elBm = document.getElementById("sq-trk-bookmark");
    const elStatus = document.getElementById("sq-trk-status");

    if (elDone) {
      elDone.innerHTML = `Completed: <strong>${counts.completedCount}/${total}</strong>`;
    }
    if (elAvg) {
      elAvg.innerHTML = pace.count > 0
        ? `Avg/Q: <strong>${pace.avgPerQ.toFixed(1)}s</strong>`
        : `Avg/Q: <strong>--</strong>`;
    }
    if (el10q) {
      if (pace.milestones.length > 0) {
        const latest = pace.milestones[pace.milestones.length - 1];
        el10q.innerHTML = `${latest.count} Qs Avg: <strong>${latest.cumAvgPerQ.toFixed(1)}s/Q</strong> (${esc(formatDurationShort(latest.cumSeconds))} total)`;
      } else if (pace.count > 0) {
        const rem = 10 - pace.count;
        el10q.innerHTML = `10-Q Pace: <strong>~${esc(formatDurationShort(Math.round(pace.avgPer10Q)))}</strong> (${rem} to 10Q)`;
      } else {
        el10q.innerHTML = `10-Q Avg: <strong>after 10 Qs</strong>`;
      }
    }
    if (elBm) {
      const bm = sqTracker.lastAttempted;
      elBm.innerHTML = bm && bm.qNum
        ? `&#128278; Last Q: <strong>#${esc(bm.qNum)}</strong>`
        : `&#128278; Last Q: <strong>None</strong>`;
    }
    if (elStatus) {
      const u = window.SQAuth && window.SQAuth.getUser();
      if (sqTracker.lastSavedLabel) {
        elStatus.textContent = sqTracker.lastSavedLabel;
        elStatus.className = "sq-trk-status ok";
      } else if (u) {
        elStatus.textContent = `ID: ${u.name || u.email || u.phone || u.uid}`;
        elStatus.className = "sq-trk-status";
      } else {
        elStatus.textContent = "Sign in to save to your ID";
        elStatus.className = "sq-trk-status";
      }
    }
    updateStopwatchDisplay();
    const drawer = document.getElementById("sq-pace-drawer");
    if (drawer && drawer.classList.contains("open")) {
      renderPaceDrawer();
    }
  }

  function renderPaceDrawer() {
    const drawer = document.getElementById("sq-pace-drawer");
    if (!drawer || !sqTracker) return;
    const pace = computePaceStats(sqTracker.questionTimes);
    const milestonesHtml = pace.milestones.length
      ? pace.milestones.map(m => `
          <div class="sq-milestone-row">
            <span><strong>${m.count} Questions</strong> (${esc(m.rangeLabel)} block: ${m.blockAvgPerQ.toFixed(1)}s/Q)</span>
            <span>Avg: <strong>${m.cumAvgPerQ.toFixed(1)}s/Q</strong> &bull; ${esc(formatDurationShort(m.cumSeconds))}</span>
          </div>
        `).join("")
      : `<div style="font-size:11.5px;color:#94a3b8;">Complete 10 questions to unlock the 10-question milestone breakdown (10 Qs, 20 Qs, 30 Qs...). Currently ${pace.count}/10 completed.</div>`;

    const qChipsHtml = pace.entries.length
      ? pace.entries.map(e => `
          <span class="sq-qtime-chip" data-sq-jump-q="${esc(e.key)}" title="${esc(e.label || ("Q#" + e.qNum))}">Q#${esc(e.qNum)}: ${esc(formatDurationShort(e.seconds))}</span>
        `).join("")
      : `<div style="font-size:11.5px;color:#94a3b8;">No completed question timings recorded yet.</div>`;

    drawer.innerHTML = `
      <div class="sq-pace-drawer-inner">
        <div class="sq-pace-card">
          <h4>Overall Pace Summary</h4>
          <div class="sq-milestone-row"><span>Questions Timed</span><strong>${pace.count}</strong></div>
          <div class="sq-milestone-row"><span>Total Active Time</span><strong>${esc(formatDurationShort(Math.round(pace.totalSec)))}</strong></div>
          <div class="sq-milestone-row"><span>Average Time / Question</span><strong>${pace.count ? pace.avgPerQ.toFixed(1) + "s" : "--"}</strong></div>
          <div class="sq-milestone-row"><span>Average Time / 10 Questions</span><strong>${pace.count ? esc(formatDurationShort(Math.round(pace.avgPer10Q))) : "--"}</strong></div>
        </div>
        <div class="sq-pace-card">
          <h4>10-Question Milestones (10, 20, 30...)</h4>
          <div class="sq-milestone-list">${milestonesHtml}</div>
        </div>
        <div class="sq-pace-card">
          <h4>Per-Question Recorded Times (Click to Jump)</h4>
          <div class="sq-qtime-chips">${qChipsHtml}</div>
        </div>
      </div>
    `;

    drawer.querySelectorAll("[data-sq-jump-q]").forEach(chip => {
      chip.addEventListener("click", () => {
        const key = chip.getAttribute("data-sq-jump-q");
        const entry = sqTracker.questionTimes[key];
        if (!entry) return;
        const mode = key.startsWith("c:") ? "custom" : "normal";
        resumeToBookmark({
          lastAttempted: {
            mode: mode,
            qKey: key,
            qNum: entry.qNum,
            section: entry.section,
            loc: mode === "custom" ? { customUid: parseInt(key.slice(2), 10) } : { section: entry.section }
          }
        });
      });
    });
  }

  function decorateCard(info) {
    if (!info || !info.el) return;
    const cardEl = info.el;
    const tRec = sqTracker && sqTracker.questionTimes ? sqTracker.questionTimes[info.qKey] : null;
    const isBm = Boolean(
      sqTracker && sqTracker.lastAttempted &&
      sqTracker.lastAttempted.mode === "normal" &&
      sqTracker.lastAttempted.qKey === info.qKey
    );

    let tools = cardEl.querySelector(":scope > .sq-card-tools-bar");
    if (!tools) {
      tools = document.createElement("div");
      tools.className = "sq-card-tools-bar";
      tools.style.cssText = "display:flex;align-items:center;justify-content:flex-end;gap:6px;margin-bottom:8px;flex-wrap:wrap;";
      cardEl.insertBefore(tools, cardEl.firstChild);
    }

    const timeHtml = tRec
      ? `<span class="sq-q-time-badge" title="Time taken to complete this question">&#9201; ${esc(formatDurationShort(tRec.seconds))}</span>`
      : "";
    const bmHtml = `<button type="button" class="sq-q-bm-btn ${isBm ? "active" : ""}">${isBm ? "&#128278; Bookmarked (Last)" : "&#128278; Bookmark Q#" + esc(info.qNum)}</button>`;
    tools.innerHTML = timeHtml + bmHtml;

    const bmBtn = tools.querySelector(".sq-q-bm-btn");
    if (bmBtn) {
      bmBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        setBookmark({
          mode: "normal",
          qKey: info.qKey,
          qNum: info.qNum,
          section: info.section || "",
          label: `Q#${info.qNum}${info.section ? " • " + info.section : ""}`,
          loc: info.loc || {}
        });
      });
    }
  }

  function decorateAllVisibleCards() {
    if (customState) return;
    getAllVisibleQuestionCards().forEach(decorateCard);
  }

  function findOptionClickLetter(btn) {
    if (!btn) return null;
    const dc = btn.getAttribute("data-choice");
    if (dc) return dc.trim().toUpperCase();
    const oc = (btn.getAttribute("onclick") || "").trim();
    let m = oc.match(/(?:chooseOption|handleOptionClick|handleAnswerSelect|selectOption)\([^,]+,\s*['"]([A-Za-z])['"]\)/);
    if (m) return m[1].toUpperCase();
    const keySpan = btn.querySelector(".opt-key, .choice-key, .opt-badge, .option-letter");
    if (keySpan) {
      const k = (keySpan.textContent || "").replace(/[^A-Za-z]/g, "").toUpperCase();
      if (k.length === 1) return k;
    }
    return null;
  }

  function attachNormalModeObservers() {
    if (window.__SQ_NORMAL_OBS__) return;
    window.__SQ_NORMAL_OBS__ = true;

    document.addEventListener("pointerdown", (e) => {
      if (customState || !sqTracker) return;
      const card = e.target.closest('[id^="q-"], [id^="question-"], [id^="q_card_"], [id^="qCard_"], #quizWorkspace');
      if (!card) return;
      const info = getCardInfo(card);
      if (info && !sqTracker.questionTimes[info.qKey]) {
        sqTracker.activeQKey = info.qKey;
        sqLastFocusedCardKey = info.qKey;
        updateStopwatchDisplay();
      }
    }, true);

    document.addEventListener("click", (e) => {
      if (customState || !sqTracker || sqIsRestoring) return;
      const btn = e.target.closest("button, a");
      if (!btn) return;
      if (btn.closest("#sq-portal-bar, #sq-tracker-bar, #sq-auth-backdrop, #sq-custom-modal")) return;
      if (btn.classList.contains("sq-q-bm-btn") || btn.classList.contains("audio-btn")) return;

      const card = e.target.closest('[id^="q-"], [id^="question-"], [id^="q_card_"], [id^="qCard_"], #quizWorkspace');
      if (!card) return;
      const info = getCardInfo(card);
      if (!info) return;

      // Ignore non-answering utility buttons inside card
      const btnText = (btn.textContent || "").trim().toLowerCase();
      if (/^(flag|clear|expand|collapse|listen|pause|play|prev|next)/.test(btnText) && !btnText.includes("reveal")) {
        return;
      }

      const pickedLetter = findOptionClickLetter(btn);
      const prevSingleCtx = detectSingleCardPortal() ? getSingleCardContext() : null;
      const prevNativeCount = prevSingleCtx ? prevSingleCtx.nativeAnsCount : -1;
      setTimeout(() => {
        const freshCard = info.el && document.body.contains(info.el)
          ? info.el
          : (getCardElementByRawId(info.rawId) || document.getElementById("quizWorkspace"));
        const curSingleCtx = detectSingleCardPortal() ? getSingleCardContext() : null;
        const singleAnswered = curSingleCtx && prevNativeCount >= 0 && curSingleCtx.nativeAnsCount > prevNativeCount;
        if (singleAnswered || isCardAnswered(freshCard)) {
          recordNormalCompletion(info, pickedLetter);
        }
      }, 45);
    }, true);

    // Observe dynamic re-renders of question containers so time & bookmark pills always reappear
    const targets = ["questionsContainer", "questionsFeed", "quizWorkspace"]
      .map(id => document.getElementById(id))
      .filter(Boolean);
    if (targets.length && typeof MutationObserver !== "undefined") {
      let mutDebounce = null;
      const obs = new MutationObserver(() => {
        if (customState) return;
        if (mutDebounce) clearTimeout(mutDebounce);
        mutDebounce = setTimeout(() => {
          decorateAllVisibleCards();
          ensureActiveQuestionKey();
          renderTrackerBar();
        }, 50);
      });
      targets.forEach(t => obs.observe(t, { childList: true, subtree: false }));
    }
  }

  function applyFallbackAnswers(fallbackMap) {
    if (!fallbackMap || typeof fallbackMap !== "object") return;
    const keys = Object.keys(fallbackMap);
    if (!keys.length) return;
    sqIsRestoring = true;
    try {
      keys.forEach(qKey => {
        const letter = fallbackMap[qKey];
        if (!letter) return;
        const rawId = qKey.replace(/^q:/, "");
        const numId = /^\d+$/.test(rawId) ? parseInt(rawId, 10) : rawId;
        if (typeof window.selectOption === "function" && document.getElementById("qCard_" + rawId)) {
          window.selectOption(numId, letter);
        } else if (typeof window.handleAnswerSelect === "function") {
          window.handleAnswerSelect(numId, letter);
        } else if (typeof window.handleOptionClick === "function") {
          window.handleOptionClick(numId, letter);
        }
      });
    } catch (e) {}
    sqIsRestoring = false;
  }

  function highlightResumedElement(el, qNum) {
    if (!el) return;
    document.querySelectorAll(".sq-resume-highlight").forEach(n => n.classList.remove("sq-resume-highlight"));
    document.querySelectorAll(".sq-resume-banner").forEach(n => n.remove());
    const banner = document.createElement("div");
    banner.className = "sq-resume-banner";
    banner.innerHTML = `<span>&#128278; Resumed Bookmarked Question #${esc(qNum)}</span><button type="button" onclick="this.parentElement.remove()" style="background:none;border:none;font-weight:800;cursor:pointer;color:inherit;">&#10005;</button>`;
    el.insertBefore(banner, el.firstChild);
    el.classList.add("sq-resume-highlight");
    const scrollTarget = () => {
      try {
        const bar = document.getElementById("sq-tracker-bar");
        const offset = (bar ? bar.offsetHeight : 44) + 18;
        const runner = document.getElementById("sq-custom-runner");
        if (customState && runner && !runner.classList.contains("sq-hidden")) {
          const rTop = el.getBoundingClientRect().top - runner.getBoundingClientRect().top + runner.scrollTop - offset;
          runner.scrollTo({ top: Math.max(0, rTop), behavior: "auto" });
        } else {
          const top = el.getBoundingClientRect().top + window.scrollY - offset;
          window.scrollTo({ top: Math.max(0, top), behavior: "auto" });
        }
      } catch (e) {}
    };
    setTimeout(scrollTarget, 160);
    setTimeout(scrollTarget, 340);
  }

  function resumeToBookmark(rec) {
    if (!rec || !rec.lastAttempted) return;
    const bm = rec.lastAttempted;

    // If nativeStorage from user's account differs from current browser localStorage (e.g. another device or switched ID), restore & reload once
    if (rec.nativeStorage && typeof rec.nativeStorage === "object" && !window.location.search.includes("sq_restored=1")) {
      let needsReload = false;
      Object.keys(rec.nativeStorage).forEach(k => {
        try {
          if (localStorage.getItem(k) !== rec.nativeStorage[k]) {
            let valToWrite = rec.nativeStorage[k];
            const single = detectSingleCardPortal();
            if (single && single.key === k && bm.loc) {
              try {
                const parsed = JSON.parse(valToWrite);
                if (single.kind === "VISION_DATA" && bm.loc.testIdx !== undefined) {
                  parsed.testIdx = bm.loc.testIdx;
                  parsed.qIdx = bm.loc.qIdx || 0;
                } else if (bm.loc.chapterIdx !== undefined) {
                  parsed.chapterIdx = bm.loc.chapterIdx;
                  parsed.drillIdx = bm.loc.drillIdx || 0;
                  parsed.qIdx = bm.loc.qIdx || 0;
                  if (bm.loc.viewMode) parsed.viewMode = bm.loc.viewMode;
                }
                valToWrite = JSON.stringify(parsed);
              } catch (e) {}
            }
            localStorage.setItem(k, valToWrite);
            needsReload = true;
          }
        } catch (e) {}
      });
      if (needsReload) {
        const sep = window.location.search ? "&" : "?";
        window.location.replace(window.location.pathname + window.location.search + sep + "sq_restored=1");
        return;
      }
    }

    // Resume Custom Mode if bookmarked in Custom Mode
    if (bm.mode === "custom" && rec.customSnapshot && Array.isArray(rec.customSnapshot.questionUids)) {
      const snap = rec.customSnapshot;
      const uidMap = new Map(NORMALIZED_QUESTIONS.map(q => [q.uid, q]));
      const qs = snap.questionUids.map(u => uidMap.get(u)).filter(Boolean);
      if (qs.length) {
        customState = {
          questions: qs,
          minutes: snap.minutes || Math.round(qs.length * MINUTES_PER_Q),
          totalSeconds: snap.totalSeconds || Math.round(qs.length * MINUTES_PER_Q * 60),
          remainingSeconds: Math.max(1, Number(snap.remainingSeconds) || Math.round(qs.length * MINUTES_PER_Q * 60)),
          gradingMode: snap.gradingMode || "exam",
          submitted: Boolean(snap.submitted),
          answers: snap.answers || {},
          pendingMulti: {}
        };
        document.getElementById("sq-custom-modal").classList.add("sq-hidden");
        document.getElementById("sq-custom-runner").classList.remove("sq-hidden");
        syncTrackerBarPosition(true);
        renderRunner();
        if (!customState.submitted) startRunnerTimer();
        renderTrackerBar();
        const targetUid = (bm.loc && bm.loc.customUid) || parseInt(String(bm.qKey || "").replace(/^c:/, ""), 10);
        const card = document.getElementById("sq-q-" + targetUid);
        highlightResumedElement(card, bm.qNum);
        return;
      }
    }

    // Normal mode resume
    if (rec.fallbackAnswers) {
      applyFallbackAnswers(rec.fallbackAnswers);
    }

    const single = detectSingleCardPortal();
    if (single && bm.loc) {
      if (single.kind === "VISION_DATA") {
        const sel = document.getElementById("testSelect");
        if (sel && bm.loc.testIdx !== undefined) {
          sel.value = String(bm.loc.testIdx);
          if (typeof sel.onchange === "function") sel.onchange();
          else sel.dispatchEvent(new Event("change"));
        }
        setTimeout(() => {
          const btns = document.querySelectorAll("#questionGrid button");
          const qi = Number(bm.loc.qIdx) || 0;
          if (btns[qi]) btns[qi].click();
          const ws = document.querySelector("#quizWorkspace .card") || document.getElementById("quizWorkspace");
          highlightResumedElement(ws, bm.qNum);
        }, 60);
        return;
      } else {
        const cSel = document.getElementById("chapterSelect");
        if (cSel && bm.loc.chapterIdx !== undefined) {
          cSel.value = String(bm.loc.chapterIdx);
          if (typeof cSel.onchange === "function") cSel.onchange();
          else cSel.dispatchEvent(new Event("change"));
        }
        setTimeout(() => {
          const dBtns = document.querySelectorAll("#drillPills button");
          const di = Number(bm.loc.drillIdx) || 0;
          if (dBtns[di]) dBtns[di].click();
          setTimeout(() => {
            const qBtns = document.querySelectorAll("#questionGrid button");
            const qi = Number(bm.loc.qIdx) || 0;
            if (qBtns[qi]) qBtns[qi].click();
            const ws = document.querySelector("#quizWorkspace .card") || document.getElementById("quizWorkspace");
            highlightResumedElement(ws, bm.qNum);
          }, 60);
        }, 60);
        return;
      }
    }

    // Reset status/search filters if needed so bookmarked question is visible
    const stFilter = document.getElementById("statusFilter");
    if (stFilter && stFilter.value !== "all") {
      stFilter.value = "all";
      stFilter.dispatchEvent(new Event("change"));
    }
    if (typeof window.setFilter === "function") {
      try { window.setFilter("all"); } catch (e) {}
    }
    const tSearch = document.getElementById("topicSearchInput");
    if (tSearch && tSearch.value) {
      tSearch.value = "";
      if (typeof window.onTopicFilterChange === "function") {
        try { window.onTopicFilterChange(""); } catch (e) {}
      }
    }
    const sInput = document.getElementById("searchInput");
    if (sInput && sInput.value) {
      sInput.value = "";
      sInput.dispatchEvent(new Event("input"));
    }

    const rawId = String(bm.qKey || "").replace(/^q:/, "");
    const foundQ = findQuestionLookup(rawId);
    const urlMode = new URLSearchParams(window.location.search).get("sq_mode");
    const targetBrowseMode = (urlMode === "year" || urlMode === "topic")
      ? urlMode
      : ((bm.loc && bm.loc.browseMode) || null);

    if (typeof window.switchBrowseMode === "function" && targetBrowseMode) {
      try { window.switchBrowseMode(targetBrowseMode); } catch (e) {}
    }

    let targetSec = (bm.loc && bm.loc.section) || bm.section || "";
    if (targetBrowseMode === "topic") {
      targetSec = (bm.loc && bm.loc.topicSection) || (foundQ && foundQ.q.topicSection) || targetSec;
    } else if (targetBrowseMode === "year") {
      targetSec = (bm.loc && bm.loc.yearSection) || (foundQ && foundQ.q.yearSection) || (foundQ && foundQ.q.group) || targetSec;
    } else if (foundQ && foundQ.q.group) {
      targetSec = (bm.loc && bm.loc.section) || foundQ.q.group;
    }

    // Switch section in QUIZ_DATA / UPSC 24 Years / MPPSC / UPPSC templates
    if (targetSec) {
      if (typeof window.switchSection === "function") {
        try { window.switchSection(targetSec); } catch (e) {}
      } else {
        const navBtns = document.querySelectorAll("#sectionNav button, #section-nav button");
        for (let i = 0; i < navBtns.length; i++) {
          if ((navBtns[i].textContent || "").includes(targetSec)) {
            navBtns[i].click();
            break;
          }
        }
      }
    }

    // Paginated Disha portals
    if (typeof window.goToPage === "function") {
      const chAll = document.querySelector('#chapterBar button');
      if (chAll && /all/i.test(chAll.textContent || "")) chAll.click();
      const found = findQuestionLookup(rawId);
      const page = (bm.loc && bm.loc.page) || (found ? (Math.floor(found.idx / 50) + 1) : 1);
      try { window.goToPage(page); } catch (e) {}
    } else {
      const chAll = document.querySelector('#chapterBar button');
      if (chAll && /all/i.test(chAll.textContent || "") && !getCardElementByRawId(rawId)) {
        chAll.click();
      }
    }

    setTimeout(() => {
      decorateAllVisibleCards();
      const cardEl = getCardElementByRawId(rawId);
      if (cardEl) {
        highlightResumedElement(cardEl, bm.qNum);
      }
    }, 90);
  }

  function setupAuthAndResumeIntegration() {
    const checkAuthReady = () => {
      if (!window.SQAuth) {
        setTimeout(checkAuthReady, 40);
        return;
      }
      window.SQAuth.ready().then(() => {
        hydrateTrackerFromUser(window.SQAuth.getProgress());
        const savedRec = window.SQAuth.getProgress().tests[sqTracker.testId];
        if (savedRec && savedRec.fallbackAnswers && !window.location.search.includes("sq_resume=1")) {
          applyFallbackAnswers(savedRec.fallbackAnswers);
        }
        decorateAllVisibleCards();
        renderTrackerBar();

        const params = new URLSearchParams(window.location.search);
        if ((params.get("sq_resume") === "1" || params.get("sq_restored") === "1") && savedRec && savedRec.lastAttempted) {
          resumeToBookmark(savedRec);
        }
      });

      window.SQAuth.onAuthChange((user, prog) => {
        hydrateTrackerFromUser(prog);
        if (sqPendingAuthSave && user) {
          sqPendingAuthSave = false;
          persistProgress({ immediate: true });
        } else {
          renderTrackerBar();
          decorateAllVisibleCards();
        }
      });
    };
    checkAuthReady();

    // Flush progress & last attempted bookmark if user accidentally closes tab/window
    const flushOnExit = () => {
      if (!sqTracker) return;
      if (sqTracker.lastAttempted || Object.keys(sqTracker.questionTimes).length > 0 || sqTracker.activeQKey) {
        if (!sqTracker.lastAttempted && sqTracker.activeQKey) {
          const found = findQuestionLookup(sqTracker.activeQKey.replace(/^q:/, ""));
          if (found) {
            const bMode = getActiveBrowseMode();
            const exitLoc = { section: found.q.group || found.q.section };
            if (found.q.yearSection) exitLoc.yearSection = found.q.yearSection;
            if (found.q.topicSection) exitLoc.topicSection = found.q.topicSection;
            if (bMode) exitLoc.browseMode = bMode;
            sqTracker.lastAttempted = {
              mode: "normal",
              qKey: sqTracker.activeQKey,
              qNum: found.q.qNum,
              section: (bMode === "topic" && found.q.topicSection) ? found.q.topicSection : (found.q.yearSection || found.q.section),
              label: `Q#${found.q.qNum} • ${found.q.section}`,
              loc: exitLoc,
              updatedAt: new Date().toISOString()
            };
          }
        }
        persistProgress({ beacon: true });
      }
    };
    window.addEventListener("pagehide", flushOnExit);
    window.addEventListener("beforeunload", flushOnExit);
  }

  function boot() {
    installStorageMonitor();
    NORMALIZED_QUESTIONS = extractQuestions();
    const seen = new Set();
    NORMALIZED_QUESTIONS.forEach(q => {
      if (!seen.has(q.group)) {
        seen.add(q.group);
        SECTIONS.push(q.group);
      }
    });
    initTrackerState();
    injectPortalBar();
    injectTrackerBar();
    injectModalAndRunner();
    attachNormalModeObservers();
    decorateAllVisibleCards();
    renderTrackerBar();
    startQuestionStopwatch();
    if (!window.__SQ_AUTH_LOADED__) {
      const authScript = document.createElement("script");
      authScript.src = ADDON_ASSETS_BASE + "/auth.js";
      document.body.appendChild(authScript);
    }
    setupAuthAndResumeIntegration();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
