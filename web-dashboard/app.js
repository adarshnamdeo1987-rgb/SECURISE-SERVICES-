import { deleteApp, initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getFirestore,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

// Constants matching the ShiftGuard ERP Android app
const FIRESTORE_DATABASE_ID = "ai-studio-android-atelierf-7b3cedb1-c1df-4069-b4c1-5686d06d238c";
const SUPER_ADMIN_EMAIL = "adarshnamdeo1987@gmail.com";
const CONFIG_STORAGE_KEY = "shiftguard_super_admin_web_config_v1";

const PERMISSIONS = [
  { value: "VIEW_ONLY", label: "View Only" },
  { value: "VIEW_AND_DOWNLOAD", label: "View & Reports" },
  { value: "BRANCH_EDITOR", label: "Branch Add/Edit & Reports" },
  { value: "FULL_ACCESS", label: "Super Admin (All Access)" },
];

const PERM_VALUES = new Set(PERMISSIONS.map((p) => p.value));

const state = {
  app: null,
  auth: null,
  db: null,
  user: null,
  unsubscribers: [],
  activeTab: "overview",
  searchEmployees: "",
  attendanceDate: todayKey(),
  settings: null,
  branches: [],
  roles: [],
  employees: [],
  attendance: [],
  gatePasses: [],
  tankers: [],
  panicAlerts: [],
  deviceSessions: [],
};

// Safe DOM helper: never assigns untrusted strings via innerHTML.
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = String(v);
    else if (k === "text") node.textContent = String(v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "value") node.value = String(v);
    else if (k === "checked") node.checked = Boolean(v);
    else if (k === "selected") node.selected = Boolean(v);
    else if (k === "disabled") node.disabled = Boolean(v);
    else node.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === "string" || typeof child === "number" ? document.createTextNode(String(child)) : child);
  }
  return node;
}

function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function showScreen(id) {
  for (const s of ["setup-screen", "auth-screen", "denied-screen", "app-shell"]) {
    const node = document.getElementById(s);
    if (node) node.classList.toggle("hidden", s !== id);
  }
}

function toast(message, isError = false) {
  const root = document.getElementById("toast-root");
  if (!root) return;
  const item = el("div", { class: isError ? "toast toast-error" : "toast", text: message });
  root.appendChild(item);
  setTimeout(() => item.remove(), 3500);
}

function todayKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDateTime(ms) {
  const n = Number(ms || 0);
  if (!Number.isFinite(n) || n <= 0) return "—";
  try {
    return new Date(n).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

function formatTimeOnly(ms) {
  const n = Number(ms || 0);
  if (!Number.isFinite(n) || n <= 0) return "—";
  try {
    return new Date(n).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "—";
  }
}

function normEmployeePerm(raw) {
  return PERM_VALUES.has(raw) ? raw : "BRANCH_EDITOR";
}

function normRolePerm(raw) {
  return PERM_VALUES.has(raw) ? raw : "VIEW_ONLY";
}

function permLabel(raw, fallback = "BRANCH_EDITOR") {
  const val = PERM_VALUES.has(raw) ? raw : fallback;
  return PERMISSIONS.find((p) => p.value === val)?.label || val;
}

function loginDirectoryKey(loginId, isAdminPortal) {
  const sanitized = String(loginId || "").trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
  if (!sanitized) return "";
  return `${isAdminPortal ? "adm" : "emp"}_${sanitized}`.slice(0, 70);
}

function safeHttpsUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== "https:") return "";
    return parsed.href;
  } catch {
    return "";
  }
}

function csvCell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

