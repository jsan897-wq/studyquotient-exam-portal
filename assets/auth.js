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

  var state = {
    serverAvailable: false,
    googleConfigured: false,
    googleClientId: "",
    ownerEmail: "sjay467@gmail.com",
    user: null,
    activeTab: "google",
    emailMode: "login",
    phoneMode: "login",
    error: "",
    notice: "",
    adminAccounts: null
  };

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
      var hasOwner = list.some(function (a) {
        return a.email && a.email.toLowerCase() === state.ownerEmail.toLowerCase();
      });
      if (!hasOwner) {
        list.unshift({
          uid: "owner_local",
          provider: "google",
          role: "owner",
          name: "StudyQuotients Owner",
          email: state.ownerEmail,
          phone: null,
          avatarUrl: "",
          createdAt: new Date().toISOString(),
          lastLoginAt: new Date().toISOString()
        });
        localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(list));
      }
      return list;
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
      return JSON.parse(localStorage.getItem(LOCAL_SESSION_KEY) || "null");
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
    if (cfg.ownerEmail) state.ownerEmail = String(cfg.ownerEmail).trim().toLowerCase();

    if (window.location.protocol === "http:" || window.location.protocol === "https:") {
      try {
        var r = await apiRequest("me", "GET");
        if (r.data && r.data.serverAvailable) {
          state.serverAvailable = true;
          state.googleConfigured = !!r.data.googleConfigured && !!state.googleClientId;
          state.user = r.data.user || null;
          updateTriggers();
          return;
        }
      } catch (e) {}
    }

    state.serverAvailable = false;
    state.googleConfigured = !!state.googleClientId;
    getLocalAccounts();
    state.user = getLocalSession();
    updateTriggers();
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
      if (e.target === backdrop) closeModal();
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
      role: email === state.ownerEmail ? "owner" : "user",
      name: claims.name || email.split("@")[0],
      email: email,
      phone: null,
      avatarUrl: claims.picture || "",
      createdAt: idx >= 0 ? list[idx].createdAt : new Date().toISOString(),
      lastLoginAt: new Date().toISOString()
    };
    if (idx >= 0) list[idx] = userObj;
    else list.unshift(userObj);
    saveLocalAccounts(list);
    state.user = userObj;
    setLocalSession(userObj);
    updateTriggers();
    state.notice = "Signed in with Google (saved locally in this browser).";
    renderModal();
  }

  async function renderGoogleButton() {
    var box = document.getElementById("sq-google-btn-slot");
    if (!box) return;
    if (!state.googleClientId) {
      box.innerHTML =
        '<div class="sq-auth-note"><strong>Google Client ID not set yet:</strong> Add your public Google OAuth Web Client ID in <code>assets/auth-config.js</code> and <code>api/config.php</code> to enable the Google Sign-In button. Email &amp; Phone sign-in work right now.</div>';
      return;
    }
    await loadScriptOnce("https://accounts.google.com/gsi/client");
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
        role: "user",
        name: name.trim() || email.split("@")[0],
        email: email,
        phone: null,
        avatarUrl: "",
        passHash: passHash,
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString()
      };
      list.unshift(newUser);
      saveLocalAccounts(list);
      state.user = newUser;
      setLocalSession(newUser);
      updateTriggers();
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
      state.notice = "Signed in locally.";
      renderModal();
    }
  }

  async function submitPhoneAuth(e) {
    e.preventDefault();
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
        role: "user",
        name: name.trim() || ("User " + phone.slice(-4)),
        email: null,
        phone: phone,
        avatarUrl: "",
        passHash: pinHash,
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString()
      };
      list.unshift(newUser);
      saveLocalAccounts(list);
      state.user = newUser;
      setLocalSession(newUser);
      updateTriggers();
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
      state.notice = "Signed in locally.";
      renderModal();
    }
  }

  async function handleLogout() {
    if (state.serverAvailable) {
      try { await apiRequest("logout", "POST", {}); } catch (e) {}
    }
    state.user = null;
    state.adminAccounts = null;
    setLocalSession(null);
    updateTriggers();
    state.notice = "Signed out.";
    renderModal();
  }

  async function loadAdminAccounts() {
    state.error = "";
    if (!state.serverAvailable) {
      state.adminAccounts = getLocalAccounts();
      renderModal();
      return;
    }
    var r = await apiRequest("admin_accounts", "GET");
    if (r.data && r.data.ok) {
      state.adminAccounts = r.data.accounts || [];
    } else {
      state.error = (r.data && r.data.error) || "Could not load accounts.";
    }
    renderModal();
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
      var adminBlock = "";
      if (u.role === "owner") {
        adminBlock +=
          '<button type="button" class="sq-auth-secondary" id="sq-btn-view-accounts">View Saved Accounts on Hostinger</button>';
        if (Array.isArray(state.adminAccounts)) {
          adminBlock += '<div class="sq-auth-accounts-list">' +
            (state.adminAccounts.length
              ? state.adminAccounts.map(function (a) {
                  return '<div class="sq-auth-acc-row"><strong>' + esc(a.name || "User") + "</strong> (" + esc(a.provider) + (a.role === "owner" ? " · owner" : "") + ")<br>" +
                    esc(a.email || a.phone || "") + "</div>";
                }).join("")
              : "No accounts yet.") +
            "</div>";
        }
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
          '<span class="sq-auth-status-pill">' + esc(u.provider.toUpperCase()) + (u.role === "owner" ? " · OWNER" : "") + "</span>" +
          '<div style="margin-top:8px;font-size:11.5px;opacity:0.8;">Storage: ' + esc(storageLabel) + "</div>" +
        "</div>" +
        adminBlock +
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
            '<div style="font-size:11.5px;opacity:0.75;text-align:center;">Owner account: <strong>' + esc(state.ownerEmail) + "</strong><br>Storage: " + esc(storageLabel) + "</div>" +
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

    var viewAccBtn = document.getElementById("sq-btn-view-accounts");
    if (viewAccBtn) viewAccBtn.addEventListener("click", loadAdminAccounts);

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
    initState();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
