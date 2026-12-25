"use strict";
document.documentElement.dataset.lobbyUi = "scroll-dock-v1";
const R = KaliRules, root = document.getElementById("game");
const emulator = (window.KALI_EMULATOR === true || new URLSearchParams(location.search).get("emulator") === "1") && ["localhost", "127.0.0.1", "appassets.androidplatform.net"].includes(location.hostname);
const config = emulator ? { ...KALI_CONFIG, projectId: "demo-three-patti", apiKey: "demo-key", databaseURL: "https://demo-three-patti-default-rtdb.firebaseio.com" } : KALI_CONFIG;
firebase.initializeApp(config);
const auth = firebase.auth(), db = firebase.firestore(), presence = firebase.database();
if (emulator) {
  auth.useEmulator("http://" + (window.KALI_HOST || location.hostname) + ":9099", { disableWarnings: true });
  db.useEmulator(window.KALI_HOST || location.hostname, 8080);
  presence.useEmulator(window.KALI_HOST || location.hostname, 9e3);
}
const host = emulator && window.KALI_WORKER_EMULATOR_BASE ? window.KALI_WORKER_EMULATOR_BASE : emulator ? "http://" + (window.KALI_HOST || location.hostname) + ":5001/" + config.projectId + "/asia-south1/" : window.KALI_API_BASE || "https://asia-south1-" + config.projectId + ".cloudfunctions.net/";
const isCloudRoom = (id) => /^cf2_[a-f0-9]{32}$/.test(id || "");
let cloudRooms = [], roomPendingExports = 0;
let subscribedRoomId = null, loadingRoom = false, connectionReady = false, presenceRecovery = null, reconnectBusy = false;
let user = null, admin = false, room = null, own = { cards: [] }, profiles = [], memberships = [], unsubs = [], connection = null, clockAnchor = { server: Date.now(), mono: performance.now() }, busy = false, selected = null, previous = null, scoreOpen = false, historyOpen = false, historyMore = true, records = [], error = "", screen = "home";
let pendingSince = 0;
const SOLO_KEY = "kaliPractice", SOLO_ME = "practice_me", SOLO_BOT_MS = 700;
let solo = null, soloTimer = null, soloSaved = null;
const speedRows = [], speedSnapshots = /* @__PURE__ */ new Map(), speedPending = /* @__PURE__ */ new Set();
let uncertainCommand = null;
let recoveryTimer = null, recoveryAttempts = 0, pendingRetryAt = 0;
let databaseRetryAt = 0;
function pendingKey(id = room == null ? void 0 : room.id) {
  return "kaliPending:" + uid() + ":" + id;
}
function savePending(body) {
  try {
    sessionStorage.setItem(pendingKey(body.roomId), JSON.stringify(body));
  } catch {
  }
}
function forgetPending(body) {
  try {
    sessionStorage.removeItem(pendingKey(body.roomId));
  } catch {
  }
}
function restorePending(id) {
  try {
    const b = JSON.parse(sessionStorage.getItem(pendingKey(id)) || "null");
    return (b == null ? void 0 : b.roomId) === id && b.commandId && b.action ? b : null;
  } catch {
    return null;
  }
}
function recoverPending() {
  if (recoveryTimer || busy || !uncertainCommand || !seatConnected() || document.hidden || recoveryAttempts >= 3) return;
  const body = uncertainCommand, owner = uid();
  recoveryTimer = setTimeout(async () => {
    recoveryTimer = null;
    if (uid() !== owner || uncertainCommand !== body || busy || !seatConnected()) return;
    recoveryAttempts++;
    await submitMove(body);
    recoverPending();
  }, Math.max(0, pendingRetryAt - Date.now(), Math.min(8e3, 1e3 * 2 ** recoveryAttempts)));
}
const localActions = /* @__PURE__ */ new Set(["new-table", "scores", "history", "close-panel", "diagnostics", "sound", "motion", "manage", "practice-4", "practice-6", "practice-resume", "practice-end"]);
const mutationBlocked = () => busy || !!uncertainCommand;
let cardPointer = null, completedCardTap = null, lastCardTap = null, submittedCardTurn = null;
const cardTurnKey = () => {
  var _a, _b;
  return JSON.stringify([uid(), room == null ? void 0 : room.id, (_a = room == null ? void 0 : room.hand) == null ? void 0 : _a.id, (_b = room == null ? void 0 : room.hand) == null ? void 0 : _b.turnGeneration]);
};
function resetCardTaps() {
  cardPointer = null;
  completedCardTap = null;
  lastCardTap = null;
}
function canPlayCards() {
  var _a;
  const h = room == null ? void 0 : room.hand;
  return !!(h && R.active(room) && h.phase === "playing" && h.turn === uid() && !room.paused && seatConnected() && !mutationBlocked() && (performance.now() >= collectionUntil || ((_a = playbackForRoom()) == null ? void 0 : _a.stage) === "collect") && own.handId === h.id && own.cards.length === h.counts[uid()] && submittedCardTurn !== cardTurnKey());
}
function playableCard(c) {
  return canPlayCards() && own.cards.includes(c) && R.legal(own.cards, room.hand.trick).includes(c);
}
async function playSelectedCard() {
  const c = selected;
  if (!playableCard(c)) return;
  const key = cardTurnKey();
  submittedCardTurn = key;
  resetCardTaps();
  selected = null;
  const ok = await command({ type: "play", card: c });
  if (!ok && !uncertainCommand && submittedCardTurn === key) {
    submittedCardTurn = null;
    render();
  }
}
root.addEventListener("pointerdown", (e) => {
  const card = e.target.closest(".hand-card");
  completedCardTap = null;
  if (!card || card.disabled || !e.isPrimary || e.button !== 0) {
    resetCardTaps();
    return;
  }
  cardPointer = { id: e.pointerId, card: card.dataset.action, key: cardTurnKey(), x: e.clientX, y: e.clientY, at: performance.now() };
}, { passive: true });
root.addEventListener("pointermove", (e) => {
  if ((cardPointer == null ? void 0 : cardPointer.id) === e.pointerId && Math.hypot(e.clientX - cardPointer.x, e.clientY - cardPointer.y) > 10) resetCardTaps();
}, { passive: true });
root.addEventListener("pointerup", (e) => {
  var _a;
  const p = cardPointer;
  cardPointer = null;
  if ((p == null ? void 0 : p.id) === e.pointerId && ((_a = e.target.closest(".hand-card")) == null ? void 0 : _a.dataset.action) === p.card && performance.now() - p.at <= 500 && Math.hypot(e.clientX - p.x, e.clientY - p.y) <= 10) completedCardTap = { ...p, at: performance.now() };
  else resetCardTaps();
}, { passive: true });
root.addEventListener("pointercancel", resetCardTaps, { passive: true });
document.addEventListener("scroll", resetCardTaps, { passive: true, capture: true });
window.addEventListener("blur", resetCardTaps);
document.addEventListener("visibilitychange", resetCardTaps);
function speedSample(operation) {
  const row = { operation: ["bid", "play", "trump", "partners", "ready", "pause", "resume", "join", "create", "clock", "presenceSync", "presenceAccess", "exchange"].includes(operation) ? operation : "other", mode: (room == null ? void 0 : room.mode) || null, status: 0, stages: {}, started: performance.now() };
  speedRows.push(row);
  if (speedRows.length > 200) {
    const old = speedRows.shift();
    speedPending.delete(old);
  }
  return row;
}
function speedReport() {
  const metrics = {};
  for (const key of ["request", "clientToken", "queue", "auth", "read", "begin", "commit", "presence", "total", "snapshot", "frame", "visible"]) {
    const values = speedRows.map((r) => r.stages[key]).filter(Number.isFinite).sort((a, b) => a - b);
    if (values.length) metrics[key] = { samples: values.length, medianMs: Math.round(values[Math.floor((values.length - 1) * 0.5)]), p95Ms: Math.round(values[Math.ceil(values.length * 0.95) - 1]) };
  }
  return { version: 1, scope: "Local session only; timings in milliseconds. Frame means a next-frame opportunity, not physical-display FPS.", metrics, samples: speedRows.map(({ operation, mode, status: status2, stages, error: error2, background }) => ({ operation, mode, status: status2, stages: { ...stages }, ...error2 ? { error: error2 } : {}, ...background ? { background: true } : {} })) };
}
function speedSnapshot(id, revision) {
  if (!Number.isFinite(revision)) return;
  speedSnapshots.set(id + ":" + revision, performance.now());
  if (speedSnapshots.size > 64) speedSnapshots.delete(speedSnapshots.keys().next().value);
}
function speedWatch(row, id, revision) {
  if (!row || !Number.isFinite(revision)) return;
  row.room = id;
  row.revision = revision;
  speedPending.add(row);
  speedFrame();
}
function speedFrame() {
  var _a;
  if (document.hidden) {
    for (const row of speedPending) row.background = true;
    speedPending.clear();
    return;
  }
  for (const row of speedPending) {
    if (!room || room.id !== row.room) {
      speedPending.delete(row);
      continue;
    }
    if (Number(root.dataset.revision) < row.revision || room.revision < row.revision) continue;
    const seated = (_a = room.hand) == null ? void 0 : _a.seatMap.some((p) => p.uid === uid());
    if (R.active(room) && seated && (own.handId !== room.hand.id || own.cards.length !== room.hand.counts[uid()])) continue;
    if (row.frameQueued) continue;
    let at = speedSnapshots.get(row.room + ":" + row.revision);
    if (at === void 0) {
      for (const [key, time] of speedSnapshots) if (key.startsWith(row.room + ":") && Number(key.slice(row.room.length + 1)) >= row.revision) at = at === void 0 ? time : Math.min(at, time);
    }
    if (at === void 0) continue;
    at = Math.max(row.started, at);
    row.stages.snapshot = Math.max(0, at - row.started);
    row.frameQueued = true;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!document.hidden && (room == null ? void 0 : room.id) === row.room && Number(root.dataset.revision) >= row.revision) {
        row.stages.frame = Math.max(0, performance.now() - at);
        row.stages.visible = performance.now() - row.started;
      } else row.background = true;
      speedPending.delete(row);
    }));
  }
}
async function showSpeed() {
  var _a;
  const report = speedReport(), labels = { request: "Request round trip", clientToken: "Device token", queue: "Room queue", auth: "Server identity", read: "Database reads", begin: "Transaction start", commit: "Database commit", presence: "Presence lookup", total: "Server total", snapshot: "Move to snapshot", frame: "Snapshot to next frame", visible: "Move to next frame" };
  const text = Object.entries(report.metrics).map(([k, v]) => `${labels[k]}: median ${v.medianMs} ms \xB7 p95 ${v.p95Ms} ms (${v.samples})`).join("\n");
  const choice = await gameDialog({ title: "Connection & performance", message: (text || "No timing samples yet. Play a few turns, then check again.") + "\n\nLast 200 requests, on this phone only. No names, cards or login tokens are included.", choices: [{ value: "copy", label: "Copy report" }, { value: "cancel", label: "Close" }] });
  if (choice === "copy") {
    const value = JSON.stringify(speedReport(), null, 2);
    try {
      if (!((_a = navigator.clipboard) == null ? void 0 : _a.writeText)) throw Error();
      await navigator.clipboard.writeText(value);
      notice("Performance report copied");
    } catch {
      await gameDialog({ title: "Copy performance report", message: "Select and copy this local timing report.", input: { label: "Report JSON", value, readOnly: true, maxLength: 2e5 }, choices: [{ value: "cancel", label: "Close" }] });
    }
  }
}
let renderFrame = null, motionQueue = [], collectionUntil = 0, collectionTimer = null, pendingCollection = null;
let tablePlayback = null;
const CARD_READ_MS = 1500, TRICK_READ_MS = 1e3;
let reduced = localStorage.getItem("kaliReducedMotion") === "true" || matchMedia("(prefers-reduced-motion: reduce)").matches;
let soundEnabled = localStorage.getItem("kaliSound") === "true", audioContext = null, lastSoundTurn = "", lastWarning = "";
function unlockAudio() {
  if (!soundEnabled) return;
  try {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    audioContext = audioContext || new Audio();
    if (audioContext.state === "suspended") audioContext.resume().catch(() => {
    });
  } catch {
  }
}
function playSound(kind) {
  if (!soundEnabled || document.hidden || !audioContext || audioContext.state !== "running") return;
  try {
    const notes = { card: [420], deal: [330, 440, 550], trump: [440, 660], reveal: [523, 659, 784], trick: [520, 780], turn: [660, 880], warning: [440], tap: [340] }[kind] || [];
    notes.forEach((hz, i) => {
      const o = audioContext.createOscillator(), g = audioContext.createGain(), t = audioContext.currentTime + i * 0.085;
      o.type = "sine";
      o.frequency.value = hz;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.055, t + 8e-3);
      g.gain.exponentialRampToValueAtTime(1e-3, t + 0.075);
      o.connect(g);
      g.connect(audioContext.destination);
      o.start(t);
      o.stop(t + 0.08);
      o.onended = () => {
        o.disconnect();
        g.disconnect();
      };
    });
  } catch {
  }
}
document.addEventListener("pointerdown", unlockAudio, { passive: true });
const esc = (v) => String(v != null ? v : "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const uid = () => solo ? SOLO_ME : user == null ? void 0 : user.uid, name = (id) => {
  var _a;
  return ((_a = room == null ? void 0 : room.members[id]) == null ? void 0 : _a.name) || "Player";
};
const btn = (text, action, disabled = false, style = "") => `<button type="button" ${disabled || (busy || uncertainCommand) && !localActions.has(action) && action !== "retry-move" ? "disabled" : ""} data-action="${esc(action)}" class="${style}">${text}</button>`;
const sign = (n) => (n > 0 ? "+" : "") + n, suit = (s) => R.SYMBOLS[s] || "\u2014";
const cardHTML = (c, extra = "") => {
  const v = R.card(c);
  return `<span class="face ${["H", "D"].includes(v.suit) ? "red" : ""} ${extra}"><b>${v.rank}</b><i>${suit(v.suit)}</i><small>${R.points(c)} pts</small></span>`;
};
let noticeTimer = null;
function notice(s) {
  const box = document.getElementById("notice");
  box.textContent = s;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => box.textContent = "", 6e3);
}
let activeDialog = null;
function gameDialog({ title, message, choices, input = null }) {
  if (activeDialog) activeDialog(null);
  return new Promise((resolve) => {
    const focused = document.activeElement, layer = document.createElement("div");
    layer.className = "game-dialog-layer";
    layer.innerHTML = `<section class="game-dialog" role="dialog" aria-modal="true" aria-labelledby="game-dialog-title" aria-describedby="game-dialog-description"><span class="eyebrow">\u2660 3 PATTI PRO</span><h2 id="game-dialog-title">${esc(title)}</h2><p id="game-dialog-description">${esc(message)}</p>${input ? `<label>${esc(input.label)}<input name="dialogValue" maxlength="${input.maxLength || 80}" value="${esc(input.value || "")}" ${input.readOnly ? "readonly" : ""}></label>` : ""}<div class="game-dialog-actions">${choices.map((c) => `<button type="button" data-choice="${esc(c.value)}" class="${c.style || ""}"><b>${esc(c.label)}</b>${c.description ? `<small>${esc(c.description)}</small>` : ""}</button>`).join("")}</div></section>`;
    const close = (value) => {
      if (activeDialog !== close) return;
      activeDialog = null;
      layer.remove();
      root.removeAttribute("aria-hidden");
      if (focused == null ? void 0 : focused.isConnected) focused.focus({ preventScroll: true });
      resolve(value);
    };
    activeDialog = close;
    layer.addEventListener("click", (e) => {
      const button = e.target.closest("[data-choice]");
      if (button) {
        const value = button.dataset.choice;
        close(value === "cancel" ? null : input && value === "confirm" ? layer.querySelector("input").value : value);
      } else if (e.target === layer) close(null);
    });
    layer.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close(null);
      } else if (e.key === "Tab") {
        const fields = Array.from(layer.querySelectorAll("input,button")), index = fields.indexOf(document.activeElement), next = (index + (e.shiftKey ? -1 : 1) + fields.length) % fields.length;
        e.preventDefault();
        fields[next].focus();
      } else if (e.key === "Enter" && e.target.tagName === "INPUT" && !(input == null ? void 0 : input.readOnly)) {
        e.preventDefault();
        close(e.target.value);
      }
    });
    document.body.appendChild(layer);
    root.setAttribute("aria-hidden", "true");
    const first = layer.querySelector("input") || layer.querySelector('[data-choice="cancel"]') || layer.querySelector("button");
    first.focus({ preventScroll: true });
  });
}
window.kaliDismissDialog = () => {
  if (!activeDialog) return false;
  activeDialog(null);
  return true;
};
const inLiveHand = () => !!(room && R.active(room) && room.hand.seatMap.some((p) => p.uid === uid()));
async function mayLeave() {
  return !!solo || !inLiveHand() || await gameDialog({ title: "Leave this hand?", message: "The game pauses for everyone until you come back. Your seat, cards and scores stay saved.", choices: [{ value: "leave", label: "Leave for now", style: "danger" }, { value: "cancel", label: "Stay" }] }) === "leave";
}
window.kaliBack = () => {
  if (window.kaliDismissDialog()) return true;
  if (room && (scoreOpen || historyOpen || screen === "manage")) {
    scoreOpen = false;
    historyOpen = false;
    screen = "room";
    render();
    return true;
  }
  if (solo) {
    leaveRoomView();
    return true;
  }
  if (!inLiveHand()) return false;
  mayLeave().then((leave) => {
    if (leave) location.href = "../index.html";
  });
  return true;
};
window.kaliPractice = () => !!solo;
window.kaliKeepAwake = () => !!(room && !solo && room.status !== "stopped");
let wakeLock = null;
function syncWakeLock() {
  if (!navigator.wakeLock) return;
  const wanted = window.kaliKeepAwake() && !document.hidden;
  if (!wanted) {
    const held = wakeLock;
    wakeLock = null;
    if (held == null ? void 0 : held.release) held.release().catch(() => {
    });
    return;
  }
  if (wakeLock) return;
  const pending = wakeLock = {};
  navigator.wakeLock.request("screen").then((lock) => {
    if (wakeLock !== pending) {
      lock.release().catch(() => {
      });
      return;
    }
    wakeLock = lock;
    lock.addEventListener("release", () => {
      if (wakeLock === lock) wakeLock = null;
    });
  }, () => {
    if (wakeLock === pending) wakeLock = null;
  });
}
function askConfirm(title, message, label = "Confirm") {
  return gameDialog({ title, message, choices: [{ value: "confirm", label, style: "danger" }, { value: "cancel", label: "Cancel" }] }).then((value) => value === "confirm");
}
async function api(body, endpoint = "kaliApi") {
  var _a;
  const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 25e3), row = speedSample(((_a = body.action) == null ? void 0 : _a.type) || body.operation || endpoint);
  let received = false;
  try {
    const headers = { "Content-Type": "application/json" };
    if (user) {
      const start = performance.now(), aborted = new Promise((_, reject) => controller.signal.addEventListener("abort", () => reject(new Error("Connection timed out.")), { once: true }));
      try {
        headers.Authorization = "Bearer " + await Promise.race([user.getIdToken(), aborted]);
      } finally {
        row.stages.clientToken = performance.now() - start;
      }
    }
    let res = await fetch(host + endpoint, { method: "POST", headers, body: JSON.stringify({ ...body, clientProtocol: 2 }), cache: "no-store", signal: controller.signal });
    received = true;
    if (res.status === 401 && user) {
      headers.Authorization = "Bearer " + await user.getIdToken(true);
      received = false;
      res = await fetch(host + endpoint, { method: "POST", headers, body: JSON.stringify({ ...body, clientProtocol: 2 }), cache: "no-store", signal: controller.signal });
      received = true;
    }
    row.status = res.status;
    const timingPattern = /([a-zA-Z]+);dur=([0-9.]+)/g;
    let match;
    while ((match = timingPattern.exec(res.headers.get("Server-Timing") || "")) !== null) if (["queue", "auth", "read", "begin", "commit", "presence", "total"].includes(match[1])) row.stages[match[1]] = Number(match[2]);
    let value;
    try {
      value = await res.json();
    } catch {
      const e = Error("The game server does not answer. Check your internet and try again.");
      e.retryable = true;
      throw e;
    }
    if (!res.ok) {
      const e = Error(value.error || "Action failed");
      const retrySeconds = Number(res.headers.get("Retry-After"));
      if (Number.isFinite(retrySeconds) && retrySeconds > 0) e.retryAt = Date.now() + Math.min(300, retrySeconds) * 1e3;
      if (value.code === "RESOURCE_EXHAUSTED") databaseRetryAt = e.retryAt || Date.now() + 3e5;
      e.retryable = res.status === 401 || res.status === 429 || res.status >= 500 || /^Server connection/.test(value.error || "");
      throw e;
    }
    if (value.serverNow) clockAnchor = { server: value.serverNow, mono: performance.now() };
    if (body.roomId && body.action) speedWatch(row, body.roomId, value.revision);
    return value;
  } catch (e) {
    row.error = controller.signal.aborted ? "timeout" : received ? "rejected" : "network";
    if (controller.signal.aborted) {
      const error2 = Error("Connection timed out. Your table state is preserved; reconnect and retry.");
      error2.retryable = true;
      throw error2;
    }
    if (!received) {
      e.retryable = true;
      if (e.name === "TypeError" || /network/i.test(e.code || "")) {
        const error2 = Error("No connection to the game server. Check your internet and try again.");
        error2.retryable = true;
        throw error2;
      }
    }
    throw e;
  } finally {
    clearTimeout(timeout);
    row.stages.request = performance.now() - row.started;
  }
}
function disableControls() {
  renderedMarkup = null;
  root.querySelectorAll("button").forEach((b) => {
    if (!localActions.has(b.dataset.action) && !(b.dataset.action === "retry-move" && !busy)) b.disabled = true;
  });
}
async function submitMove(body) {
  var _a;
  const owner = uid(), current = () => (room == null ? void 0 : room.id) === body.roomId && uid() === owner;
  busy = true;
  savePending(body);
  pendingSince = performance.now();
  disableControls();
  render();
  try {
    await api(body);
    forgetPending(body);
    if (current()) {
      uncertainCommand = null;
      recoveryAttempts = 0;
      pendingRetryAt = 0;
    }
    return true;
  } catch (e) {
    pendingRetryAt = e.retryAt || 0;
    if (!e.retryable) forgetPending(body);
    if (current()) uncertainCommand = e.retryable ? body : null;
    if (!e.retryable && ((_a = body.action) == null ? void 0 : _a.type) === "play" && submittedCardTurn === JSON.stringify([owner, body.roomId, body.handId, body.turnGeneration])) submittedCardTurn = null;
    notice(e.message);
    return false;
  } finally {
    busy = false;
    pendingSince = 0;
    render();
    recoverPending();
  }
}
const soloRandom = (n) => {
  const limit = Math.floor(4294967296 / n) * n, a = new Uint32Array(1);
  do
    crypto.getRandomValues(a);
  while (a[0] >= limit);
  return a[0] % n;
};
function loadSolo() {
  try {
    const saved = JSON.parse(localStorage.getItem(SOLO_KEY) || "null");
    if ((saved == null ? void 0 : saved.v) === 1 && saved.room.members[SOLO_ME] && R.publicState(saved.room).id) return saved.room;
  } catch {
  }
  return null;
}
function rememberSolo(value) {
  soloSaved = value ? { mode: value.mode, hand: value.handNumber } : null;
  try {
    if (value) localStorage.setItem(SOLO_KEY, JSON.stringify({ v: 1, room: value }));
    else localStorage.removeItem(SOLO_KEY);
  } catch {
  }
}
function openSolo(value) {
  leaveRoomView();
  screen = "room";
  applySolo(value);
}
function newSolo(mode) {
  const now = Date.now(), profile = profiles.find((p) => p.id === localStorage.getItem("kaliPlayerId"));
  let r = R.create({ id: "practice_" + now, code: "PRACTICE", uid: SOLO_ME, playerId: SOLO_ME, name: String((profile == null ? void 0 : profile.name) || "You").slice(0, 60), sessionName: "Practice", mode }, now);
  for (let seat = 2; seat <= mode; seat++) r = R.command(r, SOLO_ME, { type: "bot", seat, botId: "bot_" + seat }, now, soloRandom);
  openSolo(R.command(r, SOLO_ME, { type: "ready" }, now, soloRandom));
}
function applySolo(next) {
  var _a;
  const h = next.hand, ended = (h == null ? void 0 : h.phase) === "complete" && ((_a = solo == null ? void 0 : solo.hand) == null ? void 0 : _a.id) === h.id && solo.hand.phase !== "complete";
  if (ended) next.records = [{ ...next.lastResult, handNumber: h.number }, ...next.records || []].slice(0, 25);
  if (R.active(next) && h.turn === SOLO_ME) h.deadline = null;
  next.events = [];
  solo = next;
  records = next.records || [];
  historyMore = false;
  rememberSolo(next);
  own = R.privateState(next, SOLO_ME);
  receiveRoomSnapshot(R.publicState(next));
  scheduleSolo();
}
function scheduleSolo() {
  clearTimeout(soloTimer);
  soloTimer = null;
  if (solo && !document.hidden && R.active(solo) && solo.members[solo.hand.turn].kind === "bot") soloTimer = setTimeout(moveSolo, SOLO_BOT_MS);
}
function moveSolo() {
  soloTimer = null;
  if (!solo || document.hidden || !R.active(solo)) return;
  const p = solo.members[solo.hand.turn];
  if (p.kind !== "bot") return;
  if (showingPlayback()) {
    soloTimer = setTimeout(moveSolo, 150);
    return;
  }
  const play = (difficulty) => R.command(solo, p.uid, { ...KaliBot.decide(R.publicState(solo), p.uid, R.privateState(solo, p.uid).cards, difficulty), automatic: true, reason: "bot" }, Date.now(), soloRandom);
  let next;
  try {
    next = play(p.difficulty);
  } catch {
    next = play("easy");
  }
  applySolo(next);
}
function soloCommand(action) {
  try {
    applySolo(R.command(solo, SOLO_ME, action, Date.now(), soloRandom));
    return true;
  } catch (e) {
    notice(e.message);
    return false;
  }
}
async function command(action) {
  var _a, _b;
  if (solo) return soloCommand(action);
  if (!room || busy) return;
  if (uncertainCommand) {
    notice("Confirm your pending move before choosing another action.");
    return false;
  }
  if (!navigator.onLine) {
    notice("Offline. Reconnect to continue.");
    return false;
  }
  return submitMove({ roomId: room.id, revision: room.revision, handId: (_a = room.hand) == null ? void 0 : _a.id, turnGeneration: (_b = room.hand) == null ? void 0 : _b.turnGeneration, commandId: crypto.randomUUID(), action });
}
function seatConnected() {
  if (solo) return true;
  const me = room == null ? void 0 : room.members[uid()];
  return !!(navigator.onLine && connectionReady && (me == null ? void 0 : me.connected) === true && me.status !== "Disconnected");
}
function recoveryPanel() {
  if (room && (uncertainCommand == null ? void 0 : uncertainCommand.roomId) === room.id) return `<section class="connection-recovery" role="status"><span>Still waiting for confirmation. Retry your last move.</span>${btn(busy ? "Sending\u2026" : "Retry pending move", "retry-move", busy)}</section>`;
  return room && room.status !== "stopped" && !seatConnected() ? `<section class="connection-recovery" role="status"><span>${navigator.onLine ? "Restoring your seat\u2026" : "Offline \xB7 reconnect when internet returns"}</span>${btn(reconnectBusy ? "Retrying\u2026" : "\u21BB Reconnect", "reconnect", reconnectBusy)}</section>` : "";
}
function missingPlayers() {
  return R.active(room) ? room.hand.seatMap.filter((p) => p.kind !== "bot" && !room.members[p.uid].connected) : [];
}
function pauseControl() {
  return room.admin === uid() && room.status !== "stopped" ? btn(room.paused ? "Resume" : "Pause", room.paused ? "resume" : "pause", room.paused && missingPlayers().length > 0) : "";
}
function pauseBanner() {
  if (!room.paused) return "";
  const missing = missingPlayers(), owner = room.admin === uid();
  return `<section class="pause-banner"><h2>\u2161 Game paused</h2><p>${missing.length ? "Waiting for " + missing.map((p) => esc(name(p.uid))).join(", ") + ". Their seats, cards and remaining time are preserved." : "Admin paused the table. Cards and remaining time are preserved."}</p><div class="pause-actions">${owner ? btn("Resume game", "resume", missing.length > 0) + (R.active(room) ? btn("Void hand & replace player", "void-replace", false, "danger") : "") : "<p>" + (missing.length ? "When everyone is back, the game goes on. If it stays paused, ask the admin to press Resume." : "The admin will resume the game.") + "</p>"}</div>${owner && missing.length ? '<p class="muted">When everyone is back, press Resume if the game does not go on. Or void this unfinished hand to choose a replacement. Completed scores stay saved.</p>' : ""}</section>`;
}
function endSolo() {
  if (!solo) return;
  clearTimeout(soloTimer);
  soloTimer = null;
  solo = null;
  records = [];
  historyOpen = false;
}
function loadTables() {
  const who = user == null ? void 0 : user.uid;
  if (!who) return;
  api({ operation: "liveRooms" }).then((v) => {
    if ((user == null ? void 0 : user.uid) !== who) return;
    const merged = new Map(v.rooms.map((r) => [r.roomId, r]));
    for (const r of cloudRooms) {
      const saved = merged.get(r.roomId);
      if (saved ? (r.revision || 0) >= (saved.revision || 0) : r.roomId === subscribedRoomId) merged.set(r.roomId, r);
    }
    cloudRooms = [...merged.values()];
    render();
  }).catch(() => {
  });
}
function leaveRoomView() {
  endSolo();
  scoreOpen = false;
  historyOpen = false;
  uncertainCommand = null;
  clearTimeout(recoveryTimer);
  recoveryTimer = null;
  window.kaliDismissDialog();
  clearCollection();
  subscribedRoomId = null;
  room = null;
  own = { cards: [] };
  previous = null;
  selected = null;
  loadingRoom = false;
  error = "";
  screen = "home";
  unsubs.forEach((f) => f());
  unsubs = [];
  if (connection) {
    const old = connection;
    connection = null;
    old.remove().catch(() => {
    });
  }
  connectionReady = false;
  syncLegacyMemberships();
  loadTables();
  render();
}
async function reconnectSeat() {
  if (!room || !user || reconnectBusy) return;
  if (!navigator.onLine) {
    notice("Offline. Turn on your internet, then tap Reconnect.");
    return;
  }
  const id = room.id;
  reconnectBusy = true;
  render();
  try {
    await user.getIdToken(true);
    recoveryAttempts = 0;
    if (isCloudRoom(id)) {
      await enter(id);
      return;
    }
    if (seatConnected()) {
      const reply = await api({ operation: "presenceSync", roomId: id });
      if (reply.connected) {
        recoverPending();
        notice("Your seat is connected.");
        return;
      }
    }
    notice("Reconnecting to your existing seat\u2026");
    presence.goOffline();
    presence.goOnline();
    await enter(id);
    const until = Date.now() + 15e3;
    while (subscribedRoomId === id && !seatConnected() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
    if (subscribedRoomId !== id) return;
    notice(seatConnected() ? "Connected \xB7 your seat and cards are restored." : "Still reconnecting. Check your internet; your game state is preserved.");
  } catch (e) {
    notice(e.message || "Reconnect failed. Your game state is preserved.");
  } finally {
    reconnectBusy = false;
    render();
  }
}
function header() {
  return `<header><a href="../index.html" class="brand">\u2660 <span>3 PATTI <b>PRO</b></span></a><span class="connection ${solo || navigator.onLine && (isCloudRoom(room == null ? void 0 : room.id) || databaseRetryAt <= Date.now()) ? "" : "offline"}">${solo ? "\u25CF PRACTICE" : databaseRetryAt > Date.now() && !isCloudRoom(room == null ? void 0 : room.id) ? "\u25CF DATABASE LIMIT" : !navigator.onLine ? "\u25CF RECONNECTING" : room && !seatConnected() ? "\u25CB RECONNECTING" : "\u25CF ONLINE"}</span>${room ? btn(solo ? "Exit" : "Rooms", "home", false, "quiet") : ""}${btn(soundEnabled ? "Sound on" : "Sound off", "sound", false, "quiet")}${btn(reduced ? "Motion off" : "Motion on", "motion", false, "quiet")}</header>`;
}
function practiceCard() {
  return `<section class="panel practice-card"><h2>Practice with computers</h2><p class="muted">You alone against smart computers. Works without internet. Points here don\u2019t count in your scores.</p>${soloSaved ? btn("Continue \xB7 " + soloSaved.mode + " players \xB7 hand " + soloSaved.hand, "practice-resume", false, "gold practice-continue") : ""}<div class="practice-modes">${[4, 6].map((n) => btn((soloSaved ? "New \xB7 " : "") + n + " players", "practice-" + n, false, soloSaved ? "" : "gold")).join("")}</div></section>`;
}
const TABLE_STATE = { lobby: "Waiting to start", playing: "Hand running", between: "Between hands" };
function openTables() {
  const rows = [...memberships, ...cloudRooms].filter((r) => !["stopped", "Removed"].includes(r.status));
  return rows.length ? `<section class="panel open-tables"><h2>Your open tables${rows.length > 1 ? ` \xB7 ${rows.length}` : ""}</h2>${rows.map((r) => `<button type="button" ${busy ? "disabled" : ""} data-action="room:${esc(r.roomId)}" class="room-link"><span><strong>${esc(r.sessionName || "Table " + r.code)}</strong><small>${esc(TABLE_STATE[r.status] || r.status)}${r.code ? " \xB7 Room " + esc(r.code) : ""}</small></span><b>Open</b></button>`).join("")}${admin ? btn("+ Create another table", "new-table") + '<p class="muted">Every admin can open tables at the same time. If you leave a running hand, that table waits for you.</p>' : ""}</section>` : "";
}
function home() {
  return `${openTables()}<section class="hero"><span class="eyebrow">THE SAME GAME. NOW AT YOUR TABLE.</span><div class="hero-cards">${cardHTML("AS")}${cardHTML("3S")}${cardHTML("AH")}</div><h1>Kali Ki Tidi</h1><p>250 points. One Hukum. Your next great hand.</p>${btn("Check connection speed", "diagnostics", false, "quiet")}</section>${practiceCard()}<section class="home-grid"><form id="join"><h2>Join your table</h2><label>Your name<select name="playerId" required><option value="">Select from existing Players</option>${profiles.map((p) => `<option value="${esc(p.id)}" ${localStorage.getItem("kaliPlayerId") === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label><p class="muted">Choose your existing name, then take an empty seat. No admin approval needed.</p><label>Room code<input name="code" required maxlength="8" pattern="[A-Za-z2-9]{8}" value="${esc(new URLSearchParams(location.hash.slice(1)).get("join") || "")}" autocapitalize="characters"></label><button class="gold" ${mutationBlocked() ? "disabled" : ""}>Join game \u2192</button></form>${admin ? `<form id="create"><h2>Create a table</h2><label>Session name<input name="sessionName" required maxlength="80" placeholder="e.g. Huzefa house \xB7 Friday"></label><label>Your player profile<select name="playerId" required>${profiles.map((p) => `<option value="${esc(p.id)}" ${localStorage.getItem("kaliPlayerId") === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label><label>Players<select name="mode"><option value="4">4 players \xB7 40 cards</option><option value="6">6 players \xB7 42 cards</option></select></label><details><summary>Deck configuration</summary><label>First six<select name="six1">${R.SUITS.map((s) => `<option ${s === "C" ? "selected" : ""} value="${s}">${suit(s)} ${R.NAMES[s]}</option>`).join("")}</select></label><label>Second six<select name="six2">${R.SUITS.map((s) => `<option ${s === "D" ? "selected" : ""} value="${s}">${suit(s)} ${R.NAMES[s]}</option>`).join("")}</select></label><label>Additional three<select name="extraThree">${["H", "C", "D"].map((s) => `<option value="${s}">${suit(s)} ${R.NAMES[s]}</option>`).join("")}</select></label></details><button class="gold" ${mutationBlocked() ? "disabled" : ""}>Create room</button></form>` : location.hostname === "appassets.androidplatform.net" ? window.KALI_NATIVE_PENDING ? `<section class="panel"><h2>Signing you in\u2026</h2><p>Your name and your seats stay saved in this app.</p></section>` : `<section class="panel"><h2>Create a room</h2><p class="muted">Only the admin can create a room. Log in on the Home page of this app.</p><a class="native-login" href="../index.html?nativeLogin=1">Log in on the Home page \u2192</a></section>` : `<form id="login"><h2>Admin sign in</h2><p class="muted">Use your existing 3 Patti PRO account to create and manage tables.</p><label>Email<input name="email" type="email" required autocomplete="username"></label><label>Password<input name="password" type="password" required autocomplete="current-password"></label><button>Sign in</button></form>`}</section><p class="muted finished-note">Finished tables are in 3 Patti PRO \u2192 History \u2192 Sessions.</p><details class="panel"><summary>How to play</summary><p>Clockwise play. Default bidder opens 155; raise by 5 or permanently PASS. Choose Hukum and call any card outside your hand. Follow suit when possible; trumping when void is optional. The called-card holder reveals only when that card is played.</p><p>A/K/Q/J/10 = 10 points, each 5 = 5, 3\u2660 = 30. All cards total 250. 3\u2660 can lose to trump. Four players: one secret partner. Six players: one direct and one secret partner, possibly the same person.</p><p>Win: bidder +2\xD7bid, distinct partners +bid, opponents 0. Loss: bidder \u2212bid, partners \u2212rounded half bid, opponents +bid. Human bid/card turns last 30 seconds. Timeout passes or plays a legal card. Session ends only when admin stops it.</p></details>`;
}
function liveRoom() {
  const owner = room.admin === uid(), panel = scoreOpen ? "scores" : historyOpen ? "history" : screen === "manage" ? "manage" : null, panelTitle = panel === "scores" ? solo ? "Practice scores" : "Session scores" : panel === "history" ? "Hand history" : "Manage table";
  return `<section class="room-head live"><h1 title="${esc(room.sessionName)}">${esc(room.sessionName || room.code)}</h1><div class="room-actions">${solo ? btn("End game", "practice-end", false, "danger") : btn("\u2197", "share", false, "gold") + pauseControl() + (owner ? btn("Stop Session", "stop", false, "danger") : "")}</div></section>${table()}<nav class="toolbar live-tools" aria-label="Table options">${btn("Scores", "scores")}${btn("History", "history")}${solo ? btn("Exit", "home") : owner ? btn("Manage", "manage") : btn("Leave", "leave")}</nav>${panel ? `<section class="table-drawer" role="dialog" aria-modal="true" aria-label="${panelTitle}"><div class="drawer-top"><strong>${panelTitle}</strong>${btn("Close", "close-panel")}</div><div class="drawer-body">${panel === "scores" ? (solo ? "" : btn("\u21BB Reconnect", "reconnect", reconnectBusy) + btn("Check speed", "diagnostics")) + scoreboard() : panel === "history" ? history() : btn("Rename session", "rename-session") + management()}</div></section>` : ""}${pauseBanner()}`;
}
function lobby() {
  if (liveTable()) return liveRoom();
  const me = room.members[uid()], isOwner = room.admin === uid(), seated = R.ordered(room), hasHand = R.active(room), resultFirst = !!room.lastResult && !hasHand && room.status !== "stopped" && seated.length === room.mode;
  return `<section class="room-head ${hasHand ? "live" : ""}"><div><span class="eyebrow">${room.mode} PLAYERS \xB7 250 POINTS</span><h1>${esc(room.sessionName || "Table " + room.code)}</h1><p class="room-code">${solo ? "Hand " + room.handNumber + " finished" : "Room " + esc(room.code)}</p>${solo ? "" : `<p>Clockwise seats \xB7 ${room.status === "stopped" ? "Session complete" : "Session stays open until admin stops it"}</p>`}</div><div class="room-actions">${solo ? btn("End game", "practice-end", false, "danger") : btn("\u2197 Invite", "share", false, "gold") + (isOwner && room.status !== "stopped" ? btn("Stop Session", "stop", false, "danger") : "")}</div></section>${resultFirst ? results() : ""}${hasHand ? table() : `<div class="lobby-seats of${room.mode} ${seated.length < room.mode && room.status !== "stopped" ? "open" : ""}">${Array.from({ length: room.mode }, (_, i) => {
    const p = seated.find((p2) => p2.seat === i + 1);
    return `<article data-seat="${i + 1}" class="seat-card ${p ? p.uid === uid() ? "self" : "" : "empty"}"><span class="seat-number">SEAT ${i + 1}</span><div class="avatar">${(p == null ? void 0 : p.kind) === "bot" ? "\u265F" : esc(((p == null ? void 0 : p.name) || "?").slice(0, 1).toUpperCase())}</div><h3>${esc((p == null ? void 0 : p.name) || "Empty")}</h3><span class="badge">${p ? p.kind === "bot" ? "COMPUTER" : p.uid === uid() ? "YOU" : "PLAYER" : "OPEN"}</span>${p ? `<p>${status(p)}</p>` : room.status !== "stopped" ? `<div class="seat-actions">${(me == null ? void 0 : me.approved) ? btn(me.seat ? "Move here" : "Sit here", "claim-seat:" + (i + 1), busy, me.seat ? "" : "gold") : ""}${isOwner ? btn("+ Computer", "bot:" + (i + 1)) : ""}</div>` : ""}</article>`;
  }).join("")}</div>`}${room.lastResult && !hasHand && !resultFirst ? results() : ""}${room.status === "stopped" ? `<section class="panel"><h2>Final session scorecard</h2>${scoreboard()}<p>Completed hands are saved in 3 Patti PRO history.</p></section>` : ""}<div class="toolbar">${room.status !== "stopped" && !solo ? btn("\u21BB Reconnect", "reconnect", reconnectBusy) + pauseControl() : ""}${btn(solo ? "Practice scores" : "Session scores", "scores")}${btn("Hand history", "history")}${solo ? btn("Exit", "home") : isOwner ? btn("Manage table", "manage") + btn("Rename session", "rename-session") : btn("Leave room", "leave", room.status === "stopped")}</div>${scoreOpen ? `<section class="panel"><h2>${solo ? "Practice scores" : "Current session \xB7 starts from zero"}</h2>${solo ? "" : btn("Check speed", "diagnostics")}${scoreboard()}</section>` : ""}${historyOpen ? history() : ""}${isOwner && screen === "manage" ? management() : ""}${pauseBanner()}`;
}
function readyNote(me, isOwner, seated) {
  if (room.paused) return "Session paused \xB7 Admin must Resume before Ready.";
  if (solo) return "Practice is saved. Deal the next hand when you like.";
  if (R.allReadyExceptAdmin(room)) return isOwner ? "Everyone is ready. Deal when you like." : "Waiting for Admin to start next hand.";
  const empty = room.mode - seated.length, waiting = seated.filter((p) => p.uid !== uid() && p.uid !== room.admin && !p.ready).map((p) => esc(p.name)).join(", ");
  if (empty) return empty === 1 ? "1 seat is still empty." : empty + " seats are still empty.";
  if (isOwner || (me == null ? void 0 : me.ready) || !me || me.seat === null) return waiting ? "Waiting for " + waiting + "." : "Waiting for Admin to start next hand.";
  return room.lastResult ? "Review your result, then mark Ready." : "Tap Ready when you want to play.";
}
function lobbyReady() {
  const me = room.members[uid()], isOwner = room.admin === uid(), seated = R.ordered(room);
  return `<section class="ready-bar lobby-ready" aria-label="Lobby readiness"><p>${readyNote(me, isOwner, seated)}</p>${(me == null ? void 0 : me.seat) !== null && (me == null ? void 0 : me.approved) ? btn(solo ? "Deal next hand" : isOwner ? room.startedAt ? "READY \xB7 Deal next hand" : "READY \xB7 Start session" : me.ready ? "\u2713 Ready" : "I am READY", "ready", room.paused || !seatConnected() || (isOwner ? !R.allReadyExceptAdmin(room) : me.ready), "gold") : `<p class="muted">${seated.length === room.mode ? "All seats occupied. Waiting for a seat." : "Choose an empty seat to join."}</p>${!(me == null ? void 0 : me.approved) && (me == null ? void 0 : me.requestedPlayerId) ? btn("Confirm my player profile", "confirm-profile", busy, "gold") : ""}`}</section>`;
}
let observedDock = null;
const dockObserver = typeof ResizeObserver === "function" ? new ResizeObserver(() => measureLobbyDock()) : null;
function measureLobbyDock() {
  if (!observedDock) return;
  const height = Math.ceil(observedDock.getBoundingClientRect().height) + "px";
  if (document.documentElement.style.getPropertyValue("--lobby-dock-height") !== height) document.documentElement.style.setProperty("--lobby-dock-height", height);
}
function observeLobbyDock() {
  const dock = root.querySelector(".lobby-ready");
  if (dock !== observedDock) {
    if (observedDock) dockObserver == null ? void 0 : dockObserver.unobserve(observedDock);
    observedDock = dock;
    if (dock) {
      dockObserver == null ? void 0 : dockObserver.observe(dock);
      measureLobbyDock();
    }
  }
}
window.addEventListener("resize", measureLobbyDock, { passive: true });
function status(p) {
  return !p.connected && p.kind !== "bot" ? "\u25CB Disconnected" : p.ready ? "\u2713 Ready" : esc(p.status);
}
const sortedHand = (cards) => cards.slice().sort((a, b) => R.SUITS.indexOf(R.card(a).suit) - R.SUITS.indexOf(R.card(b).suit) || R.strength(b) - R.strength(a));
const seatStep = (uid_) => {
  var _a;
  const h = room.hand, at = (u) => {
    var _a2;
    return (_a2 = h.seatMap.find((p) => p.uid === u)) == null ? void 0 : _a2.seat;
  };
  return ((at(uid_) || 1) - (((_a = room.members[uid()]) == null ? void 0 : _a.seat) || 1) + room.mode) % room.mode;
};
function cardSpot(uid_) {
  const k = seatStep(uid_), n = room.mode, side = k === 0 || k === n / 2 ? 0 : k < n / 2 ? -1 : 1, down = n === 4 && side ? 0 : side ? k === 1 || k === n - 1 ? 1 : -1 : k === 0 ? 1 : -1;
  return `--dx:${side};--dy:${down};--sy:${side ? 1 : 0}`;
}
const cardName = (c) => c ? esc(c.slice(0, -1)) + suit(c.slice(-1)) : "";
function table() {
  var _a, _b, _c;
  const h = room.hand, localCards = own.handId === h.id ? sortedHand(own.cards) : [], me = room.members[uid()], mySeat = (me == null ? void 0 : me.seat) || 1, turn = h.turn === uid(), canPlay = canPlayCards(), legal = canPlay ? R.legal(localCards, h.trick) : [];
  const v = playbackForRoom(), last = v ? v.last : h.tricks.at(-1), collecting = performance.now() < collectionUntil, trick = v ? v.cards : collecting ? [] : h.trick, leading = trick.length > 1 ? R.trickWinner(trick, h.trump) : null, actor = (v == null ? void 0 : v.current) ? v.actor : null, winner = v ? (_a = v.result) == null ? void 0 : _a.winner : last == null ? void 0 : last.winner, number = v ? v.number : Math.min(h.tricks.length + 1, h.mode === 4 ? 10 : 7), feedback = (v == null ? void 0 : v.stage) === "card" ? esc(name(v.cards.at(-1).uid)) + " played " + cardName(((_b = v.current) == null ? void 0 : _b.play.card) || ((_c = v.cards.at(-1)) == null ? void 0 : _c.card)) + " \xB7 " + R.points(v.cards.at(-1).card) + " points" : last ? "\u2713 " + esc(name(last.winner)) + " won trick " + last.number + " \xB7 +" + last.points + " captured points" : "";
  return `<section class="game-meta"><span>HUKUM <b>${suit(h.trump)} ${h.trump ? R.NAMES[h.trump] : "Choosing"}</b></span><span>${h.phase === "auction" ? "CURRENT BID" : "CONTRACT"} <b>${h.bid} \xB7 ${esc(name(h.bidder))}</b></span><span>CALLED <b>${h.called ? esc(h.called.slice(0, -1)) + suit(h.called.slice(-1)) : "\u2014"}</b></span></section>${partnerStatus(h)}<div class="table-wrap"><div class="felt"><div class="table-mark ${trick.length ? "covered" : ""}">3 PATTI <b>PRO</b><small>HAND ${h.number} \xB7 TRICK ${number}</small></div>${h.seatMap.map((p) => {
    const angle = (p.seat - mySeat + room.mode) % room.mode * 2 * Math.PI / room.mode, x = 50 - Math.sin(angle) * (room.mode === 4 ? 39 : 40), y = 50 + Math.cos(angle) * 39;
    return `<div data-player="${esc(p.uid)}" class="table-seat ${h.turn === p.uid && !showingPlayback() ? "current" : ""} ${p.uid === uid() ? "self" : ""} ${winner === p.uid ? "trick-winner" : ""} ${actor === p.uid ? "just-played" : ""}" style="left:${x}%;top:${y}%"><div class="avatar">${p.kind === "bot" ? "\u265F" : esc(p.name.slice(0, 1).toUpperCase())}</div><strong>${esc(p.name)}</strong><small>${v ? v.counts[p.uid] : h.counts[p.uid]} cards \xB7 ${v ? v.wins[p.uid] : h.tricks.filter((t) => t.winner === p.uid).length} won</small><span>${[room.members[p.uid].connected ? "" : "\u25CB Offline", h.bidder === p.uid ? "\u265B Bidder" : h.direct === p.uid ? "Partner" : h.revealed && h.secret === p.uid ? "\u2726 Partner" : ""].filter(Boolean).join(" \xB7 ")}</span></div>`;
  }).join("")}<div class="centre-trick" data-players="${room.mode}" data-trick="${number - 1}" data-playback="${(v == null ? void 0 : v.stage) || "live"}">${trick.map((p) => `<div data-player="${esc(p.uid)}" data-card="${esc(p.card)}" class="played-card ${actor === p.uid ? "just-played" : ""} ${p.automatic ? "automatic" : ""} ${leading === p.uid ? "leading" : ""}" style="${cardSpot(p.uid)}">${cardHTML(p.card)}<small>${esc(name(p.uid))}${p.reason === "timeout" ? " \xB7 Timeout" : ""}</small></div>`).join("")}</div></div></div>${feedback ? `<p class="last-trick" role="status">${feedback}</p>` : ""}<section class="turn-bar"><span class="turn-label">${showingPlayback() && h.phase === "playing" ? "Live \xB7 " : ""}${room.paused ? "Paused" : h.phase === "complete" ? "Hand complete" : turn ? "Your turn" : esc(name(h.turn)) + "\u2019s turn"}</span><strong>${{ auction: "BIDDING", trump: "CHOOSING HUKUM", partners: "CHOOSING PARTNER", playing: "PLAYING", complete: "FINISHED" }[h.phase] || esc(h.phase.toUpperCase())}</strong><span id="countdown" class="timer" aria-label="Turn time remaining">\u2014</span></section><p class="hand-hint" aria-live="polite">${busy ? "Sending your move\u2026" : ""}</p><section class="my-hand" aria-label="Your cards"><div class="hand-fan" style="--hand-cols:${localCards.length > 8 ? 5 : localCards.length > 4 ? 4 : Math.max(1, localCards.length)}">${localCards.map((c, i) => `<button class="hand-card ${legal.includes(c) ? "legal" : canPlay ? "dim" : "waiting"} ${selected === c ? "selected" : ""}" style="--i:${i};--count:${localCards.length}" data-action="card:${c}" ${!legal.includes(c) ? "disabled" : ""} aria-label="${esc(R.card(c).rank + " " + R.NAMES[R.card(c).suit])}">${cardHTML(c)}</button>`).join("")}</div></section><section class="phase-area">${selected && canPlay ? `<div class="play-confirm">${btn("Play " + cardName(selected), "confirm-card", false, "gold")}${btn("Cancel", "cancel-card")}</div>` : ""}${turn && seatConnected() && !room.paused && own.handId === h.id ? phaseControls(h) : `<p class="phase-caption">${room.paused ? "Cards and time preserved" : !seatConnected() ? "Reconnecting to your seat\u2026" : solo && h.phase === "auction" ? "Bidding clockwise" : h.phase === "auction" ? h.finalBid ? "Final bid choice \xB7 timeout keeps current bid" : "Bidding clockwise \xB7 30s timeout = PASS" : h.phase === "trump" ? "Bidder is choosing Hukum" : h.phase === "partners" ? "Bidder is choosing partners" : "Follow the glowing cards when it is your turn"}</p>`}</section><details class="panel auction"><summary>Bidding history \xB7 ${h.bid}</summary>${h.auction.map((a) => `<p>${esc(name(a.uid))} <b>${a.pass ? "PASS" : a.bid}</b> ${a.reason === "timeout" ? a.keep ? "\xB7 timeout KEEP" : "\xB7 timeout PASS" : a.reason === "bot" ? "\xB7 computer" : a.automatic ? "\xB7 automatic" : ""}</p>`).join("")}<p>Passed: ${h.passed.map(name).map(esc).join(", ") || "None"}</p></details>`;
}
function partnerStatus(h) {
  if (!h.called) return "";
  if (!h.revealed) return `<section class="partner-status secret" aria-live="polite"><b>\u2726 ${h.direct ? "Direct partner: " + esc(name(h.direct)) : "Secret partner"}</b><span>Called ${esc(h.called.slice(0, -1))}${suit(h.called.slice(-1))} \xB7 holder stays secret until this card is played</span></section>`;
  const partners = [...new Set(h.partners || [h.direct, h.secret].filter(Boolean))];
  return `<section class="partner-status revealed" aria-live="polite"><b>\u2726 ${h.bidder === uid() ? "Your partner" + (partners.length > 1 ? "s" : "") : "Hukum partners"}: ${partners.map(name).map(esc).join(" & ")}</b><span>${esc(name(h.secret))} played ${esc(h.called.slice(0, -1))}${suit(h.called.slice(-1))}${h.secret === h.direct ? " \xB7 Direct and called-card partner are the same player" : ""}</span></section>`;
}
function playbackForRoom() {
  var _a;
  return (tablePlayback == null ? void 0 : tablePlayback.roomId) === (room == null ? void 0 : room.id) && (tablePlayback == null ? void 0 : tablePlayback.handId) === ((_a = room == null ? void 0 : room.hand) == null ? void 0 : _a.id) ? tablePlayback : null;
}
function showingPlayback() {
  const v = playbackForRoom();
  return !!(v && (v.current || v.queue.length));
}
function liveTable() {
  var _a;
  return !!(room && (R.active(room) || ((_a = room.hand) == null ? void 0 : _a.phase) === "complete" && showingPlayback()));
}
function resetPlayback() {
  var _a;
  if (tablePlayback) {
    clearTimeout(tablePlayback.timer);
    (_a = tablePlayback.animation) == null ? void 0 : _a.cancel();
  }
  tablePlayback = null;
}
function playbackEvents(h) {
  return [...h.tricks.flatMap((t) => [...t.cards.map((play, index) => ({ type: "card", number: t.number, index, play })), { type: "result", number: t.number, trick: t }]), ...h.trick.map((play, index) => ({ type: "card", number: h.tricks.length + 1, index, play }))];
}
function playbackKey(event) {
  return event.type === "result" ? "result:" + event.number : JSON.stringify([event.number, event.index, event.play.uid, event.play.card]);
}
function seedPlayback(next) {
  const h = next.hand;
  return { roomId: next.id, handId: h.id, seen: new Set(playbackEvents(h).map(playbackKey)), queue: [], current: null, timer: null, needsFrame: false, number: h.tricks.length + 1, cards: h.trick.slice(), counts: { ...h.counts }, wins: Object.fromEntries(h.seatMap.map((p) => [p.uid, h.tricks.filter((t) => t.winner === p.uid).length])), last: h.tricks.at(-1), result: null, actor: null, stage: "idle" };
}
function updateTablePlayback(before, next) {
  var _a;
  const h = next.hand;
  if (!h || h.phase === "void" || (before == null ? void 0 : before.id) !== next.id || ((_a = before == null ? void 0 : before.hand) == null ? void 0 : _a.id) !== h.id || document.hidden) {
    clearCollection();
    if (h && h.phase !== "void") tablePlayback = seedPlayback(next);
    return;
  }
  if (!tablePlayback || tablePlayback.roomId !== next.id || tablePlayback.handId !== h.id) tablePlayback = seedPlayback(before);
  for (const event of playbackEvents(h)) {
    const key = playbackKey(event);
    if (!tablePlayback.seen.has(key)) {
      tablePlayback.seen.add(key);
      tablePlayback.queue.push(event);
    }
  }
}
function advancePlayback() {
  const v = playbackForRoom();
  if (!v || v.current || !v.queue.length || document.hidden) return;
  const event = v.queue.shift();
  v.current = event;
  v.needsFrame = true;
  if (event.type === "card") {
    if (v.number !== event.number) {
      v.number = event.number;
      v.cards = [];
    }
    v.result = null;
    v.actor = event.play.uid;
    v.stage = "card";
    v.cards.push(event.play);
    v.counts[event.play.uid]--;
  } else {
    v.result = event.trick;
    v.last = event.trick;
    v.actor = null;
    v.stage = "result";
    v.wins[event.trick.winner]++;
  }
}
function playbackDelay(v, ms, done) {
  v.timer = setTimeout(() => {
    v.timer = null;
    if (playbackForRoom() !== v) return;
    done();
    render();
  }, ms);
}
function animatePlayback() {
  const v = playbackForRoom();
  if (!(v == null ? void 0 : v.needsFrame)) return;
  v.needsFrame = false;
  if (v.stage === "card") {
    const event = v.current, card = root.querySelector('.centre-trick [data-player="' + CSS.escape(event.play.uid) + '"]'), seat = root.querySelector('.table-seat[data-player="' + CSS.escape(event.play.uid) + '"]');
    if (card && seat && !reduced) {
      const a = seat.getBoundingClientRect(), b = card.getBoundingClientRect();
      v.animation = card.animate([{ transform: "translate(" + (a.x + a.width / 2 - b.x - b.width / 2) + "px," + (a.y + a.height / 2 - b.y - b.height / 2) + "px) scale(.6)", opacity: 0.2 }, { transform: "translate(0,0) scale(1)", opacity: 1 }], { duration: 300, easing: "ease-out" });
    }
    playSound("card");
    playbackDelay(v, CARD_READ_MS, () => {
      v.current = null;
      advancePlayback();
    });
  } else if (v.stage === "result") {
    playbackDelay(v, TRICK_READ_MS, () => {
      v.stage = "collect";
      v.cards = [];
      collectTrick(v.result, () => {
        if (playbackForRoom() !== v) return;
        v.current = null;
        v.stage = "idle";
        v.number++;
        advancePlayback();
      });
    });
  }
}
function clearCollection(reset = true) {
  clearTimeout(collectionTimer);
  collectionTimer = null;
  pendingCollection = null;
  collectionUntil = 0;
  if (reset) resetPlayback();
  document.querySelectorAll(".trick-flight,.trick-announcement").forEach((el) => el.remove());
}
function collectTrick(trick, onCollected) {
  playSound("trick");
  clearCollection(false);
  if (!trick || document.hidden) {
    onCollected == null ? void 0 : onCollected();
    return;
  }
  const felt = document.querySelector(".felt"), seat = document.querySelector('.table-seat[data-player="' + CSS.escape(trick.winner) + '"]');
  if (!felt || !seat) {
    onCollected == null ? void 0 : onCollected();
    return;
  }
  const area = felt.getBoundingClientRect(), target = seat.getBoundingClientRect(), duration = reduced ? 300 : 850;
  collectionUntil = performance.now() + duration;
  const announcement = document.createElement("div");
  announcement.className = "trick-announcement";
  announcement.setAttribute("role", "status");
  announcement.textContent = name(trick.winner) + " won the trick \xB7 +" + trick.points + " captured points";
  document.body.appendChild(announcement);
  pendingCollection = { trick, area, target };
  collectionTimer = setTimeout(() => {
    clearCollection(false);
    onCollected == null ? void 0 : onCollected();
    render();
  }, duration);
}
function animateCollection() {
  var _a, _b;
  if (!pendingCollection) return;
  const { trick, area: oldArea, target: oldTarget } = pendingCollection;
  pendingCollection = null;
  const area = ((_a = document.querySelector(".felt")) == null ? void 0 : _a.getBoundingClientRect()) || oldArea, target = ((_b = document.querySelector('.table-seat[data-player="' + CSS.escape(trick.winner) + '"]')) == null ? void 0 : _b.getBoundingClientRect()) || oldTarget;
  if (!reduced) {
    const flight = document.createElement("div");
    flight.className = "trick-flight";
    flight.dataset.winner = trick.winner;
    flight.dataset.players = trick.cards.length;
    flight.style.left = area.x + area.width / 2 + "px";
    flight.style.top = area.y + area.height / 2 + "px";
    flight.innerHTML = trick.cards.map((p, i) => `<div class="flight-card" style="${cardSpot(p.uid)};--flight-index:${i}">${cardHTML(p.card)}</div>`).join("");
    document.body.appendChild(flight);
    const dx = target.x + target.width / 2 - area.x - area.width / 2, dy = target.y + target.height / 2 - area.y - area.height / 2;
    flight.animate([{ transform: "translate(-50%,-50%) scale(1)", opacity: 1 }, { transform: "translate(-50%,-50%) scale(1.05)", opacity: 1, offset: 0.22 }, { transform: "translate(calc(-50% + " + dx + "px),calc(-50% + " + dy + "px)) scale(.2)", opacity: 0 }], { duration: 800, easing: "ease-in-out", fill: "forwards" });
  }
}
function phaseControls(h) {
  if (h.phase === "auction") {
    const timeout = '<p class="bid-timeout-note">' + (solo ? h.finalBid ? "Final choice \xB7 keep or raise your bid" : "No time limit in practice" : h.finalBid ? "Final choice \xB7 30 seconds \xB7 No action = keep current bid" : "30 seconds \xB7 No bid = automatic PASS") + "</p>";
    if (h.bid >= 250) return `<section class="max-bid-state" aria-live="polite"><strong>Maximum bid reached</strong><span>250 \xB7 ${esc(name(h.bidder))}</span>${timeout}${btn("PASS", "pass")}</section>`;
    return `<form id="bid" class="bid-controls" data-hand="${esc(h.id)}" data-generation="${h.turnGeneration}" data-base-bid="${h.bid}"><div class="bid-shortcuts">${timeout}<button type="button" data-action="bid-max">Max 250</button></div><div class="action-bar"><button type="button" data-action="bid-down" aria-label="Decrease Hukum bid by five">\u2212</button><label>Hukum bid<select name="bid" aria-label="Choose Hukum bid">${Array.from({ length: (250 - h.bid) / 5 }, (_, i) => h.bid + 5 + i * 5).map((n) => `<option>${n}</option>`).join("")}</select></label><button type="button" data-action="bid-up" aria-label="Increase Hukum bid by five">+</button><button class="gold" ${mutationBlocked() ? "disabled" : ""}>Bid ${h.bid + 5}</button>${h.finalBid ? btn("Keep Bid " + h.bid, "keep-bid") : btn("PASS", "pass")}</div></form>`;
  }
  if (h.phase === "trump") return `<section class="panel"><h2>Choose Hukum</h2><div class="suit-picker">${R.SUITS.map((s) => btn(suit(s) + " " + R.NAMES[s], "trump:" + s, false, ["H", "D"].includes(s) ? "red" : "")).join("")}</div></section>`;
  if (h.phase === "partners") return `<form id="partners" class="panel"><h2>Choose your partner${room.mode === 6 ? "s" : ""}</h2>${room.mode === 6 ? `<label>Direct partner<select name="direct">${h.seatMap.filter((p) => p.uid !== uid()).map((p) => `<option value="${esc(p.uid)}">${esc(p.name)}</option>`).join("")}</select></label>` : ""}<label>${room.mode === 6 ? "Call a card" : "Call a card you don\u2019t hold"}<select name="called">${R.deck(room.mode, h.config).filter((c) => !own.cards.includes(c)).map((c) => `<option value="${c}">${c.slice(0, -1)}${suit(c.slice(-1))} \xB7 ${R.points(c)} pts</option>`).join("")}</select></label><p class="muted">Holder stays secret until this card is played. It may be your direct partner.</p><button class="gold" ${mutationBlocked() ? "disabled" : ""}>Confirm</button></form>`;
  return selected ? "" : '<p class="phase-caption">Tap a glowing card. Double tap plays it at once.</p>';
}
function scoreboard() {
  const rows = R.standings(room, room.status === "stopped");
  if (!rows.length) return "<p>No completed hands. No winner was recorded.</p>";
  return `<div class="score-list">${rows.map((p) => {
    const m = Object.values(room.members).find((m2) => m2.playerId === p.id);
    return `<div class="score-row"><span class="rank">${!room.completed ? "\u2013" : p.rank === 1 ? "\u265B" : p.rank}</span><span><b>${esc(p.name)}</b><small>${[(m == null ? void 0 : m.kind) === "bot" ? "COMPUTER \xB7 session only" : "", (m == null ? void 0 : m.uid) === uid() ? "YOU" : "", (m == null ? void 0 : m.seat) === null ? "former/waiting" : ""].filter(Boolean).join(" \xB7 ")}</small></span><strong class="${p.score < 0 ? "negative" : "positive"}">${sign(p.score)}</strong></div>`;
  }).join("")}</div>`;
}
function results() {
  const r = room.lastResult;
  return `<section class="panel result"><span class="eyebrow">HAND COMPLETE \xB7 ${suit(r.trump)} HUKUM</span><h2 class="${r.result === "win" ? "positive" : "negative"}">Contract ${r.result === "win" ? "won" : "lost"}</h2><p>${esc(name(r.bidder))} bid <b>${r.bid}</b> with ${r.partners.map(name).map(esc).join(" & ")}. The team captured <b>${r.teamPoints}</b> of 250.</p><div class="result-grid">${r.seatMap.map((p) => `<div><b>${esc(p.name)}</b><small>${r.captured[p.uid]} captured</small><strong class="${r.scoreChanges[p.playerId] < 0 ? "negative" : "positive"}">${sign(r.scoreChanges[p.playerId])}</strong></div>`).join("")}</div></section>`;
}
function history() {
  return `${room.hand ? `<details class="panel"><summary>Bidding history \xB7 ${room.hand.bid}</summary>${room.hand.auction.map((a) => `<p>${esc(name(a.uid))}: ${a.pass ? "PASS" : a.bid}${a.reason === "timeout" ? a.keep ? " \xB7 automatic timeout KEEP" : " \xB7 automatic timeout PASS" : ""}</p>`).join("")}</details>` : ""}<section class="panel"><h2>Completed & voided hands</h2>${records.map((r) => `<details id="history-hand-${esc(r.handId)}"><summary>${r.handNumber ? "Hand " + Number(r.handNumber) : esc(r.handId)} \xB7 ${r.void ? "Voided" : r.result === "win" ? "Contract won" : "Contract lost"}</summary>${r.void ? "No scores awarded" : `<p>Bid ${r.bid} \xB7 Captured ${r.teamPoints} \xB7 ${suit(r.trump)}</p>${r.seatMap.map((p) => `<p>${esc(p.name)}: ${sign(r.scoreChanges[p.playerId])}</p>`).join("")}`}</details>`).join("") || "<p>No completed hands yet.</p>"}${historyMore && records.length ? btn("Load older hands", "older-history") : ""}</section>`;
}
function management() {
  const active = R.active(room), ps = Object.values(room.members).filter((p) => p.status !== "Removed");
  return `<section class="panel management"><h2>Manage table</h2><p class="muted">${active ? "Seats stay locked until this hand completes or is voided." : "Replace with computer, or remove the outgoing player and let a waiting player take the empty seat. Seating changes reset readiness."}</p>${ps.map((p) => `<div class="manage-person"><b>${esc(p.name)}</b><span>${p.kind === "bot" ? "Computer" : status(p)} \xB7 ${p.seat ? "Seat " + p.seat : "Waiting"}</span>${!p.approved && !p.reservation && !active ? `<form class="approve" data-target="${esc(p.uid)}"><select name="playerId">${profiles.map((x) => `<option value="${esc(x.id)}" ${p.requestedPlayerId === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select><button>Approve & link profile</button></form>` : ""}${!active && (p.approved || p.reservation) ? `<form class="assign" data-target="${esc(p.uid)}"><select name="seat">${Array.from({ length: room.mode }, (_, i) => `<option value="${i + 1}">Seat ${i + 1}</option>`).join("")}</select><button>Assign / Move</button></form>${p.uid !== room.admin ? btn("Waiting", "unseat:" + p.uid) + btn("Sit out", "sitout:" + p.uid) + btn("Remove", "remove:" + p.uid) + (p.kind === "human" && p.seat !== null ? btn("Replace with computer", "replace-bot:" + p.uid) : "") : ""}` : ""}</div>`).join("")}${!active ? `<form id="swap"><h3>Swap seats</h3><select name="target">${R.ordered(room).map((p) => `<option value="${esc(p.uid)}">${esc(p.name)}</option>`).join("")}</select><select name="other">${R.ordered(room).map((p) => `<option value="${esc(p.uid)}">${esc(p.name)}</option>`).join("")}</select><button>Swap</button></form><form id="reserve"><h3>Reserve existing player</h3><select name="playerId">${profiles.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}</select><button>Reserve profile</button></form><label>Computer difficulty<select id="difficulty"><option value="normal">Normal</option><option value="easy">Easy</option></select></label>` : ""}${!active ? `<form id="deck-config"><h3>Next-hand deck settings</h3>${room.mode === 4 ? `<label>First six<select name="six1">${R.SUITS.map((s) => `<option value="${s}" ${room.config.sixSuits[0] === s ? "selected" : ""}>${suit(s)} ${R.NAMES[s]}</option>`).join("")}</select></label><label>Second six<select name="six2">${R.SUITS.map((s) => `<option value="${s}" ${room.config.sixSuits[1] === s ? "selected" : ""}>${suit(s)} ${R.NAMES[s]}</option>`).join("")}</select></label>` : ""}<label>Additional three<select name="extraThree">${["H", "C", "D"].map((s) => `<option value="${s}" ${room.config.extraThree === s ? "selected" : ""}>${suit(s)} ${R.NAMES[s]}</option>`).join("")}</select></label><button>Save deck & reset Ready</button></form>` : ""}<div class="toolbar">${active ? btn(room.paused ? "Resume" : "Pause", room.paused ? "resume" : "pause") + btn("Void interrupted hand", "void", false, "danger") : ""}</div></section>`;
}
function updateBidControls() {
  const form = root.querySelector("#bid"), select = form == null ? void 0 : form.querySelector("select");
  if (!select) return;
  const value = Number(select.value), minimum = room.hand.bid + 5;
  if (form.querySelector(".gold").textContent !== "Bid " + value) form.querySelector(".gold").textContent = "Bid " + value;
  form.querySelector(".gold").disabled = mutationBlocked() || !Number.isInteger(value) || value < minimum || value > 250 || value % 5 !== 0;
  form.querySelector("[data-action=bid-down]").disabled = mutationBlocked() || value <= minimum;
  form.querySelector("[data-action=bid-up]").disabled = mutationBlocked() || value >= 250;
  form.querySelector("[data-action=bid-max]").disabled = mutationBlocked() || value === 250;
  select.disabled = mutationBlocked();
}
const renderSlots = /* @__PURE__ */ new Set(["room-head", "lobby-seats", "lobby-ready", "game-meta", "partner-status", "table-wrap", "felt", "table-mark", "centre-trick", "last-trick", "turn-bar", "hand-hint", "my-hand", "hand-fan", "phase-area", "live-tools", "table-drawer", "drawer-top", "drawer-body", "pause-banner", "connection-recovery", "drawer-scrim"]);
function renderKey(node) {
  if (node.nodeType !== 1) return null;
  const tag = node.tagName;
  if (node.id) return tag + "#" + node.id;
  for (const field of ["data-action", "data-player", "data-seat", "data-target", "name"]) if (node.hasAttribute(field)) return tag + ":" + field + ":" + node.getAttribute(field);
  for (const cls of node.classList) if (renderSlots.has(cls)) return tag + "." + cls;
  return null;
}
function patchNode(node, next) {
  if (node.nodeType !== 1) {
    if (node.nodeValue !== next.nodeValue) node.nodeValue = next.nodeValue;
    return;
  }
  if (node.id === "countdown") return;
  for (const attr of Array.from(node.attributes)) if (!next.hasAttribute(attr.name) && !(node.tagName === "DETAILS" && attr.name === "open")) node.removeAttribute(attr.name);
  for (const attr of Array.from(next.attributes)) if (node.getAttribute(attr.name) !== attr.value) node.setAttribute(attr.name, attr.value);
  patchChildren(node, next);
}
function patchChildren(parent, next) {
  var _a;
  const old = Array.from(parent.childNodes).filter((n) => {
    var _a2;
    return !((_a2 = n.dataset) == null ? void 0 : _a2.transient);
  }), used = /* @__PURE__ */ new Set(), keys = /* @__PURE__ */ new Map();
  for (const n of old) {
    const key = renderKey(n);
    if (key) keys.set(key, n);
  }
  let cursor = parent.firstChild;
  for (const wanted of Array.from(next.childNodes)) {
    const key = renderKey(wanted);
    const node = key ? keys.get(key) : old.find((n) => !used.has(n) && !renderKey(n) && n.nodeType === wanted.nodeType && (n.nodeType !== 1 || n.tagName === wanted.tagName));
    const match = node && !used.has(node) && node.nodeType === wanted.nodeType && (node.nodeType !== 1 || node.tagName === wanted.tagName) ? node : null;
    while ((_a = cursor == null ? void 0 : cursor.dataset) == null ? void 0 : _a.transient) cursor = cursor.nextSibling;
    if (match) {
      used.add(match);
      if (match !== cursor) parent.insertBefore(match, cursor);
      patchNode(match, wanted);
      cursor = match.nextSibling;
    } else {
      const fresh = wanted.cloneNode(true);
      parent.insertBefore(fresh, cursor);
    }
  }
  for (const n of old) if (!used.has(n)) n.remove();
}
let renderedMarkup = null, renderedView = null;
function patchGame(markup) {
  if (markup === renderedMarkup) return;
  const template = document.createElement("template");
  template.innerHTML = markup;
  patchChildren(root, template.content);
  renderedMarkup = markup;
}
function render() {
  if (renderFrame === null) renderFrame = requestAnimationFrame(renderNow);
}
function renderNow() {
  var _a, _b, _c, _d;
  syncHistory();
  if (!canPlayCards()) resetCardTaps();
  if (renderFrame !== null) cancelAnimationFrame(renderFrame);
  renderFrame = null;
  root.dataset.revision = (_a = room == null ? void 0 : room.revision) != null ? _a : "";
  const view = room ? room.id + ":" + (liveTable() ? "table" : "lobby") : loadingRoom ? "loading" : "home";
  const newView = view !== renderedView;
  renderedView = view;
  const drafts = Array.from(root.querySelectorAll("form")).map((f) => ({ id: f.id, target: f.dataset.target, context: f.id === "bid" ? f.dataset.hand + ":" + f.dataset.generation : null, values: Array.from(f.querySelectorAll("input,select")).map((i) => ({ name: i.name, value: i.value })) }));
  const focus = document.activeElement, focused = (focus == null ? void 0 : focus.name) ? { name: focus.name, form: (_b = focus.form) == null ? void 0 : _b.id, start: focus.selectionStart } : null;
  document.body.classList.toggle("reduced", reduced);
  const live = liveTable();
  document.body.classList.toggle("live-game", live);
  document.body.classList.toggle("practice", !!solo);
  const dock = !!room && !live && room.status !== "stopped";
  document.body.classList.toggle("room-lobby", dock);
  document.body.classList.toggle("bidding", live && room.hand.phase === "auction");
  patchGame(header() + `<main class="${live ? "live-main" : dock ? "lobby-main" : ""}">${error && !solo ? `<p class="error">${esc(error)}</p>` : ""}${room ? (isCloudRoom(room.id) && roomPendingExports ? '<p class="muted" role="status">History sync pending \u2014 game progress saved.</p>' : "") + recoveryPanel() + lobby() : loadingRoom ? '<section class="panel"><h2>Connecting to your table\u2026</h2><p>Restoring seats and your private hand.</p></section>' : home()}</main>${dock ? lobbyReady() : ""}<footer>${solo ? "Practice \xB7 points here don\u2019t count in your scores." : "3 PATTI PRO \xB7 Same players. Same scorecard."}</footer>`);
  for (const draft of drafts) {
    const form = Array.from(root.querySelectorAll("form")).find((f) => f.id === draft.id && f.dataset.target === draft.target && (draft.context === null || draft.context === f.dataset.hand + ":" + f.dataset.generation));
    if (!form && draft.id === "bid") {
      const fresh = document.getElementById("bid");
      if (fresh) fresh.elements.bid.selectedIndex = 0;
    }
    if (form) for (const v of draft.values) {
      const input = Array.from(form.elements).find((i) => i.name === v.name);
      if (input && (!(input instanceof HTMLSelectElement) || Array.from(input.options).some((o) => o.value === v.value))) input.value = v.value;
    }
  }
  updateBidControls();
  if (focused) {
    const f = document.getElementById(focused.form), i = f && Array.from(f.elements).find((i2) => i2.name === focused.name);
    if (i && document.activeElement !== i) {
      i.focus({ preventScroll: true });
      try {
        i.setSelectionRange(focused.start, focused.start);
      } catch {
      }
    }
  }
  if (window.KALI_NATIVE_PENDING && !solo || mutationBlocked()) disableControls();
  if (newView) window.scrollTo(0, 0);
  syncWakeLock();
  observeLobbyDock();
  tick();
  animateCollection();
  animatePlayback();
  if (!reduced) for (const kind of motionQueue.splice(0)) {
    if (kind === "deal" && !document.querySelector(".hand-card") && ((_c = room == null ? void 0 : room.hand) == null ? void 0 : _c.seatMap.some((p) => p.uid === uid()))) {
      motionQueue.push("deal");
      continue;
    }
    if (kind === "deal") document.querySelectorAll(".hand-card").forEach((c, i) => c.animate([{ opacity: 0.88 }, { opacity: 1 }], { duration: 350, delay: i * 20 }));
    if (kind === "deal") {
      const felt = document.querySelector(".felt");
      if (felt) {
        const centre = felt.getBoundingClientRect();
        document.querySelectorAll(".table-seat").forEach((seat, i) => {
          const target = seat.getBoundingClientRect();
          for (let c = 0; c < (room.mode === 4 ? 10 : 7); c++) {
            const back = document.createElement("span");
            back.className = "deal-back";
            back.dataset.transient = "true";
            back.textContent = "\u2726";
            felt.appendChild(back);
            const travel = back.animate([{ transform: "translate(-50%,-50%)", opacity: 0.8 }, { transform: "translate(calc(-50% + " + (target.x + target.width / 2 - centre.x - centre.width / 2) + "px),calc(-50% + " + (target.y + target.height / 2 - centre.y - centre.height / 2) + "px)) scale(.6)", opacity: 0 }], { duration: 320, delay: (c * room.mode + i) * 20, fill: "both" });
            if (travel.finished) travel.finished.then(() => back.remove(), () => back.remove());
            else setTimeout(() => back.remove(), 350 + (c * room.mode + i) * 20);
          }
        });
      }
    }
    if (kind === "trump" || kind === "reveal") (_d = document.querySelector(kind === "trump" ? ".game-meta" : ".partner-status")) == null ? void 0 : _d.animate([{ opacity: 0.2, transform: "scale(.97)" }, { opacity: 1, transform: "scale(1)" }], { duration: 400 });
  }
  else motionQueue = [];
  speedFrame();
}
function tick() {
  var _a, _b;
  if (document.hidden) return;
  if (busy && pendingSince) {
    const hint = root.querySelector(".hand-hint"), label2 = performance.now() - pendingSince >= 3e3 ? "Waiting for server\u2026 Please do not submit again." : "Sending your move\u2026";
    if (hint && hint.textContent !== label2) hint.textContent = label2;
  }
  const el = document.getElementById("countdown");
  if (!el || !(room == null ? void 0 : room.hand)) return;
  const h = room.hand, key = h.id + ":" + h.turnGeneration;
  if (!room.paused && seatConnected() && h.turn === uid() && lastSoundTurn !== key) {
    lastSoundTurn = key;
    playSound("turn");
  }
  const seconds = h.deadline === null ? null : Math.max(0, Math.ceil((h.deadline - (clockAnchor.server + performance.now() - clockAnchor.mono)) / 1e3));
  if (!room.paused && seatConnected() && h.turn === uid() && seconds !== null && seconds <= 5 && seconds > 0 && lastWarning !== key + ":" + seconds) {
    lastWarning = key + ":" + seconds;
    playSound("warning");
  }
  const label = room.paused ? "\u2161" : ((_a = room.members[h.turn]) == null ? void 0 : _a.kind) === "bot" ? "\u2026" : seconds === null ? "\u2014" : seconds + "s", urgent = ((_b = room.members[h.turn]) == null ? void 0 : _b.kind) !== "bot" && seconds !== null && seconds <= 5, time = Math.min(100, (seconds || 0) / (["trump", "partners"].includes(h.phase) ? 60 : 30) * 100) + "%", state = label + ":" + urgent + ":" + time;
  if (el._clockState !== state) {
    el._clockState = state;
    if (el.textContent !== label) el.textContent = label;
    el.classList.toggle("urgent", urgent);
    el.style.setProperty("--time", time);
  }
}
setInterval(tick, 250);
async function attachPresence(id) {
  const owner = uid(), ctx = { active: true, transport: false, epoch: 0, pending: false, ref: null, retry: null, failures: 0, nextAttempt: 0, access: false, attempt: null };
  const valid = (epoch) => ctx.active && subscribedRoomId === id && uid() === owner && ctx.epoch === epoch;
  const connected = presence.ref(".info/connected"), ownConnections = presence.ref("onlinePresence/" + id + "/" + owner + "/connections");
  let onOwn = null;
  function watchOwn(snapshot) {
    if (ctx.active && ctx.ref && !ctx.pending && !snapshot.hasChild(ctx.ref.key)) {
      connectionReady = false;
      render();
      retry();
    }
  }
  function retry() {
    if (!ctx.active || ctx.retry || !ctx.transport && ctx.access) return;
    ctx.nextAttempt = Math.max(ctx.nextAttempt, Date.now() + Math.min(6e4, 1e3 * 2 ** Math.min(ctx.failures++, 6)));
    ctx.retry = setTimeout(() => {
      ctx.retry = null;
      repair();
    }, Math.max(0, ctx.nextAttempt - Date.now()));
  }
  async function repair(force = false) {
    var _a;
    if (force) {
      clearTimeout(ctx.retry);
      ctx.retry = null;
      ctx.nextAttempt = 0;
      ctx.failures = 0;
    }
    if (Date.now() < ctx.nextAttempt) return;
    if (!ctx.active || ctx.pending || !navigator.onLine || ctx.access && !ctx.transport) return;
    if (connectionReady && ctx.ref && ((_a = room == null ? void 0 : room.members[owner]) == null ? void 0 : _a.connected) === true) {
      recoverPending();
      return;
    }
    const epoch = ctx.epoch, ref = ctx.ref || ownConnections.push(), attempt = new AbortController();
    ctx.ref = ref;
    ctx.pending = true;
    ctx.attempt = attempt;
    const interrupted = new Promise((_, reject) => attempt.signal.addEventListener("abort", () => reject(Error("Presence attempt interrupted")), { once: true }));
    const timer = setTimeout(() => attempt.abort(), 15e3), wait = (p) => Promise.race([p, interrupted]);
    try {
      if (!ctx.access) {
        await wait(api({ operation: "presenceAccess", roomId: id }));
        if (!valid(epoch)) return;
        ctx.access = true;
      }
      if (!onOwn) onOwn = ownConnections.on("value", watchOwn, () => {
        if (ctx.active) {
          onOwn = null;
          ctx.access = false;
          connectionReady = false;
          render();
          retry();
        }
      });
      if (!ctx.transport) return;
      await wait(ref.onDisconnect().remove());
      if (!valid(epoch)) return;
      await wait(ref.set(true));
      if (!valid(epoch)) return;
      const result = await wait(api({ operation: "presenceSync", roomId: id }));
      if (!valid(epoch)) return;
      if (!result.connected) throw Error("Presence acknowledgement pending");
      connection = ref;
      connectionReady = true;
      ctx.failures = 0;
      ctx.nextAttempt = 0;
      if (ctx.retry) {
        clearTimeout(ctx.retry);
        ctx.retry = null;
      }
      recoverPending();
      render();
    } catch (e) {
      if (valid(epoch)) {
        if (attempt.signal.aborted) {
          ctx.epoch++;
          ctx.ref = null;
        }
        connectionReady = false;
        render();
        retry();
      }
    } finally {
      clearTimeout(timer);
      if (ctx.attempt === attempt) ctx.attempt = null;
      ctx.pending = false;
      if (!valid(epoch)) {
        ref.remove().catch(() => {
        });
        if (ctx.active && ctx.transport) retry();
      }
    }
  }
  const onTransport = connected.on("value", (snapshot) => {
    var _a;
    if (!ctx.active) return;
    const wasConnected = ctx.transport;
    ctx.transport = snapshot.val() === true;
    if (!ctx.transport) {
      if (wasConnected) {
        ctx.epoch++;
        ctx.ref = null;
        connection = null;
        (_a = ctx.attempt) == null ? void 0 : _a.abort();
      }
      connectionReady = false;
      render();
    } else repair(true);
  });
  const watchdog = setInterval(() => {
    if (!document.hidden) {
      repair();
      recoverPending();
    }
  }, 15e3);
  presenceRecovery = repair;
  repair();
  unsubs.push(() => {
    var _a;
    clearInterval(watchdog);
    ctx.active = false;
    ctx.epoch++;
    (_a = ctx.attempt) == null ? void 0 : _a.abort();
    clearTimeout(ctx.retry);
    connected.off("value", onTransport);
    if (onOwn) ownConnections.off("value", onOwn);
    if (ctx.ref) ctx.ref.remove().catch(() => {
    });
    if (presenceRecovery === repair) presenceRecovery = null;
  });
}
function unavailableRoom(id, message) {
  if (subscribedRoomId !== id) return;
  uncertainCommand = null;
  clearCollection();
  subscribedRoomId = null;
  unsubs.forEach((f) => f());
  unsubs = [];
  if (connection) {
    const old = connection;
    connection = null;
    old.remove().catch(() => {
    });
  }
  connectionReady = false;
  loadingRoom = false;
  room = null;
  own = { cards: [] };
  previous = null;
  screen = "home";
  if (localStorage.getItem("kaliRoom") === id) localStorage.removeItem("kaliRoom");
  error = message || "This room is no longer available. It may have been deleted or your access changed. Choose an active room or create a new table.";
  render();
}
function roomReadError(id, e) {
  if (e.code === "permission-denied" || e.code === "not-found") unavailableRoom(id);
  else {
    loadingRoom = false;
    error = "Room connection interrupted. Use Reconnect to restore your seat.";
    render();
  }
}
function receiveRoomSnapshot(next) {
  var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k;
  if ((previous == null ? void 0 : previous.id) === next.id && next.revision < previous.revision) return;
  if (((_a = previous == null ? void 0 : previous.hand) == null ? void 0 : _a.id) !== ((_b = next.hand) == null ? void 0 : _b.id)) selected = null;
  if (previous && previous.id === next.id) {
    if (((_c = previous.hand) == null ? void 0 : _c.turnGeneration) !== ((_d = next.hand) == null ? void 0 : _d.turnGeneration)) selected = null;
    if (!previous.paused && next.paused && R.active(next)) {
      screen = "room";
      scoreOpen = false;
      historyOpen = false;
    }
    if (previous.paused && !next.paused && R.active(next) && ((_e = previous.hand) == null ? void 0 : _e.id) === next.hand.id) notice("Everyone is back \xB7 Game on.");
    if (((_f = previous.hand) == null ? void 0 : _f.id) !== ((_g = next.hand) == null ? void 0 : _g.id)) {
      screen = "room";
      scoreOpen = false;
      historyOpen = false;
      clearCollection();
      motionQueue.push("deal");
      playSound("deal");
    }
    if (!((_h = previous.hand) == null ? void 0 : _h.trump) && ((_i = next.hand) == null ? void 0 : _i.trump)) {
      motionQueue.push("trump");
      playSound("trump");
    }
    if (!((_j = previous.hand) == null ? void 0 : _j.revealed) && ((_k = next.hand) == null ? void 0 : _k.revealed)) {
      motionQueue.push("reveal");
      playSound("reveal");
    }
  }
  updateTablePlayback(previous, next);
  room = next;
  previous = next;
  advancePlayback();
  error = "";
  if (!seatConnected()) presenceRecovery == null ? void 0 : presenceRecovery();
  recoverPending();
  render();
}
let historyUnsub = null, historyOwner = null, historyEpoch = 0;
function stopHistory() {
  historyEpoch++;
  historyUnsub == null ? void 0 : historyUnsub();
  historyUnsub = null;
  historyOwner = null;
}
function syncHistory() {
  if (solo) return;
  if (isCloudRoom(room == null ? void 0 : room.id)) {
    const key2 = historyOpen ? uid() + ":" + room.id : null;
    if (key2 === historyOwner) return;
    stopHistory();
    if (!key2) return;
    historyOwner = key2;
    const epoch2 = historyEpoch, id2 = room.id;
    api({ operation: "liveHistory", roomId: id2 }).then((v) => {
      if (epoch2 !== historyEpoch || (room == null ? void 0 : room.id) !== id2) return;
      records = v.records;
      historyMore = records.length === 25;
      render();
    }).catch((e) => notice(e.message));
    return;
  }
  const key = historyOpen && room ? uid() + ":" + room.id : null;
  if (key === historyOwner) return;
  stopHistory();
  if (!key) return;
  const id = room.id, epoch = historyEpoch;
  historyOwner = key;
  historyUnsub = db.collection("onlineRooms/" + id + "/hands").orderBy("handNumber", "desc").limit(25).onSnapshot((s) => {
    if (epoch !== historyEpoch || (room == null ? void 0 : room.id) !== id) return;
    const combined = new Map(records.map((r) => [r.handId, r]));
    for (const d of s.docs) combined.set(d.id, d.data());
    records = [...combined.values()].sort((a, b) => b.handNumber - a.handNumber);
    historyMore = s.size === 25;
    render();
  }, (e) => {
    if (epoch === historyEpoch) notice("Hand history unavailable. " + e.message);
  });
}
async function attachCloudRoom(id) {
  const owner = uid();
  let active = true, socket = null, opening = null, openingTimer = null, retry = null, heartbeat = null, renewal = null, pending = false, failures = 0, renewNeeded = false;
  const valid = () => active && subscribedRoomId === id && uid() === owner;
  const cleanup = () => {
    clearTimeout(retry);
    retry = null;
    clearInterval(heartbeat);
    heartbeat = null;
    clearTimeout(renewal);
    renewal = null;
  };
  const schedule = () => {
    if (!valid() || retry) return;
    retry = setTimeout(() => {
      retry = null;
      connect(renewNeeded);
    }, Math.min(3e4, 1e3 * 2 ** Math.min(failures++, 5)));
  };
  const lost = (ws) => {
    if (!valid()) return;
    if (opening === ws) {
      clearTimeout(openingTimer);
      openingTimer = null;
      opening = null;
      try {
        ws.close();
      } catch {
      }
      if (!socket || socket.readyState !== 1) {
        connectionReady = false;
        render();
      }
      schedule();
      return;
    }
    if (socket !== ws) return;
    socket = null;
    connectionReady = false;
    cleanup();
    clearCollection();
    render();
    try {
      ws.close();
    } catch {
    }
    if (!opening) schedule();
  };
  async function connect(force = false) {
    if (!valid() || pending || (opening == null ? void 0 : opening.readyState) === 0 || !navigator.onLine || document.hidden) return;
    if ((socket == null ? void 0 : socket.readyState) === 1 && !force) {
      recoverPending();
      return;
    }
    clearTimeout(retry);
    retry = null;
    pending = true;
    renewNeeded = force;
    const old = socket;
    try {
      const ticket = await api({ operation: "socketTicket", roomId: id });
      if (!valid() || document.hidden) return;
      const url = new URL("kaliSocket", host);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("roomId", id);
      const resumeSnapshot = !old || old.readyState !== 1;
      let firstState = true, lastReply = performance.now();
      const ws = new WebSocket(url, ["kali.v2", "ticket." + ticket.ticket]);
      opening = ws;
      openingTimer = setTimeout(() => lost(ws), 15e3);
      ws.onopen = () => {
        if (!valid() || opening !== ws) {
          ws.close();
          return;
        }
        clearTimeout(openingTimer);
        openingTimer = null;
        cleanup();
        socket = ws;
        opening = null;
        lastReply = performance.now();
        failures = 0;
        renewNeeded = false;
        try {
          old == null ? void 0 : old.close();
        } catch {
        }
        heartbeat = setInterval(() => {
          if (!valid() || document.hidden || socket !== ws) return;
          if (ws.readyState !== 1 || performance.now() - lastReply >= 25e3) {
            lost(ws);
            return;
          }
          try {
            ws.send("ping");
          } catch {
            lost(ws);
          }
        }, 1e4);
        renewal = setTimeout(() => connect(true), 24e4);
      };
      ws.onmessage = (e) => {
        var _a, _b, _c;
        if (!valid() || socket !== ws) return;
        if (e.data === "pong") {
          lastReply = performance.now();
          return;
        }
        try {
          const v = JSON.parse(e.data);
          if (v.type !== "state" || v.room.id !== id || room && v.room.revision < room.revision) return;
          lastReply = performance.now();
          if (firstState) {
            firstState = false;
            if (resumeSnapshot) {
              clearCollection();
              previous = null;
            }
          }
          const completed = room == null ? void 0 : room.completed, oldPhase = (_a = room == null ? void 0 : room.hand) == null ? void 0 : _a.phase;
          cloudRooms = [...cloudRooms.filter((r) => r.roomId !== id), { roomId: id, code: v.room.code, sessionName: v.room.sessionName, status: v.room.status, transport: "cloudflare-v2", revision: v.room.revision }];
          if (v.room.status === "stopped" && localStorage.getItem("kaliRoom") === id) localStorage.removeItem("kaliRoom");
          own = v.own;
          roomPendingExports = v.pendingExports || 0;
          connectionReady = true;
          loadingRoom = false;
          clockAnchor = { server: v.serverNow, mono: performance.now() };
          receiveRoomSnapshot(v.room);
          if (historyOpen && (completed !== v.room.completed || oldPhase !== ((_b = v.room.hand) == null ? void 0 : _b.phase) && ((_c = v.room.hand) == null ? void 0 : _c.phase) === "void")) {
            stopHistory();
            render();
          }
        } catch {
          notice("Table update unavailable. Reconnecting\u2026");
          lost(ws);
        }
      };
      ws.onclose = () => lost(ws);
      ws.onerror = () => lost(ws);
    } catch (e) {
      if (valid()) {
        connectionReady = (socket == null ? void 0 : socket.readyState) === 1;
        if (/Session was deleted|Not a room participant/.test(e.message)) {
          active = false;
          cleanup();
          unavailableRoom(id);
          return;
        }
        error = e.message;
        render();
        schedule();
      }
    } finally {
      pending = false;
    }
  }
  const recover = (force) => {
    if (force) {
      failures = 0;
      clearTimeout(retry);
      retry = null;
    }
    connect(!!force);
  };
  presenceRecovery = recover;
  const visibility = () => {
    if (document.hidden) {
      cleanup();
      clearTimeout(openingTimer);
      openingTimer = null;
      const old = socket, pendingSocket = opening;
      socket = null;
      opening = null;
      connectionReady = false;
      try {
        old == null ? void 0 : old.close();
        pendingSocket == null ? void 0 : pendingSocket.close();
      } catch {
      }
    } else recover(true);
  };
  document.addEventListener("visibilitychange", visibility);
  unsubs.push(() => {
    active = false;
    cleanup();
    clearTimeout(openingTimer);
    openingTimer = null;
    document.removeEventListener("visibilitychange", visibility);
    try {
      socket == null ? void 0 : socket.close();
      opening == null ? void 0 : opening.close();
    } catch {
    }
    if (presenceRecovery === recover) presenceRecovery = null;
    stopHistory();
  });
  await connect();
  localStorage.setItem("kaliRoom", id);
}
async function enter(id) {
  endSolo();
  clearCollection();
  connectionReady = false;
  loadingRoom = true;
  room = null;
  own = { cards: [] };
  subscribedRoomId = id;
  render();
  unsubs.forEach((f) => f());
  unsubs = [];
  if (connection) {
    const old = connection;
    connection = null;
    old.remove().catch(() => {
    });
  }
  screen = "room";
  records = [];
  historyMore = true;
  previous = null;
  selected = null;
  scoreOpen = false;
  roomPendingExports = 0;
  uncertainCommand = restorePending(id);
  recoveryAttempts = 0;
  if (isCloudRoom(id)) {
    membershipUnsub == null ? void 0 : membershipUnsub();
    membershipUnsub = null;
    await attachCloudRoom(id);
    return;
  }
  syncLegacyMemberships();
  unsubs.push(db.doc("onlineRooms/" + id).onSnapshot((s) => {
    if (subscribedRoomId !== id) return;
    if (!s.metadata.hasPendingWrites && !s.metadata.fromCache && s.exists) speedSnapshot(id, s.data().revision);
    if (!s.exists) {
      if (s.metadata.fromCache || s.metadata.hasPendingWrites) return;
      unavailableRoom(id);
      return;
    }
    loadingRoom = false;
    receiveRoomSnapshot(s.data());
  }, (e) => roomReadError(id, e)));
  unsubs.push(db.doc("onlineRooms/" + id + "/private/" + uid()).onSnapshot((s) => {
    if (subscribedRoomId !== id) return;
    own = s.exists ? s.data() : { cards: [] };
    render();
  }, (e) => roomReadError(id, e)));
  unsubs.push(stopHistory);
  await attachPresence(id);
  localStorage.setItem("kaliRoom", id);
}
function bidIntent(form) {
  return form.dataset.hand + ":" + form.dataset.generation + ":" + form.dataset.baseBid + ":" + form.elements.bid.value;
}
root.addEventListener("pointerdown", (e) => {
  const button = e.target.closest("#bid button.gold");
  if (button && !button.disabled) button.form._bidIntent = bidIntent(button.form);
}, { passive: true });
root.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.closest("#bid")) {
    const form = e.target.closest("#bid");
    form._bidIntent = bidIntent(form);
  }
});
root.addEventListener("pointercancel", () => {
  const form = document.getElementById("bid");
  if (form) delete form._bidIntent;
}, { passive: true });
root.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (mutationBlocked()) return;
  const f = e.target, v = Object.fromEntries(new FormData(f));
  try {
    if (f.id === "join") {
      busy = true;
      disableControls();
      render();
      if (!user) await auth.signInAnonymously();
      localStorage.setItem("kaliPlayerId", v.playerId);
      busy = true;
      render();
      const r = await api({ code: v.code, commandId: crypto.randomUUID(), action: { type: "join", playerId: v.playerId } });
      await enter(r.roomId);
    } else if (f.id === "login") await auth.signInWithEmailAndPassword(v.email, v.password);
    else if (f.id === "create") {
      busy = true;
      localStorage.setItem("kaliPlayerId", v.playerId);
      render();
      const draft = { operation: "create", sessionName: v.sessionName, playerId: v.playerId, mode: Number(v.mode), config: { sixSuits: [v.six1, v.six2], extraThree: v.extraThree } }, key = "kaliCreate:" + uid();
      let prior;
      try {
        prior = JSON.parse(sessionStorage.getItem(key) || "null");
      } catch {
      }
      const request = prior && JSON.stringify(prior.draft) === JSON.stringify(draft) ? prior.request : { ...draft, commandId: crypto.randomUUID() };
      sessionStorage.setItem(key, JSON.stringify({ draft, request }));
      const r = await api(request);
      sessionStorage.removeItem(key);
      await enter(r.roomId);
    } else if (f.id === "register") {
      const r = await api({ operation: "register", name: v.name });
      notice("Player registered: " + v.name);
      await loadProfiles();
    } else if (f.id === "bid") {
      const h = room == null ? void 0 : room.hand, value = Number(v.bid);
      const intent = f._bidIntent;
      delete f._bidIntent;
      if (intent && intent !== bidIntent(f)) {
        notice("Bidding changed. Review the current bid before submitting.");
        render();
        return;
      }
      if (!h || h.phase !== "auction" || h.turn !== uid() || f.dataset.hand !== h.id || Number(f.dataset.generation) !== h.turnGeneration || Number(f.dataset.baseBid) !== h.bid) {
        notice("Bidding changed. Review the current bid before submitting.");
        render();
        return;
      }
      if (!Number.isInteger(value) || value <= h.bid || value > 250 || value % 5 !== 0) {
        notice("Choose a bid from " + (h.bid + 5) + " to 250 in steps of 5.");
        render();
        return;
      }
      await command({ type: "bid", bid: value });
    } else if (f.id === "partners") await command({ type: "partners", ...v });
    else if (f.id === "swap") await command({ type: "swap", ...v });
    else if (f.id === "deck-config") await command({ type: "config", config: { sixSuits: room.mode === 4 ? [v.six1, v.six2] : ["C", "D"], extraThree: v.extraThree } });
    else if (f.id === "reserve") await command({ type: "reserve", playerId: v.playerId });
    else if (f.classList.contains("approve")) await command({ type: "approve", target: f.dataset.target, playerId: v.playerId });
    else if (f.classList.contains("assign")) await command({ type: "seat", target: f.dataset.target, seat: Number(v.seat) });
  } catch (err) {
    notice(err.message);
  } finally {
    busy = false;
    render();
  }
});
root.addEventListener("change", async (e) => {
  if (e.target.matches("#join input[name=code]") && e.target.value.trim().length === 8) {
    try {
      if (!user) await auth.signInAnonymously();
      const v = await api({ operation: "liveProfiles", code: e.target.value.trim().toUpperCase() });
      profiles = v.profiles;
      localStorage.setItem("kaliProfiles", JSON.stringify(profiles));
      render();
    } catch {
    }
  }
  if (e.target.matches("#bid select")) updateBidControls();
});
root.addEventListener("click", (e) => {
  const link = e.target.closest("a.brand");
  if (!link || !inLiveHand()) return;
  e.preventDefault();
  mayLeave().then((leave) => {
    if (leave) location.href = link.href;
  });
});
root.addEventListener("click", async (e) => {
  var _a, _b, _c, _d, _e;
  const target = e.target.closest("[data-action]");
  if (!target || target.disabled) return;
  const [action, ...tail] = target.dataset.action.split(":"), arg = tail.join(":");
  try {
    if (action === "diagnostics") {
      await showSpeed();
    } else if (action === "retry-move") {
      if (uncertainCommand && !busy && (room == null ? void 0 : room.id) === uncertainCommand.roomId) await submitMove(uncertainCommand);
    } else if (action === "reconnect") {
      await reconnectSeat();
    } else if (action === "resume") {
      if (!seatConnected()) await reconnectSeat();
      if (seatConnected()) await command({ type: "resume" });
    } else if (action === "bid-max") {
      const select = root.querySelector("#bid select");
      if (select) {
        select.value = "250";
        updateBidControls();
      }
    } else if (action === "bid-up" || action === "bid-down") {
      const select = root.querySelector("#bid select");
      if (select) {
        select.selectedIndex = Math.max(0, Math.min(select.options.length - 1, select.selectedIndex + (action === "bid-up" ? 1 : -1)));
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    } else if (action === "sound") {
      soundEnabled = !soundEnabled;
      localStorage.setItem("kaliSound", soundEnabled);
      if (soundEnabled) {
        unlockAudio();
        playSound("turn");
      }
      render();
    } else if (action === "motion") {
      reduced = !reduced;
      if (reduced) clearCollection();
      localStorage.setItem("kaliReducedMotion", reduced);
      render();
    } else if (action === "practice-4" || action === "practice-6") {
      if (soloSaved && !await askConfirm("Start a new practice game?", "Your saved practice game is replaced. Your real scores are not touched.", "New game")) return;
      newSolo(Number(action.slice(-1)));
    } else if (action === "practice-resume") {
      const saved = loadSolo();
      if (saved) openSolo(saved);
      else {
        rememberSolo(null);
        notice("The saved practice game is not available. Start a new one.");
        render();
      }
    } else if (action === "practice-end") {
      if (await askConfirm("End this practice game?", "The game and its practice points are deleted. Your real scores are not touched.", "End game")) {
        leaveRoomView();
        rememberSolo(null);
        render();
      }
    } else if (action === "room") await enter(arg);
    else if (action === "new-table") {
      const form = document.getElementById("create");
      form == null ? void 0 : form.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
      form == null ? void 0 : form.elements.sessionName.focus({ preventScroll: true });
    } else if (action === "home") {
      if (await mayLeave()) leaveRoomView();
    } else if (action === "leave") {
      if (await mayLeave() && await command({ type: "leave" })) leaveRoomView();
    } else if (action === "share") {
      if (location.hostname === "appassets.androidplatform.net") {
        location.href = "https://appassets.androidplatform.net/assets/kali/share?code=" + encodeURIComponent(room.code);
        return;
      }
      const url = new URL(location.hostname === "appassets.androidplatform.net" ? KALI_PUBLIC_URL : "index.html", location.href);
      url.hash = "join=" + room.code;
      if (navigator.share) await navigator.share({ title: "3 Patti PRO \xB7 Join my table", text: "Room " + room.code, url: url.href });
      else if ((_a = navigator.clipboard) == null ? void 0 : _a.writeText) {
        await navigator.clipboard.writeText(url.href);
        notice("Invite copied");
      } else await gameDialog({ title: "Room invitation", message: "Copy this link to invite a player.", input: { label: "Invite link", value: url.href, readOnly: true, maxLength: 500 }, choices: [{ value: "cancel", label: "Close" }] });
    } else if (action === "card") {
      const tap = completedCardTap;
      completedCardTap = null;
      if (!playableCard(arg)) {
        resetCardTaps();
        return;
      }
      const now = performance.now(), key = cardTurnKey(), qualified = tap && tap.card === target.dataset.action && tap.key === key && now - tap.at < 100;
      const double = qualified && selected === arg && (lastCardTap == null ? void 0 : lastCardTap.card) === arg && lastCardTap.key === key && now - lastCardTap.at <= 320;
      selected = arg;
      lastCardTap = qualified ? { card: arg, key, at: now } : null;
      if (double) await playSelectedCard();
      else render();
    } else if (action === "cancel-card") {
      resetCardTaps();
      selected = null;
      render();
    } else if (action === "confirm-card") await playSelectedCard();
    else if (action === "keep-bid") await command({ type: "bid", keep: true });
    else if (action === "pass") await command({ type: "bid", pass: true });
    else if (action === "trump") await command({ type: "trump", suit: arg });
    else if (action === "confirm-profile") await command({ type: "join", playerId: room.members[uid()].requestedPlayerId });
    else if (action === "claim-seat") await command({ type: "claimSeat", seat: Number(arg) });
    else if (action === "bot") await command({ type: "bot", seat: Number(arg), difficulty: ((_b = document.getElementById("difficulty")) == null ? void 0 : _b.value) || "normal" });
    else if (["unseat", "sitout", "remove"].includes(action)) await command({ type: action, target: arg });
    else if (action === "close-panel") {
      scoreOpen = false;
      historyOpen = false;
      screen = "room";
      render();
    } else if (action === "scores") {
      scoreOpen = !scoreOpen;
      historyOpen = false;
      screen = "room";
      render();
    } else if (action === "older-history") {
      if (isCloudRoom(room.id)) {
        const v = await api({ operation: "liveHistory", roomId: room.id, before: records.at(-1).handNumber - 1 });
        records.push(...v.records);
        historyMore = v.records.length === 25;
        render();
        return;
      }
      const page = await db.collection("onlineRooms/" + room.id + "/hands").orderBy("handNumber", "desc").startAfter(records.at(-1).handNumber).limit(25).get();
      records.push(...page.docs.map((d) => d.data()));
      historyMore = page.size === 25;
      render();
    } else if (action === "history") {
      historyOpen = !historyOpen;
      scoreOpen = false;
      screen = "room";
      render();
    } else if (action === "manage") {
      screen = screen === "manage" ? "room" : "manage";
      scoreOpen = false;
      historyOpen = false;
      render();
    } else if (action === "void-replace") {
      if (await askConfirm("Void hand & replace player?", "No points will be awarded for this unfinished hand. Completed hands and scores stay saved.", "Void hand & choose replacement")) {
        if (await command({ type: "void" })) {
          screen = "manage";
          scoreOpen = false;
          historyOpen = false;
          render();
        }
      }
    } else if (action === "replace-bot") {
      if (await askConfirm("Replace with computer?", "Replace " + name(arg) + " for the next hand. Their previous scores stay saved. The computer starts with its own score.", "Replace with computer")) await command({ type: "replaceBot", target: arg, difficulty: ((_c = document.getElementById("difficulty")) == null ? void 0 : _c.value) || "normal" });
    } else if (action === "void") {
      if (await askConfirm("Void unfinished hand?", "No points from this unfinished hand will be awarded. Completed hands stay saved.", "Void hand")) await command({ type: "void" });
    } else if (action === "rename-session") {
      const value = await gameDialog({ title: "Rename session", message: "Choose the name shown in your session history.", input: { label: "Session name", value: room.sessionName || "Online \xB7 " + room.code }, choices: [{ value: "confirm", label: "Save name", style: "gold" }, { value: "cancel", label: "Cancel" }] });
      if (value !== null) {
        await api({ operation: "sessionHistory", sessionId: room.id, action: "rename", name: value, expectedName: room.sessionName || "Online \xB7 " + room.code, commandId: crypto.randomUUID() });
        notice("Session name updated");
      }
    } else if (action === "stop") {
      const roomId = room.id, handId = (_d = room.hand) == null ? void 0 : _d.id;
      const answer = await gameDialog({ title: "Stop session?", message: R.active(room) ? "Choose what happens to the unfinished hand. All completed hands and scores stay saved." : "Save final standings and close this session.", choices: R.active(room) ? [{ value: "finish", label: "Finish hand & stop", description: "Keep playing this hand, save its points, then end the session.", style: "gold" }, { value: "void", label: "Void hand & stop", description: "Discard only this unfinished hand. No points for this hand.", style: "danger" }, { value: "cancel", label: "Keep playing" }] : [{ value: "stop", label: "Stop session", style: "danger" }, { value: "cancel", label: "Keep playing" }] });
      if (answer) {
        if (!room || room.id !== roomId || ((_e = room.hand) == null ? void 0 : _e.id) !== handId) {
          notice("The table changed. Review the current session before stopping.");
          return;
        }
        if (room.status === "stopped") {
          notice("Session already stopped.");
          return;
        }
        await command({ type: "stop", ...answer === "finish" ? { finish: true } : answer === "void" ? { void: true } : {} });
      }
    } else if (["ready", "pause", "resume"].includes(action)) await command({ type: action });
  } catch (err) {
    if (err.name !== "AbortError") notice(err.message);
  }
});
async function loadProfiles() {
  try {
    const cached = JSON.parse(localStorage.getItem("kaliProfiles") || "[]");
    if (!profiles.length && Array.isArray(cached)) {
      profiles = cached;
      render();
    }
  } catch {
  }
  profiles = (await db.collection("players").get()).docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  localStorage.setItem("kaliProfiles", JSON.stringify(profiles));
  render();
}
function activeMembershipQuery(owner) {
  return db.collection("onlineMemberships/" + owner + "/rooms").where("status", "in", ["lobby", "playing", "between"]);
}
let membershipUnsub = null;
function syncLegacyMemberships() {
  if (membershipUnsub || !user || isCloudRoom(subscribedRoomId)) return;
  const owner = user.uid;
  membershipUnsub = activeMembershipQuery(owner).onSnapshot((s) => {
    if ((user == null ? void 0 : user.uid) !== owner) return;
    memberships = s.docs.map((d) => d.data());
    if (!room) render();
  }, () => {
  });
}
auth.onAuthStateChanged(async (current) => {
  if (user && user.uid !== (current == null ? void 0 : current.uid)) {
    uncertainCommand = null;
    speedRows.length = 0;
    speedSnapshots.clear();
    speedPending.clear();
    if (!solo) {
      clearCollection();
      room = null;
      own = { cards: [] };
    }
    unsubs.forEach((f) => f());
    unsubs = [];
    memberships = [];
    subscribedRoomId = null;
    loadingRoom = false;
    if (connection) {
      connection.remove().catch(() => {
      });
      connection = null;
    }
    presence.goOffline();
    presence.goOnline();
  }
  user = current;
  admin = false;
  cloudRooms = [];
  loadTables();
  if (user && !solo && isCloudRoom(localStorage.getItem("kaliRoom")) && !subscribedRoomId) enter(localStorage.getItem("kaliRoom")).catch((e) => {
    error = e.message;
    render();
  });
  if (membershipUnsub) membershipUnsub();
  membershipUnsub = null;
  try {
    if (user) {
      const token = await user.getIdTokenResult();
      const role = await db.doc("admins/" + user.uid).get();
      admin = token.claims.admin === true || role.exists;
      syncLegacyMemberships();
    }
    await loadProfiles();
    if (user) await api({ operation: "clock" });
  } catch (e) {
    if (!isCloudRoom(subscribedRoomId)) error = e.message;
  }
  render();
});
window.kaliReconnect = () => {
  recoveryAttempts = 0;
  presenceRecovery == null ? void 0 : presenceRecovery(true);
  recoverPending();
  render();
};
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearCollection();
    speedFrame();
  } else window.kaliReconnect();
  scheduleSolo();
});
window.addEventListener("online", window.kaliReconnect);
window.addEventListener("offline", () => {
  connectionReady = false;
  render();
});
window.kaliAcceptExchange = async (exchange) => {
  try {
    const result = await api({ exchange }, "kaliConsumeExchange");
    await auth.signInWithCustomToken(result.token);
    window.KALI_NATIVE_PENDING = false;
    render();
    return auth.currentUser.uid;
  } catch (e) {
    notice(e.message);
    throw e;
  }
};
{
  const saved = loadSolo();
  if (saved) soloSaved = { mode: saved.mode, hand: saved.handNumber };
}
render();
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.querySelector(".table-drawer")) {
    scoreOpen = false;
    historyOpen = false;
    screen = "room";
    render();
  }
});