function downloadCsv(filename, headers, rows) {
  const lines = [headers.map(csvCell).join(",")];
  for (const r of rows) lines.push(r.map(csvCell).join(","));
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function parseConfigInput(rawText) {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) throw new Error("Paste your Firebase Web config JSON.");

  let candidate = trimmed;
  const braceStart = trimmed.indexOf("{");
  const braceEnd = trimmed.lastIndexOf("}");
  if (braceStart >= 0 && braceEnd > braceStart) {
    candidate = trimmed.slice(braceStart, braceEnd + 1);
  }

  let parsed = null;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    // Allow pasting JS object literal with unquoted keys from Firebase Console without using eval().
    const obj = {};
    const fieldRe = /["']?(apiKey|authDomain|projectId|storageBucket|messagingSenderId|appId|measurementId)["']?\s*:\s*["']([^"']+)["']/g;
    let match;
    while ((match = fieldRe.exec(candidate)) !== null) {
      obj[match[1]] = match[2].trim();
    }
    parsed = obj;
  }

  const required = ["apiKey", "authDomain", "projectId", "appId"];
  for (const key of required) {
    if (typeof parsed?.[key] !== "string" || !parsed[key].trim()) {
      throw new Error(`Missing required field "${key}" in Firebase config.`);
    }
  }
  return {
    apiKey: parsed.apiKey.trim(),
    authDomain: parsed.authDomain.trim(),
    projectId: parsed.projectId.trim(),
    storageBucket: typeof parsed.storageBucket === "string" ? parsed.storageBucket.trim() : "",
    messagingSenderId: typeof parsed.messagingSenderId === "string" ? parsed.messagingSenderId.trim() : "",
    appId: parsed.appId.trim(),
  };
}

function loadInitialConfig() {
  const fileCfg = window.SHIFTGUARD_WEB_CONFIG;
  if (fileCfg && fileCfg.apiKey && fileCfg.authDomain && fileCfg.projectId && fileCfg.appId) {
    return fileCfg;
  }
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return null;
    return parseConfigInput(raw);
  } catch {
    return null;
  }
}

async function initFirebase(config) {
  stopListeners();
  if (state.app) {
    try { await deleteApp(state.app); } catch {}
    state.app = null;
    state.auth = null;
    state.db = null;
  }
  state.app = initializeApp(config, "shiftguard-super-admin");
  state.auth = getAuth(state.app);
  state.db = getFirestore(state.app, FIRESTORE_DATABASE_ID);

  const projLabel = document.getElementById("auth-project-label");
  if (projLabel) projLabel.textContent = `Project: ${config.projectId}`;

  onAuthStateChanged(state.auth, (user) => {
    stopListeners();
    state.user = user;
    if (!user) {
      showScreen("auth-screen");
      return;
    }
    const email = String(user.email || "").trim().toLowerCase();
    if (email !== SUPER_ADMIN_EMAIL.toLowerCase()) {
      const deniedMsg = document.getElementById("denied-message");
      if (deniedMsg) {
        deniedMsg.textContent = `Signed in as ${user.email || "unknown account"}. This dashboard is restricted to the Super Admin owner (${SUPER_ADMIN_EMAIL}).`;
      }
      showScreen("denied-screen");
      return;
    }

    const emailEl = document.getElementById("user-email-label");
    if (emailEl) emailEl.textContent = user.email || "";
    showScreen("app-shell");
    startListeners(user.uid);
    render();
  });
}

function stopListeners() {
  for (const unsub of state.unsubscribers) {
    try { unsub(); } catch {}
  }
  state.unsubscribers = [];
}

function startListeners(uid) {
  const db = state.db;
  const setLive = (ok, label) => {
    const pill = document.getElementById("live-status");
    if (!pill) return;
    pill.textContent = label || (ok ? "Synced" : "Sync Error");
    pill.className = ok ? "status-pill status-ok" : "status-pill status-danger";
  };

  const watchCol = (colName, setter) => {
    const unsub = onSnapshot(
      collection(db, "users", uid, colName),
      (snap) => {
        setter(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLive(true, "Synced");
        render();
      },
      (err) => {
        console.error(`Error listening to ${colName}:`, err);
        setLive(false, "Permission Error");
        toast(`Could not load ${colName}: ${err.message}`, true);
      }
    );
    state.unsubscribers.push(unsub);
  };

  state.unsubscribers.push(
    onSnapshot(
      doc(db, "users", uid, "settings", "org"),
      (snap) => {
        state.settings = snap.exists() ? { id: snap.id, ...snap.data() } : null;
        const orgEl = document.getElementById("sidebar-org-name");
        if (orgEl) orgEl.textContent = state.settings?.orgName || "ShiftGuard ERP";
        if (state.settings?.syncChannelId && /^[a-f0-9]{64}$/.test(state.settings.syncChannelId)) {
          watchChannelSessions(state.settings.syncChannelId);
        }
        render();
      },
      (err) => {
        console.error("Error listening to settings/org:", err);
      }
    )
  );

  watchCol("branches", (rows) => { state.branches = rows.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))); });
  watchCol("accessRoles", (rows) => { state.roles = rows.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))); });
  watchCol("employees", (rows) => { state.employees = rows.sort((a, b) => String(a.fullName || "").localeCompare(String(b.fullName || ""))); });
  watchCol("attendance", (rows) => { state.attendance = rows.sort((a, b) => Number(b.punchInMs || 0) - Number(a.punchInMs || 0)); });
  watchCol("gatePasses", (rows) => { state.gatePasses = rows.sort((a, b) => Number(b.timeInMs || 0) - Number(a.timeInMs || 0)); });
  watchCol("tankers", (rows) => { state.tankers = rows.sort((a, b) => Number(b.timeInMs || 0) - Number(a.timeInMs || 0)); });
  watchCol("panicAlerts", (rows) => { state.panicAlerts = rows.sort((a, b) => Number(b.triggeredAtMs || 0) - Number(a.triggeredAtMs || 0)); });
}

