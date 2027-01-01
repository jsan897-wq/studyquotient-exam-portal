/**
 * StudyQuotients.in — Account-Specific Highlights (v3)
 * ----------------------------------------------------
 * Connects directly to the EXISTING `assets/auth.js` Sign In button (#sq-auth-trigger-btn)
 * and `api/auth.php` session cookie (`sq_session`).
 *
 * - Adds ZERO extra Sign In buttons or login modals to the page.
 * - Highlighting toolbar & saved highlights drawer unlock strictly for whoever is signed in.
 */
(function () {
  if (window.__SQ_HL_V3__) return;
  window.__SQ_HL_V3__ = true;

  const IS_FILE = location.protocol === "file:";
  const API_URL = (location.pathname.includes("/other-books/") || location.pathname.includes("/tests/"))
    ? "../api/auth_highlights.php"
    : "api/auth_highlights.php";
  const PAGE_KEY = location.pathname.replace(/^\/+/, "") || "index.html";

  let currentUser = null;
  let highlights = [];
  let pendingSelection = null;
  let drawerScope = "all";
  let domApplyTimer = null;
  let lastTriggerText = "";

  const css = `
    mark.sq-hl {
      color: inherit;
      border-radius: 4px;
      padding: 1px 2px;
      cursor: pointer;
      transition: box-shadow 0.2s ease, filter 0.14s ease;
    }
    mark.sq-hl-yellow { background: rgba(253, 224, 71, 0.54); }
    mark.sq-hl-green  { background: rgba(134, 239, 172, 0.52); }
    mark.sq-hl-blue   { background: rgba(147, 197, 253, 0.54); }
    mark.sq-hl-pink   { background: rgba(249, 168, 212, 0.52); }
    body[data-theme="night"] mark.sq-hl-yellow { background: rgba(234, 179, 8, 0.40); color: #fffdf5; }
    body[data-theme="night"] mark.sq-hl-green  { background: rgba(34, 197, 94, 0.36); color: #f0fdf4; }
    body[data-theme="night"] mark.sq-hl-blue   { background: rgba(59, 130, 246, 0.38); color: #eff6ff; }
    body[data-theme="night"] mark.sq-hl-pink   { background: rgba(236, 72, 153, 0.36); color: #fdf2f8; }
    mark.sq-hl.sq-hl-flash { box-shadow: 0 0 0 3px #f59e0b; }

    /* Compact floating Highlights button — shown ONLY when signed in */
    #sqHlFab {
      position: fixed;
      right: 18px;
      bottom: 18px;
      z-index: 9985;
      display: none;
      align-items: center;
      gap: 7px;
      border: 1px solid var(--accent, #1f4e43);
      background: var(--accent, #1f4e43);
      color: #fffdf8;
      border-radius: 999px;
      padding: 9px 15px;
      font-size: 13px;
      font-weight: 700;
      font-family: var(--ui-font, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.24);
      cursor: pointer;
    }
    #sqHlFab.visible { display: inline-flex; }
    #sqHlFab:hover { filter: brightness(1.08); }
    .sq-hl-fab-count {
      background: rgba(255,255,255,0.22);
      border-radius: 999px;
      padding: 1px 7px;
      font-size: 11px;
    }

    /* Floating selection toolbar — ONLY shown to signed-in users */
    #sqHlToolbar {
      position: fixed;
      z-index: 9990;
      display: none;
      align-items: center;
      gap: 6px;
      background: #1f2937;
      color: #f9fafb;
      padding: 6px 10px;
      border-radius: 999px;
      box-shadow: 0 10px 26px rgba(0, 0, 0, 0.28);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 12px;
      transform: translate(-50%, -100%);
    }
    #sqHlToolbar.open { display: inline-flex; }
    .sq-hl-swatch {
      width: 20px;
      height: 20px;
      border-radius: 999px;
      border: 2px solid rgba(255,255,255,0.85);
      cursor: pointer;
      padding: 0;
      transition: transform 0.12s ease;
    }
    .sq-hl-swatch:hover { transform: scale(1.18); }
    .sq-hl-swatch.active { outline: 2px solid #fff; outline-offset: 1px; }
    .sq-hl-sw-yellow { background: #fde047; }
    .sq-hl-sw-green  { background: #86efac; }
    .sq-hl-sw-blue   { background: #93c5fd; }
    .sq-hl-sw-pink   { background: #f9a8d4; }
    .sq-hl-tb-note {
      border: 1px solid rgba(255,255,255,0.28);
      background: rgba(255,255,255,0.12);
      color: #fff;
      border-radius: 999px;
      padding: 3px 9px;
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
    }
    .sq-hl-tb-note:hover { background: rgba(255,255,255,0.24); }

    /* Note Modal */
    .sq-hl-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(15, 20, 28, 0.56);
      backdrop-filter: blur(4px);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
      z-index: 9996;
    }
    .sq-hl-backdrop.open { display: flex; }
    .sq-note-card {
      width: 100%;
      max-width: 400px;
      background: var(--bg-elev, #fffdf8);
      color: var(--ink, #221d16);
      border: 1px solid var(--line, #e2d6c3);
      border-radius: 18px;
      overflow: hidden;
      box-shadow: 0 22px 54px rgba(0, 0, 0, 0.32);
      font-family: var(--ui-font, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    }
    .sq-note-head {
      background: linear-gradient(135deg, #1f4e43, #316e5f);
      color: #fffdf8;
      padding: 14px 18px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .sq-note-head h3 { margin: 0; font-size: 17px; font-weight: 700; }
    .sq-close-x {
      background: rgba(255,255,255,0.16);
      border: none;
      color: #fff;
      width: 28px;
      height: 28px;
      border-radius: 999px;
      font-size: 18px;
      cursor: pointer;
    }
    .sq-note-body { padding: 16px 18px; }
    .sq-note-body textarea {
      width: 100%;
      padding: 9px 11px;
      border-radius: 9px;
      border: 1px solid var(--line, #e2d6c3);
      background: var(--bg, #f6f1e7);
      color: var(--ink, #221d16);
      font-size: 13.5px;
      font-family: inherit;
      outline: none;
    }
    .sq-note-save {
      width: 100%;
      border: none;
      background: #1f4e43;
      color: #fffdf8;
      padding: 10px 14px;
      border-radius: 10px;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
      margin-top: 10px;
    }

    /* Slide-in Highlights Drawer */
    #sqHlDrawer {
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      width: 390px;
      max-width: 95vw;
      background: var(--bg-elev, #fffdf8);
      color: var(--ink, #221d16);
      border-left: 1px solid var(--line, #e2d6c3);
      box-shadow: -12px 0 36px rgba(0,0,0,0.18);
      z-index: 9994;
      transform: translateX(102%);
      transition: transform 0.22s ease;
      display: flex;
      flex-direction: column;
      font-family: var(--ui-font, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    }
    #sqHlDrawer.open { transform: translateX(0); }
    .sq-drw-head {
      padding: 16px 18px;
      border-bottom: 1px solid var(--line, #e2d6c3);
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 10px;
      background: linear-gradient(135deg, var(--accent-soft, #e6f0ec), var(--bg-elev, #fffdf8));
    }
    .sq-drw-title { margin: 0; font-size: 18px; font-weight: 700; }
    .sq-drw-sub { font-size: 12px; color: var(--ink-muted, #615749); margin-top: 2px; }
    .sq-drw-tools {
      padding: 10px 16px;
      border-bottom: 1px solid var(--line, #e2d6c3);
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      align-items: center;
    }
    .sq-drw-list {
      flex: 1;
      overflow-y: auto;
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .sq-hl-card {
      background: var(--bg, #f6f1e7);
      border: 1px solid var(--line, #e2d6c3);
      border-left: 4px solid #eab308;
      border-radius: 11px;
      padding: 10px 12px;
      font-size: 13px;
    }
    .sq-hl-card.c-green { border-left-color: #22c55e; }
    .sq-hl-card.c-blue  { border-left-color: #3b82f6; }
    .sq-hl-card.c-pink  { border-left-color: #ec4899; }
    .sq-hl-card-sec {
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--ink-muted, #615749);
      margin-bottom: 4px;
      display: flex;
      justify-content: space-between;
      gap: 8px;
    }
    .sq-hl-card-txt { line-height: 1.45; color: var(--ink, #221d16); }
    .sq-hl-card-note {
      margin-top: 6px;
      font-size: 12px;
      color: var(--accent, #1f4e43);
      background: var(--accent-soft, #e6f0ec);
      padding: 5px 8px;
      border-radius: 6px;
    }
    .sq-hl-dot {
      width: 13px;
      height: 13px;
      border-radius: 999px;
      border: 1.5px solid rgba(0,0,0,0.18);
      cursor: pointer;
      padding: 0;
    }
    .sq-hl-card-foot {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 8px;
      font-size: 11px;
      color: var(--ink-muted, #615749);
      gap: 6px;
      flex-wrap: wrap;
    }
    .sq-hl-mini-btn {
      border: 1px solid var(--line, #cbd5e1);
      background: var(--bg-elev, #fff);
      color: var(--ink, #221d16);
      border-radius: 7px;
      padding: 3px 8px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
    }
    .sq-hl-mini-btn.active {
      background: var(--accent, #1f4e43);
      border-color: var(--accent, #1f4e43);
      color: #fff;
    }
    .sq-hl-mini-btn:hover { border-color: var(--accent, #1f4e43); }
    .sq-hl-mini-btn.del:hover { border-color: #b91c1c; color: #b91c1c; }

    #sqToast {
      position: fixed;
      bottom: 72px;
      left: 50%;
      transform: translateX(-50%) translateY(14px);
      background: #1f2937;
      color: #fff;
      font-size: 12.5px;
      font-weight: 600;
      padding: 8px 16px;
      border-radius: 999px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.28);
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.18s ease, transform 0.18s ease;
      z-index: 9999;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    #sqToast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
  `;
  const styleEl = document.createElement("style");
  styleEl.textContent = css;
  document.head.appendChild(styleEl);

  function esc(s) {
    return String(s).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }
  function toast(msg) {
    let el = document.getElementById("sqToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "sqToast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("show"), 2600);
  }
  function resolvePageHref(page) {
    const clean = String(page || "index.html").replace(/^\/+/, "");
    return (location.pathname.includes("/other-books/") || location.pathname.includes("/tests/"))
      ? "../" + clean
      : clean;
  }

  async function apiCall(action, method = "GET", payload = null) {
    if (IS_FILE) return { ok: true, user: null, highlights: [] };
    const url = method === "GET" ? `${API_URL}?action=${encodeURIComponent(action)}` : API_URL;
    const opts = { method, credentials: "same-origin" };
    if (method === "POST") {
      opts.headers = { "Content-Type": "application/json" };
      opts.body = JSON.stringify(Object.assign({ action }, payload || {}));
    }
    const r = await fetch(url, opts);
    const d = await r.json().catch(() => ({ ok: false, error: "Server error" }));
    if (!r.ok && d.ok !== false) d.ok = false;
    return d;
  }

  // ---- UI Elements (NO duplicate Sign In button!) ----
  const fab = document.createElement("button");
  fab.type = "button";
  fab.id = "sqHlFab";
  fab.innerHTML = `&#9998; My Highlights <span class="sq-hl-fab-count" id="sqHlFabCount">0</span>`;
  document.body.appendChild(fab);

  const tb = document.createElement("div");
  tb.id = "sqHlToolbar";
  tb.innerHTML = `
    <span style="opacity:.82; padding:0 3px;">Highlight:</span>
    <button type="button" class="sq-hl-swatch sq-hl-sw-yellow" data-c="yellow" title="Yellow"></button>
    <button type="button" class="sq-hl-swatch sq-hl-sw-green"  data-c="green"  title="Green"></button>
    <button type="button" class="sq-hl-swatch sq-hl-sw-blue"   data-c="blue"   title="Blue"></button>
    <button type="button" class="sq-hl-swatch sq-hl-sw-pink"   data-c="pink"   title="Pink"></button>
    <button type="button" class="sq-hl-tb-note" id="sqTbNoteBtn">+ Note</button>
  `;
  document.body.appendChild(tb);

  const noteBackdrop = document.createElement("div");
  noteBackdrop.className = "sq-hl-backdrop";
  noteBackdrop.innerHTML = `
    <div class="sq-note-card" role="dialog" aria-modal="true">
      <div class="sq-note-head">
        <h3 id="sqNoteModalTitle">Save Highlight &amp; Note</h3>
        <button type="button" class="sq-close-x" id="sqNoteClose">&times;</button>
      </div>
      <div class="sq-note-body">
        <div id="sqNoteQuote" style="font-size:13px; background:var(--bg,#f6f1e7); padding:9px 11px; border-radius:8px; border-left:3px solid #eab308; margin-bottom:10px; max-height:110px; overflow-y:auto;"></div>
        <div style="margin-bottom:10px;">
          <div style="font-size:11.5px; font-weight:600; color:var(--ink-muted,#615749); margin-bottom:5px;">Highlight Color</div>
          <div style="display:flex; gap:8px;">
            <button type="button" class="sq-hl-swatch sq-hl-sw-yellow" data-nc="yellow"></button>
            <button type="button" class="sq-hl-swatch sq-hl-sw-green"  data-nc="green"></button>
            <button type="button" class="sq-hl-swatch sq-hl-sw-blue"   data-nc="blue"></button>
            <button type="button" class="sq-hl-swatch sq-hl-sw-pink"   data-nc="pink"></button>
          </div>
        </div>
        <div style="font-size:11.5px; font-weight:600; color:var(--ink-muted,#615749); margin-bottom:4px;">Personal Note (optional)</div>
        <textarea id="sqNoteText" rows="3" placeholder="Write your note or key takeaway..."></textarea>
        <button type="button" class="sq-note-save" id="sqSaveNoteSubmit">Save to My Account</button>
      </div>
    </div>
  `;
  document.body.appendChild(noteBackdrop);

  const drawer = document.createElement("aside");
  drawer.id = "sqHlDrawer";
  drawer.innerHTML = `
    <div class="sq-drw-head">
      <div>
        <h3 class="sq-drw-title" id="sqDrwName">My Highlights</h3>
        <div class="sq-drw-sub" id="sqDrwUserInfo"></div>
      </div>
      <button type="button" class="sq-close-x" id="sqDrwClose" style="background:var(--bg-soft,#efe7d8); color:var(--ink,#221d16);">&times;</button>
    </div>
    <div class="sq-drw-tools">
      <button type="button" class="sq-hl-mini-btn active" data-scope="all">All Pages</button>
      <button type="button" class="sq-hl-mini-btn" data-scope="page">This Page</button>
      <button type="button" class="sq-hl-mini-btn" id="sqExportHlBtn">Export .txt</button>
    </div>
    <div style="padding:8px 16px; font-size:11.5px; color:var(--ink-muted,#615749); background:var(--bg,#f6f1e7); border-bottom:1px solid var(--line,#e2d6c3);">
      &#9998; Select any text anywhere on the page to highlight &amp; save to your signed-in account.
    </div>
    <div class="sq-drw-list" id="sqDrwList"></div>
  `;
  document.body.appendChild(drawer);

  // ---- Highlight Marks ----
  function clearDomMarks() {
    document.querySelectorAll("mark.sq-hl").forEach(m => {
      const parent = m.parentNode;
      if (!parent) return;
      while (m.firstChild) parent.insertBefore(m.firstChild, m);
      parent.removeChild(m);
      parent.normalize();
    });
  }

  function applyMarkForText(h) {
    if (!h.text || h.text.length < 2) return;
    if (document.querySelector(`mark.sq-hl[data-hl-id="${CSS.escape(h.id)}"]`)) return;
    const target = h.text.trim();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (p.closest("#sqHlToolbar, #sqHlDrawer, .sq-hl-backdrop, #sq-auth-backdrop, script, style, textarea, input, select, mark.sq-hl")) {
          return NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue && node.nodeValue.includes(target)
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP;
      }
    });
    const textNode = walker.nextNode();
    if (!textNode) return;
    const idx = textNode.nodeValue.indexOf(target);
    if (idx < 0) return;
    try {
      const range = document.createRange();
      range.setStart(textNode, idx);
      range.setEnd(textNode, idx + target.length);
      const mark = document.createElement("mark");
      mark.className = `sq-hl sq-hl-${h.color || "yellow"}`;
      mark.dataset.hlId = h.id;
      mark.title = h.note ? `Note: ${h.note}` : "Click to manage highlight";
      mark.addEventListener("click", (e) => {
        e.stopPropagation();
        drawer.classList.add("open");
        renderDrawerList();
      });
      range.surroundContents(mark);
    } catch {
      // Cross-element selection stays accessible in drawer
    }
  }

  function applyAllHighlights() {
    clearDomMarks();
    if (!currentUser) return;
    highlights.filter(h => (h.page || "") === PAGE_KEY).forEach(applyMarkForText);
  }

  function findSectionTitle(node) {
    let el = node && node.nodeType === 1 ? node : node?.parentElement;
    while (el && el !== document.body) {
      const h = el.querySelector?.("h1, h2, h3");
      if (h && h.textContent.trim()) return h.textContent.trim().slice(0, 100);
      el = el.parentElement;
    }
    return document.title.slice(0, 90);
  }

  const COLOR_HEX = { yellow: "#fde047", green: "#86efac", blue: "#93c5fd", pink: "#f9a8d4" };
  const sqHlFabCount = document.getElementById("sqHlFabCount");
  const sqDrwName = document.getElementById("sqDrwName");
  const sqDrwUserInfo = document.getElementById("sqDrwUserInfo");
  const sqDrwList = document.getElementById("sqDrwList");

  function syncUI() {
    if (currentUser) {
      fab.classList.add("visible");
      sqHlFabCount.textContent = String(highlights.length);
      sqDrwName.textContent = `${currentUser.name}'s Highlights`;
      const idText = currentUser.email || currentUser.phone || currentUser.provider;
      sqDrwUserInfo.textContent = `${idText} · ${highlights.length} saved`;
    } else {
      fab.classList.remove("visible");
      drawer.classList.remove("open");
      tb.classList.remove("open");
    }
    renderDrawerList();
    applyAllHighlights();
  }

  function renderDrawerList() {
    const shown = drawerScope === "page"
      ? highlights.filter(h => (h.page || "") === PAGE_KEY)
      : highlights;

    if (!shown.length) {
      sqDrwList.innerHTML = `<div style="text-align:center; padding:28px 12px; color:var(--ink-muted,#615749); font-size:13px;">
        <strong>No saved highlights ${drawerScope === "page" ? "on this page" : "yet"}.</strong><br/>Select any text to highlight &amp; save it to your account.
      </div>`;
      return;
    }

    sqDrwList.innerHTML = shown.slice().reverse().map(h => {
      const samePage = (h.page || "") === PAGE_KEY;
      const dots = ["yellow", "green", "blue", "pink"].map(c =>
        `<button type="button" class="sq-hl-dot" data-recolor="${esc(h.id)}" data-color="${c}" style="background:${COLOR_HEX[c]}; ${h.color === c ? "outline:2px solid #1f4e43;" : ""}" title="Switch to ${c}"></button>`
      ).join("");
      return `
      <div class="sq-hl-card c-${esc(h.color || "yellow")}">
        <div class="sq-hl-card-sec">
          <span>${esc(h.section || h.page || "Section")}</span>
          <span style="display:inline-flex; gap:4px;">${dots}</span>
        </div>
        <div class="sq-hl-card-txt">&ldquo;${esc(h.text)}&rdquo;</div>
        ${h.note ? `<div class="sq-hl-card-note">&#128221; ${esc(h.note)}</div>` : ""}
        <div class="sq-hl-card-foot">
          <span>${h.createdAt ? new Date(h.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : ""}</span>
          <div style="display:flex; gap:5px; flex-wrap:wrap;">
            <button type="button" class="sq-hl-mini-btn" data-edit="${esc(h.id)}">${h.note ? "Edit Note" : "+ Note"}</button>
            ${samePage
              ? `<button type="button" class="sq-hl-mini-btn" data-jump="${esc(h.id)}">Jump</button>`
              : `<a class="sq-hl-mini-btn" href="${esc(resolvePageHref(h.page))}">Open Page &rarr;</a>`}
            <button type="button" class="sq-hl-mini-btn del" data-del="${esc(h.id)}">Delete</button>
          </div>
        </div>
      </div>`;
    }).join("");

    sqDrwList.querySelectorAll("[data-recolor]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const res = await apiCall("update_highlight", "POST", { id: btn.dataset.recolor, color: btn.dataset.color });
        if (res.ok) {
          const it = highlights.find(x => x.id === btn.dataset.recolor);
          if (it) it.color = btn.dataset.color;
          syncUI();
        }
      });
    });
    sqDrwList.querySelectorAll("[data-edit]").forEach(btn => {
      btn.addEventListener("click", () => {
        const h = highlights.find(x => x.id === btn.dataset.edit);
        if (h) openNoteModalForEdit(h);
      });
    });
    sqDrwList.querySelectorAll("[data-jump]").forEach(btn => {
      btn.addEventListener("click", () => {
        const mark = document.querySelector(`mark.sq-hl[data-hl-id="${CSS.escape(btn.dataset.jump)}"]`);
        if (mark) {
          drawer.classList.remove("open");
          mark.scrollIntoView({ behavior: "smooth", block: "center" });
          mark.classList.add("sq-hl-flash");
          setTimeout(() => mark.classList.remove("sq-hl-flash"), 1600);
        } else {
          toast("Open the matching book chapter to see it highlighted inline.");
        }
      });
    });
    sqDrwList.querySelectorAll("[data-del]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.del;
        const res = await apiCall("delete_highlight", "POST", { id });
        if (res.ok) {
          highlights = highlights.filter(h => h.id !== id);
          syncUI();
          toast("Highlight removed");
        } else {
          toast(res.error || "Could not delete highlight");
        }
      });
    });
  }

  fab.addEventListener("click", () => { drawer.classList.add("open"); renderDrawerList(); });
  document.getElementById("sqDrwClose").addEventListener("click", () => drawer.classList.remove("open"));
  drawer.querySelectorAll("[data-scope]").forEach(btn => {
    btn.addEventListener("click", () => {
      drawerScope = btn.dataset.scope;
      drawer.querySelectorAll("[data-scope]").forEach(b => b.classList.toggle("active", b.dataset.scope === drawerScope));
      renderDrawerList();
    });
  });

  document.getElementById("sqExportHlBtn").addEventListener("click", () => {
    if (!highlights.length) return toast("No highlights to export.");
    const lines = highlights.map((h, i) =>
      `${i + 1}. [${(h.color || "yellow").toUpperCase()}] (${h.section || h.page})\n   "${h.text}"${h.note ? "\n   Note: " + h.note : ""}`
    ).join("\n\n");
    const header = `StudyQuotients.in — Saved Highlights\nAccount: ${currentUser?.name || ""}\nExported: ${new Date().toLocaleString("en-IN")}\n${"=".repeat(50)}\n\n`;
    const blob = new Blob([header + lines], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "studyquotients-highlights.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  });

  // ---- Selection Toolbar (STRICTLY ONLY for signed-in users) ----
  document.addEventListener("mouseup", () => {
    if (!currentUser) {
      tb.classList.remove("open");
      return;
    }
    setTimeout(() => {
      const sel = window.getSelection();
      const txt = (sel ? sel.toString() : "").trim();
      if (!txt || txt.length < 3) { tb.classList.remove("open"); return; }
      const anchorEl = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
      if (anchorEl && anchorEl.closest("#sqHlToolbar, #sqHlDrawer, .sq-hl-backdrop, #sq-auth-backdrop, input, textarea, select")) {
        tb.classList.remove("open");
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) return;
      pendingSelection = { text: txt.slice(0, 1500), section: findSectionTitle(sel.anchorNode) };
      tb.style.left = Math.min(window.innerWidth - 110, Math.max(110, rect.left + rect.width / 2)) + "px";
      tb.style.top = Math.max(52, rect.top - 10) + "px";
      tb.classList.add("open");
    }, 10);
  });
  document.addEventListener("mousedown", (e) => {
    if (!e.target.closest("#sqHlToolbar")) tb.classList.remove("open");
  });

  async function savePendingHighlight(color, note = "") {
    if (!pendingSelection || !currentUser) return;
    const res = await apiCall("save_highlight", "POST", {
      text: pendingSelection.text,
      section: pendingSelection.section,
      page: PAGE_KEY,
      color,
      note
    });
    tb.classList.remove("open");
    window.getSelection()?.removeAllRanges();
    if (!res.ok) { toast(res.error || "Could not save highlight."); return; }
    highlights.push(res.highlight);
    syncUI();
    toast("Saved to your account highlights ✓");
  }

  tb.querySelectorAll("[data-c]").forEach(btn => {
    btn.addEventListener("click", (e) => { e.preventDefault(); savePendingHighlight(btn.dataset.c, ""); });
  });

  // ---- Note Modal ----
  let chosenNoteColor = "yellow";
  let editingHighlightId = null;
  const sqNoteModalTitle = document.getElementById("sqNoteModalTitle");
  const sqNoteQuote = document.getElementById("sqNoteQuote");
  const sqNoteText = document.getElementById("sqNoteText");
  function setNoteColorUI(c) {
    chosenNoteColor = c;
    noteBackdrop.querySelectorAll("[data-nc]").forEach(b => b.classList.toggle("active", b.dataset.nc === c));
  }
  function openNoteModalForEdit(h) {
    editingHighlightId = h.id;
    sqNoteModalTitle.textContent = "Edit Highlight Note";
    sqNoteQuote.textContent = "“" + h.text + "”";
    sqNoteText.value = h.note || "";
    setNoteColorUI(h.color || "yellow");
    noteBackdrop.classList.add("open");
    sqNoteText.focus();
  }
  document.getElementById("sqTbNoteBtn").addEventListener("click", () => {
    if (!pendingSelection || !currentUser) return;
    editingHighlightId = null;
    tb.classList.remove("open");
    sqNoteModalTitle.textContent = "Save Highlight & Note";
    sqNoteQuote.textContent = "“" + pendingSelection.text + "”";
    sqNoteText.value = "";
    setNoteColorUI("yellow");
    noteBackdrop.classList.add("open");
    sqNoteText.focus();
  });
  noteBackdrop.querySelectorAll("[data-nc]").forEach(btn => btn.addEventListener("click", () => setNoteColorUI(btn.dataset.nc)));
  document.getElementById("sqNoteClose").addEventListener("click", () => noteBackdrop.classList.remove("open"));
  noteBackdrop.addEventListener("click", (e) => { if (e.target === noteBackdrop) noteBackdrop.classList.remove("open"); });
  document.getElementById("sqSaveNoteSubmit").addEventListener("click", async () => {
    if (editingHighlightId) {
      const res = await apiCall("update_highlight", "POST", { id: editingHighlightId, note: sqNoteText.value.trim(), color: chosenNoteColor });
      if (res.ok) {
        const it = highlights.find(x => x.id === editingHighlightId);
        if (it) { it.note = res.highlight.note; it.color = res.highlight.color; }
        syncUI();
        toast("Highlight updated ✓");
      }
      editingHighlightId = null;
    } else {
      await savePendingHighlight(chosenNoteColor, sqNoteText.value.trim());
    }
    noteBackdrop.classList.remove("open");
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { noteBackdrop.classList.remove("open"); drawer.classList.remove("open"); tb.classList.remove("open"); }
  });

  // ---- Sync seamlessly with the EXISTING assets/auth.js trigger button ----
  async function refreshSession() {
    const res = await apiCall("me", "GET");
    if (res && res.ok && res.user) {
      currentUser = res.user;
      highlights = Array.isArray(res.highlights) ? res.highlights : [];
    } else {
      currentUser = null;
      highlights = [];
    }
    syncUI();
  }

  // Watch for login / logout updates made inside the existing auth.js modal + dynamic chapter swaps
  const observer = new MutationObserver(() => {
    const trig = document.getElementById("sq-auth-trigger-btn");
    const t = trig ? trig.textContent.trim() : "";
    if (t && t !== lastTriggerText) {
      lastTriggerText = t;
      refreshSession();
      return;
    }
    if (currentUser && highlights.length) {
      clearTimeout(domApplyTimer);
      domApplyTimer = setTimeout(() => {
        highlights.filter(h => (h.page || "") === PAGE_KEY).forEach(applyMarkForText);
      }, 320);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });

  // Initial sync
  refreshSession();
})();
