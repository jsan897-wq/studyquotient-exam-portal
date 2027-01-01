(function () {
  if (window.__SQ_AUTH_LOADED__) return;
  window.__SQ_AUTH_LOADED__ = true;

  var scriptEl = document.currentScript;
  var scriptSrc = scriptEl ? scriptEl.src : "";
  var assetsBase = scriptSrc
    ? scriptSrc.replace(/\/auth\.js(\?.*)?$/i, "")
    : (window.location.pathname.indexOf("/tests/") !== -1 || window.location.pathname.indexOf("/other-books/") !== -1
        ? "../assets"
        : "assets");
  var siteBase = assetsBase.replace(/\/assets$/i, "");
  var apiUrl = siteBase + "/api/auth.php";

  var LOCAL_ACCOUNTS_KEY = "sq_local_accounts_v1";
  var LOCAL_SESSION_KEY = "sq_local_session_v1";
  var PROGRESS_KEY_PREFIX = "sq_user_progress_v1_";

  var state = {
    serverAvailable: false,
    googleConfigured: false,
    googleClientId: "",
    user: null,
    activeTab: "google",
    emailMode: "login",
    phoneMode: "login",
    error: "",
    notice: ""
  };

  var initPromise = null;
  var authListeners = [];
  var syncTimer = null;

  function notifyAuthListeners() {
    var prog = getProgress();
    authListeners.forEach(function (fn) {
      try { fn(state.user, prog); } catch (e) {}
    });
  }

  function currentProgressKey() {
    return PROGRESS_KEY_PREFIX + (state.user && state.user.uid ? state.user.uid : "guest");
  }

  function emptyProgress() {
    return { tests: {}, lastTestId: null, updatedAt: null };
  }

  function readProgressStore(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return emptyProgress();
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return emptyProgress();
      if (!parsed.tests || typeof parsed.tests !== "object") parsed.tests = {};
      return parsed;
    } catch (e) {
      return emptyProgress();
    }
  }

  function writeProgressStore(key, prog) {
    try {
      localStorage.setItem(key, JSON.stringify(prog));
    } catch (e) {}
  }

  function mergeProgressObjects(localProg, serverProg) {
    var a = (localProg && localProg.tests) ? localProg : emptyProgress();
    var b = (serverProg && serverProg.tests) ? serverProg : emptyProgress();
    var merged = { tests: {}, lastTestId: null, updatedAt: a.updatedAt || b.updatedAt || null };
    var keys = Object.keys(a.tests).concat(Object.keys(b.tests));
    keys.forEach(function (k) {
      var ta = a.tests[k];
      var tb = b.tests[k];
      if (ta && !tb) merged.tests[k] = ta;
      else if (!ta && tb) merged.tests[k] = tb;
      else if (ta && tb) {
        var tsA = Date.parse(ta.updatedAt || 0) || 0;
        var tsB = Date.parse(tb.updatedAt || 0) || 0;
        merged.tests[k] = tsA >= tsB ? ta : tb;
      }
    });
    var bestId = null;
    var bestTs = -1;
    Object.keys(merged.tests).forEach(function (k) {
      var rec = merged.tests[k];
      var ts = Date.parse((rec && (rec.lastAttempted && rec.lastAttempted.updatedAt || rec.updatedAt)) || 0) || 0;
      if (ts >= bestTs) {
        bestTs = ts;
        bestId = k;
      }
    });
    merged.lastTestId = bestId || a.lastTestId || b.lastTestId || null;
    return merged;
  }

  function getProgress() {
    var key = currentProgressKey();
    var localProg = readProgressStore(key);
    if (state.user && state.user.progress && typeof state.user.progress === "object") {
      var merged = mergeProgressObjects(localProg, state.user.progress);
      return merged;
    }
    return localProg;
  }

  function syncProgressToServer(prog, useBeacon) {
    if (!state.serverAvailable || !state.user) return;
    var payload = JSON.stringify({ progress: prog });
    var url = apiUrl + "?action=sync_progress";
    if (useBeacon && navigator.sendBeacon) {
      try {
        var blob = new Blob([payload], { type: "application/json" });
        navigator.sendBeacon(url, blob);
        return;
      } catch (e) {}
    }
    try {
      fetch(url, {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: payload
      }).catch(function () {});
    } catch (e) {}
  }

  function saveTestProgress(testId, testRecord, options) {
    if (!testId || !testRecord) return getProgress();
    var opts = options || {};
    var prog = getProgress();
    var nowIso = new Date().toISOString();
    var nextRec = Object.assign({}, testRecord, {
      testId: testId,
      updatedAt: testRecord.updatedAt || nowIso
    });
    prog.tests[testId] = nextRec;
    prog.lastTestId = testId;
    prog.updatedAt = nowIso;

    var key = currentProgressKey();
    writeProgressStore(key, prog);

    if (state.user) {
      state.user.progress = prog;
      if (!state.serverAvailable) {
        setLocalSession(state.user);
        var list = getLocalAccounts();
        var idx = list.findIndex(function (a) { return a.uid === state.user.uid; });
        if (idx >= 0) {
          list[idx].progress = prog;
          saveLocalAccounts(list);
        }
      } else {
        if (opts.immediate || opts.beacon) {
          if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
          syncProgressToServer(prog, !!opts.beacon);
        } else {
          if (syncTimer) clearTimeout(syncTimer);
          syncTimer = setTimeout(function () {
            syncTimer = null;
            syncProgressToServer(getProgress(), false);
          }, 500);
        }
      }
    }
    notifyAuthListeners();
    return prog;
  }

  function deleteTestProgress(testId) {
    if (!testId) return getProgress();
    var prog = getProgress();
    if (prog.tests && prog.tests[testId]) {
      delete prog.tests[testId];
    }
    var bestId = null;
    var bestTs = -1;
    Object.keys(prog.tests).forEach(function (k) {
      var ts = Date.parse((prog.tests[k] && prog.tests[k].updatedAt) || 0) || 0;
      if (ts >= bestTs) { bestTs = ts; bestId = k; }
    });
    prog.lastTestId = bestId;
    prog.updatedAt = new Date().toISOString();
    writeProgressStore(currentProgressKey(), prog);
    if (state.user) {
      state.user.progress = prog;
      if (!state.serverAvailable) {
        setLocalSession(state.user);
        var list = getLocalAccounts();
        var idx = list.findIndex(function (a) { return a.uid === state.user.uid; });
        if (idx >= 0) {
          list[idx].progress = prog;
          saveLocalAccounts(list);
        }
      } else {
        syncProgressToServer(prog, false);
      }
    }
    notifyAuthListeners();
    return prog;
  }

  function adoptGuestProgress() {
    if (!state.user) return getProgress();
    var guestKey = PROGRESS_KEY_PREFIX + "guest";
    var guestProg = readProgressStore(guestKey);
    var guestIds = Object.keys(guestProg.tests || {});
    if (!guestIds.length) return getProgress();
    var merged = mergeProgressObjects(getProgress(), guestProg);
    writeProgressStore(currentProgressKey(), merged);
    state.user.progress = merged;
    if (!state.serverAvailable) {
      setLocalSession(state.user);
      var list = getLocalAccounts();
      var idx = list.findIndex(function (a) { return a.uid === state.user.uid; });
      if (idx >= 0) {
        list[idx].progress = merged;
        saveLocalAccounts(list);
      }
    } else {
      syncProgressToServer(merged, false);
    }
    try { localStorage.removeItem(guestKey); } catch (e) {}
    notifyAuthListeners();
    return merged;
  }

  function buildSiteHref(relHref) {
    if (!relHref) return siteBase ? (siteBase + "/index.html") : "index.html";
    var clean = String(relHref).replace(/^\/+/, "");
    return siteBase ? (siteBase + "/" + clean) : clean;
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function loadCss() {
    var href = assetsBase + "/auth.css";
    if (!document.querySelector('link[href="' + href + '"]')) {
      var link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      document.head.appendChild(link);
    }
  }

  function loadScriptOnce(src) {
    return new Promise(function (resolve) {
      var existing = document.querySelector('script[src="' + src + '"]');
      if (existing) {
        resolve();
        return;
      }
      var s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { resolve(); };
      document.head.appendChild(s);
    });
  }

  async function sha256Hex(text) {
    if (window.crypto && window.crypto.subtle) {
      var enc = new TextEncoder().encode(text);
      var buf = await window.crypto.subtle.digest("SHA-256", enc);
      return Array.from(new Uint8Array(buf)).map(function (b) {
        return b.toString(16).padStart(2, "0");
      }).join("");
    }
    var h = 2166136261;
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h += (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24);
    }
    return (h >>> 0).toString(16);
  }

  function getLocalAccounts() {
    try {
      var list = JSON.parse(localStorage.getItem(LOCAL_ACCOUNTS_KEY) || "[]");
      if (!Array.isArray(list)) list = [];
      // Remove any old pre-seeded placeholder owner account so users can register/sign in normally.
      var filtered = list.filter(function (a) {
        return a && a.uid !== "owner_local";
      });
      if (filtered.length !== list.length) {
        localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(filtered));
      }
      return filtered;
    } catch (e) {
      return [];
    }
  }

  function saveLocalAccounts(list) {
    try {
      localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(list));
    } catch (e) {}
  }

  function setLocalSession(user) {
    try {
      if (user) localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(user));
      else localStorage.removeItem(LOCAL_SESSION_KEY);
    } catch (e) {}
  }

  function getLocalSession() {
    try {
      var u = JSON.parse(localStorage.getItem(LOCAL_SESSION_KEY) || "null");
      if (u && u.uid === "owner_local") {
        localStorage.removeItem(LOCAL_SESSION_KEY);
        return null;
      }
      return u;
    } catch (e) {
      return null;
    }
  }

  function decodeJwtPayload(jwt) {
    try {
      var parts = jwt.split(".");
      if (parts.length < 2) return null;
      var b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      var bin = atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (e) {
      return null;
    }
  }

  async function apiRequest(action, method, body) {
    var opts = {
      method: method || "GET",
      credentials: "same-origin",
      headers: {}
    };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    var res = await fetch(apiUrl + "?action=" + encodeURIComponent(action), opts);
    var data = await res.json();
    return { status: res.status, data: data };
  }

  async function initState() {
    await loadScriptOnce(assetsBase + "/auth-config.js");
    var cfg = window.__SQ_AUTH_CONFIG__ || {};
    state.googleClientId = String(cfg.googleClientId || "").trim();

    if (window.location.protocol === "http:" || window.location.protocol === "https:") {
      try {
        var r = await apiRequest("me", "GET");
        if (r.data && r.data.serverAvailable) {
          state.serverAvailable = true;
          state.googleConfigured = !!r.data.googleConfigured && !!state.googleClientId;
          state.user = r.data.user || null;
          if (state.user) {
            var mergedSrv = mergeProgressObjects(readProgressStore(PROGRESS_KEY_PREFIX + state.user.uid), state.user.progress);
            state.user.progress = mergedSrv;
            writeProgressStore(PROGRESS_KEY_PREFIX + state.user.uid, mergedSrv);
          }
          updateTriggers();
          notifyAuthListeners();
          return;
        }
      } catch (e) {}
    }

    state.serverAvailable = false;
    state.googleConfigured = !!state.googleClientId;
    getLocalAccounts();
    state.user = getLocalSession();
    if (state.user) {
      var mergedLoc = mergeProgressObjects(readProgressStore(PROGRESS_KEY_PREFIX + state.user.uid), state.user.progress);
      state.user.progress = mergedLoc;
      writeProgressStore(PROGRESS_KEY_PREFIX + state.user.uid, mergedLoc);
    }
    updateTriggers();
    notifyAuthListeners();
  }

  function normalizePhone(raw) {
    var s = String(raw || "").trim();
    var hasPlus = s.charAt(0) === "+";
    var digits = s.replace(/\D+/g, "");
    if (digits.length < 10 || digits.length > 15) return "";
    return (hasPlus ? "+" : "") + digits;
  }

  function ensureTriggerButton() {
    var existing = document.getElementById("sq-auth-trigger-btn");
    if (existing) return existing;

    var btn = document.createElement("button");
    btn.type = "button";
    btn.id = "sq-auth-trigger-btn";
    btn.addEventListener("click", openModal);

    var barGroup = document.querySelector("#sq-portal-bar .sq-bar-group:last-child");
    if (barGroup) {
      btn.className = "sq-btn sq-btn-ghost sq-auth-btn";
      barGroup.appendChild(btn);
      return btn;
    }

    var topbarActions = document.querySelector(".topbar-actions");
    if (topbarActions) {
      btn.className = "pill-btn sq-auth-btn";
      topbarActions.appendChild(btn);
      return btn;
    }

    var navLinks = document.querySelector(".nav-links");
    if (navLinks) {
      btn.className = "nav-pill sq-auth-btn";
      navLinks.appendChild(btn);
      return btn;
    }

    var topActions = document.querySelector(".top-actions");
    if (topActions) {
      btn.className = "btn sq-auth-btn";
      topActions.appendChild(btn);
      return btn;
    }

    btn.className = "sq-auth-btn sq-auth-floating";
    document.body.appendChild(btn);
    return btn;
  }

  function updateTriggers() {
    var btn = ensureTriggerButton();
    if (!btn) return;
    if (state.user) {
      var label = state.user.name || state.user.email || state.user.phone || "Account";
      if (label.length > 22) label = label.slice(0, 20) + "...";
      var initial = (label.charAt(0) || "U").toUpperCase();
      var avatarHtml = state.user.avatarUrl
        ? '<img class="sq-auth-avatar" src="' + esc(state.user.avatarUrl) + '" alt="" />'
        : '<span class="sq-auth-avatar">' + esc(initial) + "</span>";
      btn.innerHTML = avatarHtml + "<span>" + esc(label) + "</span>";
    } else {
      btn.innerHTML = "<span>&#128100; Sign In</span>";
    }
  }

  function ensureModal() {
    var backdrop = document.getElementById("sq-auth-backdrop");
    if (backdrop) return backdrop;
    backdrop = document.createElement("div");
    backdrop.id = "sq-auth-backdrop";
    backdrop.className = "sq-hidden";
    backdrop.addEventListener("click", function (e) {
      if (e.target === backdrop || (e.target.closest && e.target.closest("#sq-auth-close-btn"))) {
        closeModal();
      }
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !backdrop.classList.contains("sq-hidden")) {
        closeModal();
      }
    });
    document.body.appendChild(backdrop);
    return backdrop;
  }

  function openModal() {
    state.error = "";
    state.notice = "";
    renderModal();
    ensureModal().classList.remove("sq-hidden");
  }

  function closeModal() {
    var el = document.getElementById("sq-auth-backdrop");
    if (el) el.classList.add("sq-hidden");
  }

  async function handleGoogleCredential(response) {
    state.error = "";
    state.notice = "";
    var cred = response && response.credential ? response.credential : "";
    if (!cred) {
      state.error = "Google did not return a credential.";
      renderModal();
      return;
    }

    if (state.serverAvailable) {
      try {
        var r = await apiRequest("google", "POST", { credential: cred });
        if (r.data && r.data.ok && r.data.user) {
          state.user = r.data.user;
          setLocalSession(state.user);
          updateTriggers();
          notifyAuthListeners();
          state.notice = "Signed in with Google and saved to Hostinger server.";
          renderModal();
          return;
        }
        state.error = (r.data && r.data.error) || "Google sign-in failed.";
        renderModal();
        return;
      } catch (e) {}
    }

    var claims = decodeJwtPayload(cred);
    if (!claims || !claims.email) {
      state.error = "Could not read Google profile.";
      renderModal();
      return;
    }
    var email = String(claims.email).toLowerCase();
    var list = getLocalAccounts();
    var idx = list.findIndex(function (a) { return a.email && a.email.toLowerCase() === email; });
    var userObj = {
      uid: idx >= 0 ? list[idx].uid : "g_" + Date.now(),
      provider: "google",
      name: claims.name || email.split("@")[0],
      email: email,
      phone: idx >= 0 ? (list[idx].phone || null) : null,
      avatarUrl: claims.picture || "",
      passHash: idx >= 0 ? (list[idx].passHash || undefined) : undefined,
      progress: idx >= 0 ? (list[idx].progress || emptyProgress()) : emptyProgress(),
      createdAt: idx >= 0 ? list[idx].createdAt : new Date().toISOString(),
      lastLoginAt: new Date().toISOString()
    };
    if (idx >= 0) list[idx] = userObj;
    else list.unshift(userObj);
    saveLocalAccounts(list);
    state.user = userObj;
    setLocalSession(userObj);
    updateTriggers();
    notifyAuthListeners();
    state.notice = "Signed in with Google (saved locally in this browser).";
    renderModal();
  }

  async function renderGoogleButton() {
    if (initPromise) await initPromise;
    var box = document.getElementById("sq-google-btn-slot");
    if (!box) return;
    if (!state.googleClientId) {
      box.innerHTML =
        '<div class="sq-auth-note"><strong>Google Client ID not set yet:</strong> Add your public Google OAuth Web Client ID in <code>assets/auth-config.js</code> and <code>api/config.php</code> to enable the Google Sign-In button. Email &amp; Phone sign-in work right now.</div>';
      return;
    }
    await loadScriptOnce("https://accounts.google.com/gsi/client");
    box = document.getElementById("sq-google-btn-slot");
    if (!box) return;
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      box.innerHTML = '<div class="sq-auth-err">Could not load Google Sign-In script. Check your internet connection.</div>';
      return;
    }
    window.google.accounts.id.initialize({
      client_id: state.googleClientId,
      callback: handleGoogleCredential
    });
    box.innerHTML = "";
    window.google.accounts.id.renderButton(box, {
      theme: "outline",
      size: "large",
      width: 320,
      text: "continue_with"
    });
  }

  async function submitEmailAuth(e) {
    e.preventDefault();
    if (initPromise) await initPromise;
    state.error = "";
    state.notice = "";
    var name = (document.getElementById("sq-em-name") || {}).value || "";
    var email = ((document.getElementById("sq-em-email") || {}).value || "").trim().toLowerCase();
    var password = (document.getElementById("sq-em-pass") || {}).value || "";

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      state.error = "Please enter a valid email address.";
      renderModal();
      return;
    }
    if (password.length < 6) {
      state.error = "Password must be at least 6 characters.";
      renderModal();
      return;
    }

    if (state.serverAvailable) {
      var act = state.emailMode === "register" ? "email_register" : "email_login";
      var r = await apiRequest(act, "POST", { name: name, email: email, password: password });
      if (r.data && r.data.ok && r.data.user) {
        state.user = r.data.user;
        setLocalSession(state.user);
        updateTriggers();
        notifyAuthListeners();
        state.notice = "Account saved on Hostinger server.";
        renderModal();
        return;
      }
      state.error = (r.data && r.data.error) || "Email sign-in failed.";
      renderModal();
      return;
    }

    var list = getLocalAccounts();
    var passHash = await sha256Hex(email + ":" + password);
    var existing = list.find(function (a) { return a.email && a.email.toLowerCase() === email; });
    if (state.emailMode === "register") {
      if (existing) {
        state.error = "An account with this email already exists. Switch to Sign In.";
        renderModal();
        return;
      }
      var newUser = {
        uid: "em_" + Date.now(),
        provider: "email",
        name: name.trim() || email.split("@")[0],
        email: email,
        phone: null,
        avatarUrl: "",
        passHash: passHash,
        progress: emptyProgress(),
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString()
      };
      list.unshift(newUser);
      saveLocalAccounts(list);
      state.user = newUser;
      setLocalSession(newUser);
      updateTriggers();
      notifyAuthListeners();
      state.notice = "Account created locally.";
      renderModal();
      return;
    } else {
      if (!existing || existing.passHash !== passHash) {
        state.error = existing && !existing.passHash
          ? "This email uses Google Sign-In."
          : "Invalid email or password.";
        renderModal();
        return;
      }
      existing.lastLoginAt = new Date().toISOString();
      saveLocalAccounts(list);
      state.user = existing;
      setLocalSession(existing);
      updateTriggers();
      notifyAuthListeners();
      state.notice = "Signed in locally.";
      renderModal();
    }
  }

  async function submitPhoneAuth(e) {
    e.preventDefault();
    if (initPromise) await initPromise;
    state.error = "";
    state.notice = "";
    var name = (document.getElementById("sq-ph-name") || {}).value || "";
    var phoneRaw = (document.getElementById("sq-ph-phone") || {}).value || "";
    var phone = normalizePhone(phoneRaw);
    var pin = (document.getElementById("sq-ph-pin") || {}).value || "";

    if (!phone) {
      state.error = "Please enter a valid 10–15 digit phone number (e.g. +919876543210).";
      renderModal();
      return;
    }
    if (pin.length < 4) {
      state.error = "PIN / Password must be at least 4 characters.";
      renderModal();
      return;
    }

    if (state.serverAvailable) {
      var act = state.phoneMode === "register" ? "phone_register" : "phone_login";
      var r = await apiRequest(act, "POST", { name: name, phone: phone, pin: pin });
      if (r.data && r.data.ok && r.data.user) {
        state.user = r.data.user;
        setLocalSession(state.user);
        updateTriggers();
        notifyAuthListeners();
        state.notice = "Phone account saved on Hostinger server.";
        renderModal();
        return;
      }
      state.error = (r.data && r.data.error) || "Phone sign-in failed.";
      renderModal();
      return;
    }

    var list = getLocalAccounts();
    var pinHash = await sha256Hex(phone + ":" + pin);
    var existing = list.find(function (a) { return a.phone === phone; });
    if (state.phoneMode === "register") {
      if (existing) {
        state.error = "This phone number is already registered. Switch to Sign In.";
        renderModal();
        return;
      }
      var newUser = {
        uid: "ph_" + Date.now(),
        provider: "phone",
        name: name.trim() || ("User " + phone.slice(-4)),
        email: null,
        phone: phone,
        avatarUrl: "",
        passHash: pinHash,
        progress: emptyProgress(),
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString()
      };
      list.unshift(newUser);
      saveLocalAccounts(list);
      state.user = newUser;
      setLocalSession(newUser);
      updateTriggers();
      notifyAuthListeners();
      state.notice = "Phone account created locally.";
      renderModal();
      return;
    } else {
      if (!existing || existing.passHash !== pinHash) {
        state.error = "Invalid phone number or PIN.";
        renderModal();
        return;
      }
      existing.lastLoginAt = new Date().toISOString();
      saveLocalAccounts(list);
      state.user = existing;
      setLocalSession(existing);
      updateTriggers();
      notifyAuthListeners();
      state.notice = "Signed in locally.";
      renderModal();
    }
  }

  async function handleLogout() {
    if (state.serverAvailable) {
      try { await apiRequest("logout", "POST", {}); } catch (e) {}
    }
    state.user = null;
    setLocalSession(null);
    updateTriggers();
    notifyAuthListeners();
    state.notice = "Signed out.";
    renderModal();
  }

  function formatSecBrief(sec) {
    var s = Math.max(0, Math.round(Number(sec) || 0));
    if (s < 60) return s + "s";
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + "m " + String(r).padStart(2, "0") + "s";
  }

  function renderModal() {
    var backdrop = ensureModal();
    var storageLabel = state.serverAvailable
      ? "Hostinger Server (accounts saved in SQLite)"
      : "Browser Storage (fallback when PHP server is unavailable)";

    var alertsHtml = "";
    if (state.error) alertsHtml += '<div class="sq-auth-err">' + esc(state.error) + "</div>";
    if (state.notice) alertsHtml += '<div class="sq-auth-ok">' + esc(state.notice) + "</div>";

    var bodyHtml = "";
    if (state.user) {
      var u = state.user;
      var contact = u.email || u.phone || "";
      var prog = getProgress();
      var savedTests = Object.values(prog.tests || {}).sort(function (a, b) {
        return (Date.parse(b.updatedAt || 0) || 0) - (Date.parse(a.updatedAt || 0) || 0);
      });
      var lastRec = (prog.lastTestId && prog.tests && prog.tests[prog.lastTestId]) || savedTests[0] || null;
      var resumeBoxHtml = "";
      if (lastRec && lastRec.href) {
        var lastQ = lastRec.lastAttempted || {};
        var resumeHref = buildSiteHref(lastRec.href) + "?sq_resume=1";
        var hasDual = Boolean(lastQ.loc && lastQ.loc.yearSection && lastQ.loc.topicSection);
        var modalResumeBtns = hasDual
          ? ('<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:8px;">' +
              '<a class="sq-auth-primary" style="display:block;text-align:center;text-decoration:none;font-size:12px;padding:8px 6px;" href="' + esc(resumeHref) + '&sq_mode=year">Year-Wise Q#' + esc(lastQ.qNum || 1) + ' &rarr;</a>' +
              '<a class="sq-auth-primary" style="display:block;text-align:center;text-decoration:none;font-size:12px;padding:8px 6px;" href="' + esc(resumeHref) + '&sq_mode=topic">Topic-Wise Q#' + esc(lastQ.qNum || 1) + ' &rarr;</a>' +
            '</div>')
          : '<a class="sq-auth-primary" style="display:block;text-align:center;text-decoration:none;margin-top:8px;" href="' + esc(resumeHref) + '">Resume ' + (lastQ.qNum ? ('Question #' + esc(lastQ.qNum)) : 'Last Test') + ' &rarr;</a>';
        resumeBoxHtml =
          '<div class="sq-auth-resume-box">' +
            '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;opacity:0.78;">Saved Progress (' + savedTests.length + ' test' + (savedTests.length === 1 ? "" : "s") + ')</div>' +
            '<div style="font-weight:700;font-size:13px;margin-top:4px;">' + esc(lastRec.title || lastRec.testId) + '</div>' +
            '<div style="font-size:12px;opacity:0.86;margin-top:2px;">' +
              esc((lastRec.completedCount || 0) + '/' + (lastRec.totalQuestions || '?') + ' completed') +
              (lastRec.avgSecondsPerQ ? (' &bull; Avg ' + formatSecBrief(lastRec.avgSecondsPerQ) + '/Q') : '') +
              (lastQ.qNum ? (' &bull; Bookmarked Q#' + lastQ.qNum) : '') +
            '</div>' +
            (hasDual ? ('<div style="font-size:11px;opacity:0.8;margin-top:3px;">Year: ' + esc(lastQ.loc.yearSection) + ' &bull; Topic: ' + esc(lastQ.loc.topicSection) + '</div>') : '') +
            modalResumeBtns +
          '</div>';
      }

      bodyHtml =
        alertsHtml +
        '<div class="sq-auth-note">' +
          '<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">' +
            (u.avatarUrl
              ? '<img class="sq-auth-avatar" style="width:36px;height:36px;" src="' + esc(u.avatarUrl) + '" alt="" />'
              : '<span class="sq-auth-avatar" style="width:36px;height:36px;font-size:15px;">' + esc((u.name || "U").charAt(0).toUpperCase()) + "</span>") +
            '<div>' +
              '<div style="font-weight:700;font-size:14px;">' + esc(u.name || "Student") + "</div>" +
              '<div style="font-size:12px;opacity:0.8;">' + esc(contact) + "</div>" +
            "</div>" +
          "</div>" +
          '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">' +
            '<span class="sq-auth-status-pill">' + esc(u.provider.toUpperCase()) + "</span>" +
            '<span class="sq-auth-status-pill">ID: ' + esc(u.uid) + "</span>" +
          "</div>" +
          '<div style="margin-top:8px;font-size:11.5px;opacity:0.8;">Storage: ' + esc(storageLabel) + "</div>" +
        "</div>" +
        resumeBoxHtml +
        '<button type="button" class="sq-auth-secondary" id="sq-btn-logout">Sign Out</button>';
    } else {
      var tabsHtml =
        '<div class="sq-auth-tabs">' +
          '<button type="button" class="sq-auth-tab' + (state.activeTab === "google" ? " active" : "") + '" data-sq-tab="google">Google</button>' +
          '<button type="button" class="sq-auth-tab' + (state.activeTab === "email" ? " active" : "") + '" data-sq-tab="email">Email</button>' +
          '<button type="button" class="sq-auth-tab' + (state.activeTab === "phone" ? " active" : "") + '" data-sq-tab="phone">Phone</button>' +
        "</div>";

      var tabContent = "";
      if (state.activeTab === "google") {
        tabContent =
          '<div class="sq-auth-google-wrap">' +
            '<div id="sq-google-btn-slot">Loading Google Sign-In...</div>' +
            '<div style="font-size:11.5px;opacity:0.75;text-align:center;">Storage: ' + esc(storageLabel) + "</div>" +
          "</div>";
      } else if (state.activeTab === "email") {
        var isReg = state.emailMode === "register";
        tabContent =
          '<form id="sq-email-form">' +
            (isReg
              ? '<div class="sq-auth-field"><label for="sq-em-name">Full Name</label><input id="sq-em-name" type="text" placeholder="Your name" /></div>'
              : "") +
            '<div class="sq-auth-field"><label for="sq-em-email">Email Address</label><input id="sq-em-email" type="email" required placeholder="you@example.com" /></div>' +
            '<div class="sq-auth-field"><label for="sq-em-pass">Password (min 6 characters)</label><input id="sq-em-pass" type="password" required minlength="6" placeholder="••••••" /></div>' +
            '<button type="submit" class="sq-auth-primary">' + (isReg ? "Create Account & Save" : "Sign In with Email") + "</button>" +
            '<button type="button" class="sq-auth-secondary" id="sq-toggle-email-mode">' +
              (isReg ? "Already have an account? Sign In" : "New user? Create Email Account") +
            "</button>" +
          "</form>";
      } else {
        var isPhReg = state.phoneMode === "register";
        tabContent =
          '<form id="sq-phone-form">' +
            (isPhReg
              ? '<div class="sq-auth-field"><label for="sq-ph-name">Full Name</label><input id="sq-ph-name" type="text" placeholder="Your name" /></div>'
              : "") +
            '<div class="sq-auth-field"><label for="sq-ph-phone">Phone Number</label><input id="sq-ph-phone" type="tel" required placeholder="+919876543210" /></div>' +
            '<div class="sq-auth-field"><label for="sq-ph-pin">PIN / Passcode (min 4 characters)</label><input id="sq-ph-pin" type="password" required minlength="4" placeholder="••••" /></div>' +
            '<button type="submit" class="sq-auth-primary">' + (isPhReg ? "Create Phone Account & Save" : "Sign In with Phone") + "</button>" +
            '<button type="button" class="sq-auth-secondary" id="sq-toggle-phone-mode">' +
              (isPhReg ? "Already registered? Sign In" : "New user? Register Phone Number") +
            "</button>" +
          "</form>";
      }

      bodyHtml = alertsHtml + tabsHtml + tabContent;
    }

    backdrop.innerHTML =
      '<div class="sq-auth-modal" role="dialog" aria-modal="true" aria-labelledby="sq-auth-title">' +
        '<div class="sq-auth-head">' +
          '<div>' +
            '<h3 id="sq-auth-title">' + (state.user ? "StudyQuotients Account" : "Sign In to StudyQuotients") + "</h3>" +
            '<p class="sq-auth-sub">' + (state.user ? "Your profile is active." : "Use Google, Email, or Phone Number") + "</p>" +
          "</div>" +
          '<button type="button" class="sq-auth-close" id="sq-auth-close-btn" aria-label="Close">&#10005;</button>' +
        "</div>" +
        '<div class="sq-auth-body">' + bodyHtml + "</div>" +
      "</div>";

    var closeBtn = document.getElementById("sq-auth-close-btn");
    if (closeBtn) closeBtn.addEventListener("click", closeModal);

    backdrop.querySelectorAll("[data-sq-tab]").forEach(function (el) {
      el.addEventListener("click", function () {
        state.activeTab = el.getAttribute("data-sq-tab");
        state.error = "";
        state.notice = "";
        renderModal();
      });
    });

    var logoutBtn = document.getElementById("sq-btn-logout");
    if (logoutBtn) logoutBtn.addEventListener("click", handleLogout);

    var emForm = document.getElementById("sq-email-form");
    if (emForm) emForm.addEventListener("submit", submitEmailAuth);

    var emToggle = document.getElementById("sq-toggle-email-mode");
    if (emToggle) emToggle.addEventListener("click", function () {
      state.emailMode = state.emailMode === "login" ? "register" : "login";
      state.error = "";
      renderModal();
    });

    var phForm = document.getElementById("sq-phone-form");
    if (phForm) phForm.addEventListener("submit", submitPhoneAuth);

    var phToggle = document.getElementById("sq-toggle-phone-mode");
    if (phToggle) phToggle.addEventListener("click", function () {
      state.phoneMode = state.phoneMode === "login" ? "register" : "login";
      state.error = "";
      renderModal();
    });

    if (!state.user && state.activeTab === "google") {
      renderGoogleButton();
    }
  }

  function boot() {
    loadCss();
    ensureTriggerButton();
    updateTriggers();
    initPromise = initState();
  }

  window.SQAuth = {
    ready: function () { return initPromise || Promise.resolve(); },
    getUser: function () { return state.user; },
    isServerAvailable: function () { return state.serverAvailable; },
    openLogin: function (tab) {
      if (tab) state.activeTab = tab;
      openModal();
    },
    closeLogin: closeModal,
    onAuthChange: function (fn) {
      if (typeof fn !== "function") return function () {};
      authListeners.push(fn);
      return function () {
        authListeners = authListeners.filter(function (f) { return f !== fn; });
      };
    },
    getProgress: getProgress,
    getGuestProgress: function () { return readProgressStore(PROGRESS_KEY_PREFIX + "guest"); },
    saveTestProgress: saveTestProgress,
    deleteTestProgress: deleteTestProgress,
    adoptGuestProgress: adoptGuestProgress,
    buildSiteHref: buildSiteHref
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