let activeSessionsChannel = "";
let activeSessionsUnsub = null;
function watchChannelSessions(channelId) {
  if (activeSessionsChannel === channelId) return;
  if (activeSessionsUnsub) {
    try { activeSessionsUnsub(); } catch {}
  }
  activeSessionsChannel = channelId;
  activeSessionsUnsub = onSnapshot(
    collection(state.db, "orgSync", channelId, "employeeSessions"),
    (snap) => {
      state.deviceSessions = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      render();
    },
    () => {}
  );
  state.unsubscribers.push(activeSessionsUnsub);
}

// --- Super Admin Cloud Writes (mirrored to orgSync, loginDirectory, deviceSessions) ---
async function updateEmployeePermission(emp, nextPerm) {
  if (!state.user || !PERM_VALUES.has(nextPerm)) return;
  const uid = state.user.uid;
  const ts = serverTimestamp();
  try {
    await updateDoc(doc(state.db, "users", uid, "employees", emp.id), {
      accessPermission: nextPerm,
      updatedAt: ts,
    });
    const channelId = state.settings?.syncChannelId || "";
    if (/^[a-f0-9]{64}$/.test(channelId)) {
      try {
        await updateDoc(doc(state.db, "orgSync", channelId, "employees", emp.id), {
          accessPermission: nextPerm,
          updatedAt: ts,
        });
      } catch {}
    }
    const loginKey = loginDirectoryKey(emp.employeeCode, false);
    if (loginKey.length >= 5) {
      const ref = doc(state.db, "loginDirectory", loginKey);
      const snap = await getDoc(ref).catch(() => null);
      if (snap && snap.exists() && snap.data()?.ownerUid === uid) {
        await updateDoc(ref, { permission: nextPerm, updatedAt: ts });
      }
    }
    const sessionKey = String(emp.activeSessionKey || "");
    if (/^[a-f0-9]{64}$/.test(sessionKey)) {
      const sRef = doc(state.db, "deviceSessions", sessionKey);
      const sSnap = await getDoc(sRef).catch(() => null);
      if (sSnap && sSnap.exists() && sSnap.data()?.ownerUid === uid) {
        await updateDoc(sRef, { permission: nextPerm, updatedAt: ts });
      }
    }
    toast(`Updated ${emp.fullName} to ${permLabel(nextPerm)}.`);
  } catch (err) {
    toast(`Permission update failed: ${err.message}`, true);
  }
}

async function toggleEmployeeLogin(emp, nextEnabled) {
  if (!state.user) return;
  const uid = state.user.uid;
  const ts = serverTimestamp();
  const isActive = emp.active !== false;
  try {
    await updateDoc(doc(state.db, "users", uid, "employees", emp.id), {
      loginEnabled: Boolean(nextEnabled),
      updatedAt: ts,
    });
    const channelId = state.settings?.syncChannelId || "";
    if (/^[a-f0-9]{64}$/.test(channelId)) {
      try {
        await updateDoc(doc(state.db, "orgSync", channelId, "employees", emp.id), {
          loginEnabled: Boolean(nextEnabled),
          updatedAt: ts,
        });
      } catch {}
    }
    const loginKey = loginDirectoryKey(emp.employeeCode, false);
    if (loginKey.length >= 5) {
      const ref = doc(state.db, "loginDirectory", loginKey);
      const snap = await getDoc(ref).catch(() => null);
      if (snap && snap.exists() && snap.data()?.ownerUid === uid) {
        await updateDoc(ref, { enabled: Boolean(nextEnabled && isActive), updatedAt: ts });
      }
    }
    const sessionKey = String(emp.activeSessionKey || "");
    if (/^[a-f0-9]{64}$/.test(sessionKey)) {
      const sRef = doc(state.db, "deviceSessions", sessionKey);
      const sSnap = await getDoc(sRef).catch(() => null);
      if (sSnap && sSnap.exists() && sSnap.data()?.ownerUid === uid) {
        await updateDoc(sRef, { enabled: Boolean(nextEnabled && isActive), updatedAt: ts });
      }
    }
    toast(`${emp.fullName} login ${nextEnabled ? "enabled" : "disabled"}.`);
  } catch (err) {
    toast(`Could not update login status: ${err.message}`, true);
  }
}

async function updateRolePermission(roleDoc, nextPerm) {
  if (!state.user || !PERM_VALUES.has(nextPerm)) return;
  const uid = state.user.uid;
  const ts = serverTimestamp();
  try {
    await updateDoc(doc(state.db, "users", uid, "accessRoles", roleDoc.id), {
      permission: nextPerm,
      updatedAt: ts,
    });
    const loginKey = loginDirectoryKey(roleDoc.loginId, true);
    if (loginKey.length >= 5) {
      const ref = doc(state.db, "loginDirectory", loginKey);
      const snap = await getDoc(ref).catch(() => null);
      if (snap && snap.exists() && snap.data()?.ownerUid === uid) {
        await updateDoc(ref, { permission: nextPerm, updatedAt: ts });
      }
    }
    const sessionKey = String(roleDoc.activeSessionKey || "");
    if (/^[a-f0-9]{64}$/.test(sessionKey)) {
      const sRef = doc(state.db, "deviceSessions", sessionKey);
      const sSnap = await getDoc(sRef).catch(() => null);
      if (sSnap && sSnap.exists() && sSnap.data()?.ownerUid === uid) {
        await updateDoc(sRef, { permission: nextPerm, updatedAt: ts });
      }
    }
    toast(`Updated ${roleDoc.name} to ${permLabel(nextPerm)}.`);
  } catch (err) {
    toast(`Role update failed: ${err.message}`, true);
  }
}

async function saveOrgSettings({ orgName, emergencyPhone, emergencyLabel, apkDownloadUrl }) {
  if (!state.user) return;
  const cleanApk = String(apkDownloadUrl || "").trim();
  const safeApk = safeHttpsUrl(cleanApk);
  if (cleanApk && !safeApk) {
    toast("APK Download URL must start with https://", true);
    return;
  }
  const uid = state.user.uid;
  const ref = doc(state.db, "users", uid, "settings", "org");
  const payload = {
    orgName: String(orgName || "ShiftGuard ERP").trim().slice(0, 120) || "ShiftGuard ERP",
    emergencyPhone: String(emergencyPhone || "112").trim().slice(0, 30) || "112",
    emergencyLabel: String(emergencyLabel || "Control Room Helpline").trim().slice(0, 80) || "Control Room Helpline",
    apkDownloadUrl: safeApk,
    updatedAt: serverTimestamp(),
  };
  try {
    if (state.settings) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }
    toast("Organization settings saved.");
  } catch (err) {
    toast(`Failed to save settings: ${err.message}`, true);
  }
}

// --- Rendering ---
function statusBadge(text, kind = "info") {
  return el("span", { class: `status-pill status-${kind}`, text });
}

function renderKpi(label, value, sub) {
  return el("div", { class: "kpi-card" },
    el("div", { class: "kpi-label", text: label }),
    el("div", { class: "kpi-value", text: String(value) }),
    sub ? el("div", { class: "kpi-sub", text: sub }) : null
  );
}

function renderTable(headers, rows, emptyText) {
  if (!rows.length) return el("div", { class: "empty-state", text: emptyText });
  const thead = el("thead", {}, el("tr", {}, headers.map((h) => el("th", { text: h }))));
  const tbody = el("tbody", {}, rows.map((cells) => el("tr", {}, cells.map((c) => el("td", {}, c)))));
  return el("div", { class: "table-wrap" }, el("table", {}, thead, tbody));
}

function renderOverview() {
  const today = todayKey();
  const todayAtt = state.attendance.filter((a) => a.dateKey === today);
  const onDutyCount = todayAtt.filter((a) => a.status === "ON_DUTY").length;
  const onlineDevices = state.deviceSessions.filter((s) => s.sessionActive).length;
  const pendingPasses = state.gatePasses.filter((g) => g.approvalStatus === "PENDING").length;
  const totalTankerLiters = state.tankers
    .filter((t) => t.dateKey === today)
    .reduce((acc, t) => acc + Number(t.capacityLiters || 0), 0);

  const kpis = el("div", { class: "kpi-grid" },
    renderKpi("Branches", state.branches.length, "Active sites"),
    renderKpi("Employees", state.employees.length, `${state.employees.filter((e) => e.loginEnabled !== false).length} logins active`),
    renderKpi("On Duty Today", onDutyCount, `${todayAtt.length} total punches`),
    renderKpi("Online Devices", onlineDevices, "Connected staff phones"),
    renderKpi("Pending Gate Passes", pendingPasses, `${state.gatePasses.length} total passes`),
    renderKpi("Tankers Today", `${totalTankerLiters.toLocaleString("en-IN")} L`, `${state.panicAlerts.length} SOS alerts`)
  );

  const recentAtt = renderTable(
    ["Employee", "Branch", "Punch In", "Status"],
    state.attendance.slice(0, 6).map((a) => [
      el("div", {}, el("div", { class: "cell-main", text: a.employeeName || "—" }), el("div", { class: "cell-sub", text: a.shiftName || "" })),
      a.branchName || "—",
      formatDateTime(a.punchInMs),
      statusBadge(a.status || "—", a.status === "ON_DUTY" ? "ok" : a.status === "LATE" ? "warn" : "info"),
    ]),
    "No attendance logs synced yet."
  );

  const recentSos = renderTable(
    ["Triggered By", "Branch", "Time"],
    state.panicAlerts.slice(0, 6).map((p) => [
      el("div", {}, el("div", { class: "cell-main", text: p.triggeredBy || "—" }), el("div", { class: "cell-sub", text: p.roleLabel || "" })),
      p.branchName || "—",
      formatDateTime(p.triggeredAtMs),
    ]),
    "No emergency SOS alerts."
  );

  return el("div", { class: "stack-sm" },
    kpis,
    el("div", { class: "grid-2" },
      el("div", { class: "panel" }, el("div", { class: "panel-header" }, el("h2", { class: "panel-title", text: "Recent Attendance" })), recentAtt),
      el("div", { class: "panel" }, el("div", { class: "panel-header" }, el("h2", { class: "panel-title", text: "Recent SOS Alerts" })), recentSos)
    )
  );
}

function renderEmployees() {
  const q = state.searchEmployees.trim().toLowerCase();
  const filtered = state.employees.filter((e) => {
    if (!q) return true;
    return [e.fullName, e.employeeCode, e.branchName, e.designation, e.phone]
      .some((v) => String(v || "").toLowerCase().includes(q));
  });

  const searchInput = el("input", {
    type: "search",
    class: "input",
    placeholder: "Search name, ID, branch...",
    value: state.searchEmployees,
    onInput: (ev) => {
      state.searchEmployees = ev.target.value;
      render();
      const refreshed = document.getElementById("emp-search-input");
      if (refreshed) {
        refreshed.focus();
        refreshed.setSelectionRange(state.searchEmployees.length, state.searchEmployees.length);
      }
    },
    id: "emp-search-input",
  });

  const exportBtn = el("button", {
    type: "button",
    class: "btn btn-outline btn-sm",
    text: "Export CSV",
    onClick: () => {
      downloadCsv(
        "employees_access.csv",
        ["Employee ID", "Name", "Designation", "Branch", "Phone", "Access Permission", "Login Enabled"],
        filtered.map((e) => [
          e.employeeCode || "",
          e.fullName || "",
          e.designation || "",
          e.branchName || "",
          e.phone || "",
          permLabel(e.accessPermission),
          e.loginEnabled !== false ? "Yes" : "No",
        ])
      );
    },
  });

  const table = renderTable(
    ["Employee", "ID / Mobile", "Branch", "Access Permission", "Login Status", "Action"],
    filtered.map((emp) => {
      const currentPerm = normEmployeePerm(emp.accessPermission);
      const select = el(
        "select",
        {
          class: "select table-select",
          "aria-label": `Access permission for ${emp.fullName}`,
          onChange: (ev) => updateEmployeePermission(emp, ev.target.value),
        },
        PERMISSIONS.map((p) =>
          el("option", { value: p.value, selected: p.value === currentPerm, text: p.label })
        )
      );

      const enabled = emp.loginEnabled !== false && emp.active !== false;
      const actionBtn = el("button", {
        type: "button",
        class: enabled ? "btn btn-danger-outline btn-sm" : "btn btn-outline btn-sm",
        text: enabled ? "Disable" : "Enable",
        onClick: () => toggleEmployeeLogin(emp, !enabled),
      });

      return [
        el("div", {}, el("div", { class: "cell-main", text: emp.fullName || "—" }), el("div", { class: "cell-sub", text: emp.designation || "Staff" })),
        el("div", {}, el("div", { class: "mono small", text: emp.employeeCode || "Unset" }), el("div", { class: "cell-sub", text: emp.phone || "" })),
        emp.branchName || "—",
        select,
        statusBadge(enabled ? "Active" : "Disabled", enabled ? "ok" : "danger"),
        actionBtn,
      ];
    }),
    q ? "No employees match your search." : "No employees found."
  );

  return el("div", { class: "panel" },
    el("div", { class: "panel-header" },
      el("h2", { class: "panel-title", text: `Employees & Access Permissions (${filtered.length})` }),
      el("div", { class: "toolbar" }, searchInput, exportBtn)
    ),
    table
  );
}

function renderRoles() {
  const table = renderTable(
    ["Name", "Role / Branch", "Login ID", "Permission"],
    state.roles.map((r) => {
      const currentPerm = normRolePerm(r.permission);
      const select = el(
        "select",
        {
          class: "select table-select",
          "aria-label": `Permission for ${r.name}`,
          onChange: (ev) => updateRolePermission(r, ev.target.value),
        },
        PERMISSIONS.map((p) =>
          el("option", { value: p.value, selected: p.value === currentPerm, text: p.label })
        )
      );
      return [
        el("div", {}, el("div", { class: "cell-main", text: r.name || "—" }), el("div", { class: "cell-sub", text: r.phone || r.email || "" })),
        el("div", {}, el("div", { text: r.role || "—" }), el("div", { class: "cell-sub", text: r.assignedBranchName || "All Branches" })),
        el("span", { class: "mono small", text: r.loginId || "Not Set" }),
        select,
      ];
    }),
    "No admin/manager roles configured yet."
  );

  return el("div", { class: "panel" },
    el("div", { class: "panel-header" }, el("h2", { class: "panel-title", text: `Admin & Manager Roles (${state.roles.length})` })),
    table
  );
}

function renderAttendance() {
  const dateFilter = el("input", {
    type: "date",
    class: "input",
    value: state.attendanceDate,
    onChange: (ev) => {
      state.attendanceDate = ev.target.value;
      render();
    },
  });
  const showAllBtn = el("button", {
    type: "button",
    class: "btn btn-outline btn-sm",
    text: state.attendanceDate ? "Show All Dates" : "Today Only",
    onClick: () => {
      state.attendanceDate = state.attendanceDate ? "" : todayKey();
      render();
    },
  });

  const rows = state.attendance.filter((a) => !state.attendanceDate || a.dateKey === state.attendanceDate);

  const exportBtn = el("button", {
    type: "button",
    class: "btn btn-outline btn-sm",
    text: "Export CSV",
    onClick: () => {
      downloadCsv(
        `attendance_${state.attendanceDate || "all"}.csv`,
        ["Date", "Employee", "Branch", "Shift", "Punch In", "Punch Out", "Minutes", "Status"],
        rows.map((a) => [
          a.dateKey || "",
          a.employeeName || "",
          a.branchName || "",
          a.shiftName || "",
          formatDateTime(a.punchInMs),
          formatDateTime(a.punchOutMs),
          a.durationMinutes ?? 0,
          a.status || "",
        ])
      );
    },
  });

  const table = renderTable(
    ["Employee", "Date / Shift", "Branch", "Punch In", "Punch Out", "Duration", "Status"],
    rows.map((a) => [
      el("div", {}, el("div", { class: "cell-main", text: a.employeeName || "—" }), el("div", { class: "cell-sub", text: a.designation || "" })),
      el("div", {}, el("div", { text: a.dateKey || "—" }), el("div", { class: "cell-sub", text: a.shiftName || "" })),
      a.branchName || "—",
      formatTimeOnly(a.punchInMs),
      formatTimeOnly(a.punchOutMs),
      `${a.durationMinutes ?? 0} min`,
      statusBadge(a.status || "—", a.status === "ON_DUTY" ? "ok" : a.status === "LATE" ? "warn" : "info"),
    ]),
    "No attendance entries for the selected date."
  );

  return el("div", { class: "panel" },
    el("div", { class: "panel-header" },
      el("h2", { class: "panel-title", text: `Attendance Logs (${rows.length})` }),
      el("div", { class: "toolbar" }, dateFilter, showAllBtn, exportBtn)
    ),
    table
  );
}

function renderBranches() {
  const table = renderTable(
    ["Branch", "Code", "City / Address", "Supervisor", "Geofence"],
    state.branches.map((b) => [
      el("div", { class: "cell-main", text: b.name || "—" }),
      el("span", { class: "mono small", text: b.code || "—" }),
      el("div", {}, el("div", { text: b.city || "—" }), el("div", { class: "cell-sub", text: b.address || "" })),
      el("div", {}, el("div", { text: b.supervisorName || "—" }), el("div", { class: "cell-sub", text: b.supervisorPhone || "" })),
      b.radiusMeters ? `${b.radiusMeters} m` : "—",
    ]),
    "No branches added yet."
  );
  return el("div", { class: "panel" },
    el("div", { class: "panel-header" }, el("h2", { class: "panel-title", text: `Branches (${state.branches.length})` })),
    table
  );
}

function renderGateAndTankers() {
  const gateTable = renderTable(
    ["Visitor", "Type / Pass", "Branch", "Host", "Time In", "Approval"],
    state.gatePasses.slice(0, 50).map((g) => [
      el("div", {}, el("div", { class: "cell-main", text: g.visitorName || "—" }), el("div", { class: "cell-sub", text: g.company || g.visitorPhone || "" })),
      el("div", {}, el("div", { text: g.passType || "—" }), el("div", { class: "mono cell-sub", text: g.passCode || "" })),
      g.branchName || "—",
      g.hostName || "—",
      formatDateTime(g.timeInMs),
      statusBadge(
        g.approvalStatus || "PENDING",
        g.approvalStatus === "APPROVED" ? "ok" : g.approvalStatus === "DECLINED" ? "danger" : "warn"
      ),
    ]),
    "No gate passes recorded."
  );

  const tankerTable = renderTable(
    ["Vehicle", "Vendor", "Branch", "Capacity", "Trip", "Time In"],
    state.tankers.slice(0, 50).map((t) => [
      el("span", { class: "mono cell-main", text: t.vehicleNo || "—" }),
      t.vendorName || "—",
      t.branchName || "—",
      `${Number(t.capacityLiters || 0).toLocaleString("en-IN")} L`,
      `#${t.tripNumber || 1}`,
      formatDateTime(t.timeInMs),
    ]),
    "No water tanker entries recorded."
  );

  return el("div", { class: "stack-sm" },
    el("div", { class: "panel" },
      el("div", { class: "panel-header" }, el("h2", { class: "panel-title", text: `Gate Passes (${state.gatePasses.length})` })),
      gateTable
    ),
    el("div", { class: "panel" },
      el("div", { class: "panel-header" }, el("h2", { class: "panel-title", text: `Water Tankers (${state.tankers.length})` })),
      tankerTable
    )
  );
}

function renderAlerts() {
  const table = renderTable(
    ["Triggered By", "Role", "Branch", "Emergency No.", "Note", "Time"],
    state.panicAlerts.map((p) => [
      el("div", { class: "cell-main", text: p.triggeredBy || "—" }),
      p.roleLabel || "—",
      p.branchName || "—",
      el("span", { class: "mono small", text: p.emergencyPhone || "—" }),
      p.alertNote || "—",
      formatDateTime(p.triggeredAtMs),
    ]),
    "No SOS panic alerts logged."
  );
  return el("div", { class: "panel" },
    el("div", { class: "panel-header" }, el("h2", { class: "panel-title", text: `SOS Panic Alerts (${state.panicAlerts.length})` })),
    table
  );
}

function renderSettings() {
  const s = state.settings || {};
  const orgInput = el("input", { class: "input", type: "text", value: s.orgName || "ShiftGuard ERP", required: true });
  const phoneInput = el("input", { class: "input", type: "tel", value: s.emergencyPhone || "112", required: true });
  const labelInput = el("input", { class: "input", type: "text", value: s.emergencyLabel || "Control Room Helpline", required: true });
  const apkInput = el("input", { class: "input", type: "url", placeholder: "https://github.com/.../ShiftGuardERP-debug.apk", value: s.apkDownloadUrl || "" });

  const safeApk = safeHttpsUrl(s.apkDownloadUrl || "");
  const form = el(
    "form",
    {
      class: "stack-sm",
      onSubmit: (ev) => {
        ev.preventDefault();
        saveOrgSettings({
          orgName: orgInput.value,
          emergencyPhone: phoneInput.value,
          emergencyLabel: labelInput.value,
          apkDownloadUrl: apkInput.value,
        });
      },
    },
    el("div", { class: "form-grid" },
      el("label", { class: "form-field" }, el("span", { class: "field-label", text: "Organization Name" }), orgInput),
      el("label", { class: "form-field" }, el("span", { class: "field-label", text: "Emergency Phone" }), phoneInput),
      el("label", { class: "form-field" }, el("span", { class: "field-label", text: "Emergency Label" }), labelInput),
      el("label", { class: "form-field" }, el("span", { class: "field-label", text: "APK Download Link (https://)" }), apkInput)
    ),
    el("div", { class: "toolbar" },
      el("button", { type: "submit", class: "btn btn-primary", text: "Save Organization Settings" }),
      safeApk ? el("a", { href: safeApk, target: "_blank", rel: "noopener noreferrer", class: "btn btn-outline", text: "Open APK Link" }) : null
    )
  );

  return el("div", { class: "panel" },
    el("div", { class: "panel-header" }, el("h2", { class: "panel-title", text: "Organization & SOS Settings" })),
    form
  );
}

const TAB_META = {
  overview: { title: "Overview", sub: "Live organization snapshot", render: renderOverview },
  employees: { title: "Employees & Access", sub: "Assign permissions and control staff login access", render: renderEmployees },
  roles: { title: "Admin & Manager Roles", sub: "Update branch manager and client permissions", render: renderRoles },
  attendance: { title: "Attendance", sub: "Live punch-in/out logs across all branches", render: renderAttendance },
  branches: { title: "Branches", sub: "Configured sites and geofence boundaries", render: renderBranches },
  gate: { title: "Gate & Tankers", sub: "Visitor gate passes and water tanker deliveries", render: renderGateAndTankers },
  alerts: { title: "SOS Alerts", sub: "Emergency panic alarm triggers", render: renderAlerts },
  settings: { title: "Settings", sub: "Organization profile, SOS helpline & APK link", render: renderSettings },
};

function render() {
  if (!state.user) return;
  const meta = TAB_META[state.activeTab] || TAB_META.overview;
  document.getElementById("page-title").textContent = meta.title;
  document.getElementById("page-subtitle").textContent = meta.sub;
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === state.activeTab);
  });
  const root = document.getElementById("content-root");
  clearNode(root);
  root.appendChild(meta.render());
}

// --- Bootstrap Event Listeners ---
document.querySelectorAll(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.activeTab = btn.dataset.tab || "overview";
    render();
  });
});

document.getElementById("setup-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const errEl = document.getElementById("setup-error");
  errEl.classList.add("hidden");
  try {
    const cfg = parseConfigInput(document.getElementById("config-input").value);
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(cfg));
    await initFirebase(cfg);
    showScreen("auth-screen");
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove("hidden");
  }
});

document.getElementById("google-signin-btn").addEventListener("click", async () => {
  const errEl = document.getElementById("auth-error");
  errEl.classList.add("hidden");
  if (!state.auth) return;
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await signInWithPopup(state.auth, provider);
  } catch (err) {
    errEl.textContent = err.code === "auth/unauthorized-domain"
      ? "Add this domain to Firebase Console → Authentication → Settings → Authorized domains."
      : err.code === "auth/popup-blocked"
        ? "Sign-in popup was blocked by your browser. Allow popups for this site and try again."
        : err.message || "Google Sign-In failed.";
    errEl.classList.remove("hidden");
  }
});

document.getElementById("reconfigure-btn").addEventListener("click", () => {
  localStorage.removeItem(CONFIG_STORAGE_KEY);
  showScreen("setup-screen");
});

const doSignOut = async () => {
  stopListeners();
  if (state.auth) await signOut(state.auth).catch(() => {});
  showScreen("auth-screen");
};

document.getElementById("signout-btn").addEventListener("click", doSignOut);
document.getElementById("mobile-signout-btn").addEventListener("click", doSignOut);
document.getElementById("denied-signout-btn").addEventListener("click", doSignOut);

const initialConfig = loadInitialConfig();
if (initialConfig) {
  initFirebase(initialConfig);
  showScreen("auth-screen");
} else {
  showScreen("setup-screen");
}
