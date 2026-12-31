// storage.js — Firestore-backed store with in-memory cache.
// Multi-user org structure: all data lives under orgs/{orgId}/
import { db } from "./firebase-init.js";
import {
  collection, doc, onSnapshot, setDoc, deleteDoc, getDocs,
  writeBatch, getDoc, query, where, disableNetwork, enableNetwork, deleteField, updateDoc,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const DEFAULT_SETTINGS = {
  recentCount: 4,
  aggregatorCount: 4,
  pinnedOrder: ["aggregator", "recent", "notes"],
  keywords: [],
  customerSort: "alpha",
};

const _cache = {
  notes: [], customers: [], settings: { ...DEFAULT_SETTINGS }, noteSeen: {},
  members: [], invites: [], custAccess: {},
  // Price table: one small config doc (vendor columns + share list) and one
  // doc per ITEM (row). Split by row so a price edit rewrites only that row,
  // two people on different rows can't clobber each other, and the 1 MiB
  // per-document limit is unreachable.
  priceConfig: { vendors: [], sharedWith: [] },
  priceItems: [],
  jobs: [],
  custInvoices: [],   // a customer's own invoice copies (stage 3)
  invoices: [],   // v2026.12.07-0415
  // Hours actually worked, one doc per person per line. Fetched on demand for
  // the range the Hours screen is showing rather than kept on a live listener:
  // it serves exactly one screen, which you open deliberately.
  timelogs: [],
};
const _listeners = new Set();
let _lastReconnect = 0;      // throttles Storage.reconnect()
let _onRoleChange = null;
// VIEW AS (v2026.11.27-0333): an admin previewing the app as one person ({ uid, role, name })
// or as a role with nobody in particular ({ uid: null, role, name }). Only the
// READ side changes — getRole/getUid and the list functions answer as that
// person would see it. Listeners, maintenance and the server are untouched
// (they read _role / _uid directly), and every user-facing write is refused
// while it is on (see PREVIEW_BLOCKED at the end of this file). Admins only,
// never saved: a reload or sign-out ends it.
let _viewAs = null;
let _onPreviewBlocked = null;
function pv() { return _role === 'admin' ? _viewAs : null; }
function pvRole() { const v = pv(); return v ? v.role : _role; }
function pvPerson() { const v = pv(); return v && v.uid ? v.uid : null; }   // a specific person
let _uid = null;
let _orgId = null;
let _role = null; // 'admin' | 'employee' | 'customer'
let _unsubs = [];
let _jobsUnsub = null;              // tracked apart so it can be replaced alone
let _hotFrom = '', _hotTo = '';     // the live window, YYYY-MM-DD
const _fetchedMonths = new Set();   // 'YYYY-MM' already pulled by getDocs
// Set by the members listener's first snapshot. The sign-in sweeps that read
// the member list wait for it — run against the empty list they would treat
// every member as gone (v2026.10.12).
let _membersLoaded = false;
const _membersWaiters = [];
let _ready = false;
let _customersReady = false;
let _notesError = null;

// emit(): something changed here, tell the screens now. emitSoon(): news from the server (v2026.12.31-0756). It often
// comes in bursts, and each one used to redraw the whole screen. The first goes straight through; more
// that arrive while the screen is still catching up share one redraw, three times as far apart as
// a redraw takes (0.6 s at most), so a slow phone always has time left for taps.
let _emitTimer = null, _emitEnd = -1e9, _emitCost = 0;
function emit() {
  clearTimeout(_emitTimer);
  _emitTimer = null;
  const t0 = performance.now();
  try { for (const cb of _listeners) cb(); } finally { _emitEnd = performance.now(); _emitCost = _emitEnd - t0; }
}
function emitSoon() {
  if (_emitTimer) return;
  const wait = _emitEnd + Math.min(600, Math.max(30, _emitCost * 3)) - performance.now();
  if (wait <= 0) emit(); else _emitTimer = setTimeout(emit, wait);
}
// Newest first, reading each date once.
function newestFirst(list) {
  return list.map(x => [new Date(x.updated).getTime(), x]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
}

// ---------- write tracking (for the sync indicator) ----------
// The app is offline-first and silent about it: a note saved in a basement
// looks identical to one that reached the server. Count our own in-flight
// writes so the UI can say "Saving…" and, when offline, reassure the user the
// change is safe on the device.
let _pendingWrites = 0;
const _syncListeners = new Set();
function emitSync() { for (const cb of _syncListeners) cb(); }
function tracked(promise) {
  _pendingWrites++;
  emitSync();
  return promise.finally(() => { _pendingWrites = Math.max(0, _pendingWrites - 1); emitSync(); });
}
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}
function nowIso() { return new Date().toISOString(); }
// Key-order-independent JSON, for "would this write change anything?" checks.
function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}

// ---------- Firestore path helpers ----------
function notesCol()     { return collection(db, `orgs/${_orgId}/notes`); }
function customersCol() { return collection(db, `orgs/${_orgId}/customers`); }
function settingsDoc()  { return doc(db, `orgs/${_orgId}/settings/preferences`); }
function membersCol()   { return collection(db, `orgs/${_orgId}/members`); }
function invitesCol()   { return collection(db, `orgs/${_orgId}/invites`); }
function orgDoc()       { return doc(db, `orgs/${_orgId}`); }
function priceConfigDoc(){ return doc(db, `orgs/${_orgId}/priceMeta/config`); }
function priceItemsCol() { return collection(db, `orgs/${_orgId}/priceItems`); }
function jobsCol()       { return collection(db, `orgs/${_orgId}/jobs`); }
function timelogsCol()   { return collection(db, `orgs/${_orgId}/timelogs`); }
function invoicesCol()   { return collection(db, `orgs/${_orgId}/invoices`); }
function noteSeenCol()   { return collection(db, `orgs/${_orgId}/noteSeen`); }   // v2026.12.12-0659
function custInvoicesCol() { return collection(db, `orgs/${_orgId}/custInvoices`); }   // v2026.12.07-0450
function invoiceLookDoc() { return doc(db, `orgs/${_orgId}/settings/invoice`); }      // v2026.12.07-0450
let _invLook = null;   // settings/invoice, loaded on first use   // v2026.12.07-0415
// ---- Privacy pass (v2026.10.03-2042) ----
// settings/private: admin + bookkeeper only. settings/preferences stays
// readable by every member, so nothing a customer or employee shouldn't see
// may live there. custJobs/{jobId}: the customer-safe copy of a job — dates,
// address, who's coming, and billable hours only when that customer may see
// hours. custAccess/{uid}: one customer's own flags (can see hours, job started).
function privateSettingsDoc() { return doc(db, `orgs/${_orgId}/settings/private`); }
function custJobsCol()   { return collection(db, `orgs/${_orgId}/custJobs`); }
function billsCol()      { return collection(db, `orgs/${_orgId}/bills`); }   // v2026.12.17-2120
function busySlotsCol()  { return collection(db, `orgs/${_orgId}/busySlots`); }   // v2026.12.13-2304
function custAccessDoc(u){ return doc(db, `orgs/${_orgId}/custAccess/${u}`); }
const PRIVATE_SETTING_KEYS = ['customerLinks', 'employeeLinks', 'iifItemApprentice', 'iifItemJourneyman', 'customerHours', 'custJobsBuilt', 'custJobsBuiltV2', 'invRates', 'invStartNumber', 'positions', 'otherLabour', 'iifItems', 'busyBuilt', 'macFiles', 'mergeSkip'];
let _custBackfill = false;
let _jobPhonesFor = null;   // customerId -> phones, set by app.js
let _privLoaded = false;
const _privWaiters = [];
// First run on this company: build the customer-safe copies and access docs
// once, after the private doc has loaded and any migration has finished.
function maybeBackfillCustJobs() {
  // V2 (v2026.10.04-1847): copies now carry no-charge hours, so every company rebuilds once more.
  if (_role !== 'admin' || !_privLoaded || _privSettings.custJobsBuiltV2 || _custBackfill || _settingsMigrating) return;
  if (PRIVATE_SETTING_KEYS.some(k => !k.startsWith('custJobsBuilt') && k in _pubSettings)) return;
  _custBackfill = true;
  Storage.resyncCustJobs()
    .then(async (r) => {
      if (r.failed) return;                       // try again next sign-in
      await Storage.syncCustAccess();
      await setDoc(privateSettingsDoc(), { custJobsBuilt: nowIso(), custJobsBuiltV2: nowIso() }, { merge: true });
    })
    .catch(err => console.warn('custJobs backfill', err))
    .finally(() => { _custBackfill = false; });
}
function isStaffRole() { return _role === 'admin' || _role === 'bookkeeper'; }
let _pubSettings = {};
let _privSettings = {};
function recomputeSettings() {
  _cache.settings = { ...DEFAULT_SETTINGS, ..._pubSettings, ..._privSettings };
}
// Public copy of the crew: name and colour only (chips on the calendar).
// Type, payroll and overtime items stay in settings/private.
function publicEmployees(list) {
  return (Array.isArray(list) ? list : []).map(e => typeof e === 'string'
    ? { name: e }
    : { name: e.name, ...(e.colour ? { colour: e.colour } : {}) });
}
function splitSettings(all) {
  const pub = {}, priv = {};
  for (const [k, v] of Object.entries(all || {})) {
    if (PRIVATE_SETTING_KEYS.includes(k)) priv[k] = v;
    else if (k === 'employees') { priv.employees = v; pub.employees = publicEmployees(v); }
    else pub[k] = v;
  }
  return { pub, priv };
}
// Every settings write goes through here so private keys never land in the
// public doc. Admin only (rules).
// Only keys that differ from what the doc already holds are sent, and a half
// with no differences isn't written at all (v2026.10.12) — most settings live
// in just one of the two docs, and each write also echoes back as a read.
function changedKeys(next, cur) {
  const out = {};
  for (const [k, v] of Object.entries(next)) if (canon(v) !== canon((cur || {})[k])) out[k] = v;
  return out;
}
function persistSettings(label) {
  const { pub, priv } = splitSettings(_cache.settings);
  const pubDiff = changedKeys(pub, _pubSettings);
  const privDiff = changedKeys(priv, _privSettings);
  const ops = [];
  if (Object.keys(pubDiff).length) ops.push(tracked(setDoc(settingsDoc(), pubDiff, { merge: true })).catch(err => console.warn(label + '.pub', err)));
  if (Object.keys(privDiff).length) ops.push(tracked(setDoc(privateSettingsDoc(), privDiff, { merge: true })).catch(err => console.warn(label + '.priv', err)));
  return Promise.all(ops);
}
// One-time move of private keys out of the public doc. The private copy is
// written and CONFIRMED before anything is stripped, so a failure loses nothing.
let _settingsMigrating = false;
async function migratePrivateSettings() {
  if (_role !== 'admin' || _settingsMigrating) return;
  const leaked = PRIVATE_SETTING_KEYS.filter(k => k in _pubSettings);
  const empLeak = Array.isArray(_pubSettings.employees) && _pubSettings.employees.some(e =>
    e && typeof e === 'object' && ('type' in e || 'payrollItem' in e || 'otItem' in e));
  if (!leaked.length && !empLeak) return;
  _settingsMigrating = true;
  try {
    const priv = {};
    leaked.forEach(k => { if (!(k in _privSettings)) priv[k] = _pubSettings[k]; });
    if (empLeak && !Array.isArray(_privSettings.employees)) priv.employees = _pubSettings.employees;
    if (Object.keys(priv).length) await setDoc(privateSettingsDoc(), priv, { merge: true });
    const strip = {};
    leaked.forEach(k => { strip[k] = deleteField(); });
    if (empLeak) strip.employees = publicEmployees(_privSettings.employees || _pubSettings.employees);
    await setDoc(settingsDoc(), strip, { merge: true });
  } catch (err) {
    console.warn('migratePrivateSettings', err);
  } finally {
    _settingsMigrating = false;
  }
}

// ---- customer-safe job copies (v2026.10.03-2042) ----
// A customer's account reads custJobs, never jobs. The copy carries what they
// may see: date, times, address, who's coming, and — only when this customer
// "Can see hours" — the hours on BILLABLE lines. No descriptions, crew notes,
// billable flags or hours history.
function custHoursFor(customerId) {
  const m = (_cache.settings && _cache.settings.customerHours) || {};
  return (customerId && m[customerId]) || {};
}
// EMPLOYEES' HOURS COUNT STRAIGHT AWAY (v2026.12.19-1046). An employee writes only their own slot,
// job.empHours[uid]; the job's crew line for them (matched through employeeLinks) shows the
// slot's hours whenever they were entered after the line's last change — so a later change
// by an admin wins, and a later entry by the employee wins until the line is confirmed
// (then the rules stop them writing). Done on read, for admins and bookkeepers; memoised.
const _empMergeMemo = new WeakMap();
function empMerged(job) {
  if (!job || !job.empHours || !Array.isArray(job.crew) || !job.crew.length) return job;
  const links = _cache.settings.employeeLinks;
  if (!links) return job;
  const memo = _empMergeMemo.get(job);
  if (memo && memo.links === links) return memo.out;
  let changed = false;
  const crew = job.crew.map(c => {
    const sl = c && job.empHours[links[c.name]];
    const h = sl ? Number(sl.hours) : NaN;
    if (!sl || !Number.isFinite(h) || h <= 0) return c;
    const log = Array.isArray(c.hoursLog) ? c.hoursLog : [];
    const lastAt = (log.length && log[log.length - 1].at) || '';
    if ((sl.hoursAt || '') <= lastAt || h === Number(c.hours)) return c;
    changed = true;
    return { ...c, hours: h, hoursLog: [...log, { hours: h, at: sl.hoursAt, by: sl.by || c.name }].slice(-50) };
  });
  let out = job;
  if (changed) {
    const eh = {};
    crew.forEach(c => { if (c && c.name && Number(c.hours) > 0) eh[c.name] = Math.round(((eh[c.name] || 0) + Number(c.hours)) * 100) / 100; });
    out = { ...job, crew, employeeHours: eh };
  }
  _empMergeMemo.set(job, { links, out });
  return out;
}
function custSafeCopy(job) {
  if (!job || job.deletedAt || job.noWork) return null;
  const uids = Array.isArray(job.customerUids) ? job.customerUids : [];
  if (!uids.length) return null;
  const canSee = !!custHoursFor(job.customerId).canSee;
  const crewIn = Array.isArray(job.crew) && job.crew.length
    ? job.crew
    : (job.employeeNames || []).map(n => ({ name: n, hours: (job.employeeHours || {})[n], billable: true }));
  // v2026.10.04-1847: no-charge (non-billable) hours are included too, flagged nc,
  // when this customer may see hours. Crew notes never are.
  const crew = crewIn.filter(c => c && c.name).map(c => {
    const h = Number(c.hours);
    const line = { name: c.name, hours: (canSee && Number.isFinite(h) && h > 0) ? h : null };
    if (canSee && c.billable === false) line.nc = true;
    return line;
  });
  return {
    date: job.date || '', start: job.start || '', end: job.end || '',
    duration: job.duration || null,
    address: job.address || '',
    customerId: job.customerId || null,
    customerName: job.customerName || '',
    customerUids: uids,
    employeeNames: [...new Set(crew.map(c => c.name))],
    crew,
    noWork: false,
    updated: nowIso(),
  };
}
// BOOKED TIMES FOR CUSTOMERS (v2026.12.13-2304). busySlots/{jobId} holds ONLY when a job is: date, start, end
// (and noWork). Customers read it to see when the company is busy; nothing in it says whose job it
// is, where, or who's on it — that is the whole point of a separate store, since the rules can only
// hide whole documents. Kept in step by every job write the admin's app makes, like custJobs.
function busyCopy(job) {
  if (!job || !job.date) return null;
  return { date: job.date, start: job.start || '', end: job.end || '', ...(job.noWork ? { noWork: true } : {}) };
}
function syncBusySlot(id, next) {
  if (_role !== 'admin' || !id) return;
  const c = busyCopy(next);
  if (c) tracked(setDoc(doc(busySlotsCol(), id), c)).catch(err => console.warn('busy.set', err));
  else tracked(deleteDoc(doc(busySlotsCol(), id))).catch(err => console.warn('busy.del', err));
}
// Once per company: every existing job gets its busy slot.
let _busyBackfill = false;
function maybeBackfillBusy() {
  if (_role !== 'admin' || !_privLoaded || _privSettings.busyBuilt || _busyBackfill || _settingsMigrating) return;
  _busyBackfill = true;
  (async () => {
    const snap = await getDocs(jobsCol());
    const docs = snap.docs.map(d => [d.id, busyCopy(d.data())]).filter(([, c]) => c);
    for (let i = 0; i < docs.length; i += 400) {
      const b = writeBatch(db);
      docs.slice(i, i + 400).forEach(([id, c]) => b.set(doc(busySlotsCol(), id), c));
      await b.commit();
    }
    await setDoc(privateSettingsDoc(), { busyBuilt: nowIso() }, { merge: true });
  })().catch(err => console.warn('busy backfill', err)).finally(() => { _busyBackfill = false; });
}
// prev: the job as it was before this write (null for new). Only touches
// custJobs when the job has, or had, a linked customer.
function syncCustJob(id, next, prev) {
  if (_role !== 'admin' || !id) return;
  const copy = custSafeCopy(next);
  const had = prev && Array.isArray(prev.customerUids) && prev.customerUids.length;
  if (copy) tracked(setDoc(doc(custJobsCol(), id), copy)).catch(err => console.warn('custJob.set', err));
  else if (had) tracked(deleteDoc(doc(custJobsCol(), id))).catch(err => console.warn('custJob.del', err));
}
// ---- saved copy vs live (v2026.10.12) ----
// With the offline cache on, every listener first answers from the device copy
// and then from the server. liveSnapshot() records which one each listener is
// on, so the app can show one "Updating…" message while any of them is still
// on the device copy. includeMetadataChanges is what reports the switch even
// when nothing changed; callbacks that carry ONLY that switch (or a pending-
// write flag) are not passed on, so handlers run exactly as often as before.
const _liveState = new Map();   // listener key -> true once confirmed by the server
function setLive(key, live) {
  if (_liveState.get(key) === live) return;
  _liveState.set(key, live);
  emitSync();
}
function dropLive(...keys) {
  let changed = false;
  for (const k of keys) changed = _liveState.delete(k) || changed;
  if (changed) emitSync();
}
function liveSnapshot(key, ref, onNext, onError) {
  let seen = false;
  let lastSig = null;   // document listeners: what we last passed on
  return onSnapshot(ref, { includeMetadataChanges: true }, (snap) => {
    setLive(key, !snap.metadata.fromCache);
    const isQuery = typeof snap.docChanges === 'function';
    if (isQuery) {
      if (seen && snap.docChanges().length === 0) return;
    } else {
      const sig = snap.exists() ? canon(snap.data()) : '-';
      if (seen && sig === lastSig) return;
      lastSig = sig;
    }
    seen = true;
    onNext(snap);
  }, (err) => {
    setLive(key, true);   // a refused listener is not "still updating"
    if (onError) onError(err); else console.warn(key + ' listener', err);
  });
}

// Price listeners on their own handles, so an employee the table is not
// shared with can retry them alone (v2026.10.03-2042).
let _priceUnsubs = [];
let _priceRetry = null;
// The ROWS listener starts on first use, not at sign-in (v2026.10.12): a
// listener that has been away 30+ minutes is billed as a full re-read, so
// starting it at sign-in cost one read per price row on every app open, even
// in sessions that never visit the table. The small config doc stays live —
// the home card and the tour need sharedWith to decide whether to show it.
let _priceItemsWanted = false;   // someone has asked for the rows this session
let _priceItemsLoaded = false;   // first snapshot has arrived
const _priceItemsWaiters = [];
function flushPriceItemsWaiters() { _priceItemsWaiters.splice(0).forEach(f => f()); }
function priceRowsAllowed() { return !!(_orgId && _role && _role !== 'customer'); }
function schedulePriceRetry() {
  if (_role !== 'employee' || _priceRetry) return;
  _priceRetry = setTimeout(() => { _priceRetry = null; if (_role === 'employee' && _orgId) attachPriceListeners(); }, 120000);
}
function startPriceItemsListener() {
  if (!priceRowsAllowed()) { flushPriceItemsWaiters(); return; }
  _priceUnsubs.push(liveSnapshot('priceItems', priceItemsCol(), (snap) => {
    _cache.priceItems = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    _priceItemsLoaded = true;
    flushPriceItemsWaiters();
    emitSoon();
  }, (err) => { console.warn('priceItems listener', err); flushPriceItemsWaiters(); schedulePriceRetry(); }));
}
function attachPriceListeners() {
  _priceUnsubs.forEach(u => { try { u(); } catch (e) {} });
  _priceUnsubs = [];
  dropLive('priceConfig', 'priceItems');
  if (_priceRetry) { clearTimeout(_priceRetry); _priceRetry = null; }
  if (!_role || _role === 'customer') return;
  const retry = schedulePriceRetry;
  _priceUnsubs.push(liveSnapshot('priceConfig', priceConfigDoc(), (snap) => {
    _cache.priceConfig = snap.exists()
      ? { vendors: [], sharedWith: [], ...snap.data() }
      : { vendors: [], sharedWith: [] };
    emitSoon();
  }, (err) => {
    // Not shared with this employee: no read (v2026.10.03-2042). Empty config = no access.
    console.warn('priceConfig listener', err);
    _cache.priceConfig = { vendors: [], sharedWith: [] };
    emitSoon();
    retry();
  }));
  if (_priceItemsWanted) startPriceItemsListener();
}

// ---------- listeners ----------
function attachListeners() {
  detachListeners();
  // Admins can listen to the full notes collection. Employee/customer roles must
  // scope the query itself (assignedTo array-contains uid) to match firestore.rules —
  // Firestore rejects an unscoped collection listener when the rule depends on a
  // per-document field like assignedTo, rather than silently filtering results.
  const notesQuery = (_role === 'admin' || _role === 'bookkeeper')
    ? notesCol()
    : query(notesCol(), where('assignedTo', 'array-contains', _uid));
  _unsubs.push(liveSnapshot('notes', notesQuery, (snap) => {
    _cache.notes = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    _notesError = null;
    _ready = true;
    emitSoon();
  }, (err) => {
    console.warn('notes listener error', err);
    _cache.notes = [];
    _notesError = (err && (err.message || err.code)) ? `${err.code || 'error'}: ${err.message || err}` : String(err);
    _ready = true;
    emitSoon();
  }));
  // Only admins and bookkeepers may read customer records (firestore.rules) — skip otherwise.
  if (_role !== 'admin' && _role !== 'bookkeeper') {
    _customersReady = true;
  } else {
    _unsubs.push(liveSnapshot('customers', customersCol(), (snap) => {
      _cache.customers = snap.docs.map(d => ({ ...d.data(), id: d.id }));
      _customersReady = true;
      emitSoon();
    }));
  }
  _unsubs.push(liveSnapshot('settings', settingsDoc(), (snap) => {
    _pubSettings = snap.exists() ? snap.data() : {};
    recomputeSettings();
    emitSoon();
    migratePrivateSettings();
    maybeBackfillCustJobs();
    maybeBackfillBusy();
  }));
  if (isStaffRole()) {
    _unsubs.push(liveSnapshot('privateSettings', privateSettingsDoc(), (snap) => {
      _privSettings = snap.exists() ? snap.data() : {};
      _privLoaded = true;
      _privWaiters.splice(0).forEach(f => f());
      recomputeSettings();
      emitSoon();
      maybeBackfillCustJobs();
      maybeBackfillBusy();
    }, (err) => { console.warn('private settings listener', err); }));
  } else {
    _privSettings = {};
  }
  // A customer's own flags (v2026.10.03-2042): can they see hours, and from when.
  if (_role === 'customer') {
    _unsubs.push(liveSnapshot('custAccess', custAccessDoc(_uid), (snap) => {
      _cache.custAccess = snap.exists() ? snap.data() : {};
      emitSoon();
    }, (err) => { console.warn('custAccess listener', err); _cache.custAccess = {}; }));
  }
  // Staff read the whole member list; everyone else may read only their OWN
  // member doc (v2026.10.03-2042) — the list carries every account's email address.
  const membersSource = isStaffRole() ? membersCol() : doc(membersCol(), _uid);
  _unsubs.push(liveSnapshot('members', membersSource, (snap) => {
    _cache.members = isStaffRole()
      ? snap.docs.map(d => ({ ...d.data(), uid: d.id }))
      : (snap.exists() ? [{ ...snap.data(), uid: snap.id }] : []);
    if (!_membersLoaded) { _membersLoaded = true; _membersWaiters.splice(0).forEach(f => f()); }
    // An admin can change our role (or remove us) while the app is open.
    // Firestore rules apply the new role instantly, so the UI and the data
    // listeners must follow — otherwise the screen shows powers the server
    // now rejects. Re-attach listeners (the notes query differs per role)
    // and tell the app to re-apply its role-based UI.
    const me = _cache.members.find(m => m.uid === _uid);
    const newRole = me ? me.role : null;
    if (newRole !== _role) {
      const prevRole = _role;
      _role = newRole;
      if (newRole) rememberOrg(_uid, _orgId, newRole);   // so the next fast start has it right
      if (!newRole) {
        // Removed from the org entirely
        emitSoon();
        if (_onRoleChange) _onRoleChange(null, prevRole);
        return;
      }
      // Re-attach on a fresh tick — we're inside a listener callback that
      // detachListeners() would otherwise tear down mid-flight.
      setTimeout(() => {
        if (_role !== newRole) return; // superseded by a later change
        attachListeners();
        if (_onRoleChange) _onRoleChange(newRole, prevRole);
      }, 0);
      return;
    }
    emitSoon();
  }));
  // Price table: admins and bookkeepers always; employees only when the table
  // has been shared with them — see attachPriceListeners (v2026.10.03-2042).
  attachPriceListeners();
  // Invoices (v2026.12.07-0415): admins and bookkeepers only, like the rules. Customers will get a
  // safe copy of their own in a later stage.
  if (isStaffRole()) {
    _unsubs.push(liveSnapshot('invoices', invoicesCol(), (snap) => {
      _cache.invoices = snap.docs.map(d => ({ ...d.data(), id: d.id }));
      emitSoon();
    }, (err) => { console.warn('invoices listener', err); _cache.invoices = []; emitSoon(); }));
  } else _cache.invoices = [];
  // When each person last opened a shared note (v2026.12.12-0659) — staff only, like the rules.
  if (isStaffRole()) {
    _unsubs.push(liveSnapshot('noteSeen', noteSeenCol(), (snap) => {
      _cache.noteSeen = Object.fromEntries(snap.docs.map(d => [d.id, d.data()]));
      emitSoon();
    }, (err) => { console.warn('noteSeen listener', err); _cache.noteSeen = {}; }));
  } else _cache.noteSeen = {};
  // Bills (v2026.12.17-2120): admins and bookkeepers only — firestore.rules lets no one else read them.
  if (_role === 'admin' || _role === 'bookkeeper') {
    _unsubs.push(liveSnapshot('bills', billsCol(), (snap) => {
      _cache.bills = snap.docs.map(d => ({ ...d.data(), id: d.id }));
      emitSoon();
    }, (err) => { console.warn('bills listener', err); _cache.bills = []; }));
  } else _cache.bills = [];
  // Booked times (v2026.12.13-2304): a customer sees when the company is busy, from two months back.
  if (_role === 'customer') {
    const from = new Date(); from.setMonth(from.getMonth() - 2);
    _unsubs.push(liveSnapshot('busy', query(busySlotsCol(), where('date', '>=', ymdOf(from))), (snap) => {
      _cache.busy = snap.docs.map(d => ({ ...d.data(), id: d.id }));
      emitSoon();
    }, (err) => { console.warn('busy listener', err); _cache.busy = []; }));
  } else _cache.busy = [];
  // A customer's own invoice copies (v2026.12.07-0450) — only those naming them.
  if (_role === 'customer') {
    _unsubs.push(liveSnapshot('custInvoices', query(custInvoicesCol(), where('customerUids', 'array-contains', _uid)), (snap) => {
      _cache.custInvoices = snap.docs.map(d => ({ ...d.data(), id: d.id }));
      emitSoon();
    }, (err) => { console.warn('custInvoices listener', err); _cache.custInvoices = []; emitSoon(); }));
  } else _cache.custInvoices = [];
  // Calendar jobs. Admin/bookkeeper see everything; an employee's query must be
  // scoped to their own uid to match the rules (same reasoning as notes —
  // Firestore rejects an unscoped listener when the rule depends on a
  // per-document field). Customers get no calendar at all.
  // Jobs are split in two: a LIVE listener over a small hot window, and
  // one-off fetches for older months (see fetchJobMonth). Listening to the
  // whole collection meant every job ever created was re-read at every
  // sign-in, for a calendar that only ever shows one month.
  //
  // Widening the live query instead was considered and rejected: a different
  // cutoff is a DIFFERENT query with its own sync state, so each widen
  // re-reads the whole new range — scrolling back N months costs O(N²).
  attachJobsListener();
  // Only admins may read invites (firestore.rules) — skip the listener for other roles.
  if (_role === 'admin') {
    _unsubs.push(liveSnapshot('invites', invitesCol(), (snap) => {
      _cache.invites = snap.docs.map(d => ({ email: d.id, ...d.data() }));
      emitSoon();
    }));
  }
}

function detachListeners() {
  for (const u of _unsubs) { try { u(); } catch (e) {} }
  _unsubs = [];
  clearTimeout(_emitTimer); _emitTimer = null;
  if (_jobsUnsub) { try { _jobsUnsub(); } catch (e) {} _jobsUnsub = null; }
  _priceUnsubs.forEach(u => { try { u(); } catch (e) {} });
  _priceUnsubs = [];
  if (_priceRetry) { clearTimeout(_priceRetry); _priceRetry = null; }
  _priceItemsLoaded = false;
  if (_liveState.size) { _liveState.clear(); emitSync(); }
  _fetchedMonths.clear();
}

// ---------- calendar jobs: hot window + archive ----------
function ymdOf(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// One month back through one month forward. The month grid draws trailing days
// of the neighbouring months, so a single-month window would show gaps.
function hotWindow(today = new Date()) {
  const from = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const to = new Date(today.getFullYear(), today.getMonth() + 2, 0);
  return { from: ymdOf(from), to: ymdOf(to) };
}
// The live listener owns its window; anything older was fetched once and must
// survive the listener's next snapshot, so merge by id instead of replacing.
function mergeHotJobs(docs) {
  const fresh = new Map(docs.map(d => [d.id, d]));
  const kept = _cache.jobs.filter(j => {
    const inWindow = j.date >= _hotFrom && j.date <= _hotTo;
    return !inWindow && !fresh.has(j.id);      // archived, and not superseded
  });
  _cache.jobs = kept.concat(docs);
}
function attachJobsListener() {
  if (_jobsUnsub) { try { _jobsUnsub(); } catch (e) {} _jobsUnsub = null; }
  dropLive('jobs');
  if (!_role) return;
  const w = hotWindow();
  _hotFrom = w.from; _hotTo = w.to;
  // Employees keep an unbounded array-contains query: adding a date range on
  // top would need a COMPOSITE INDEX (deploy step, and the calendar breaks
  // until it exists), for little gain — they only match their own jobs.
  const q = (_role === 'admin' || _role === 'bookkeeper')
    ? query(jobsCol(), where('date', '>=', _hotFrom), where('date', '<=', _hotTo))
    : _role === 'customer'
      ? query(custJobsCol(), where('customerUids', 'array-contains', _uid))   // safe copies (v2026.10.03-2042)
      : query(jobsCol(), where('employeeUids', 'array-contains', _uid));
  _jobsUnsub = liveSnapshot('jobs', q, (snap) => {
    const docs = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    if (_role === 'admin' || _role === 'bookkeeper') mergeHotJobs(docs);
    else _cache.jobs = docs;                   // employee query covers everything
    emitSoon();
  }, (err) => { console.warn('jobs listener', err); });
}

// ---------- org bootstrap ----------
// Invite-only mode: when false, users with no membership and no invite are rejected
// instead of getting their own new org. To allow public self-signup later, set this
// to true AND update firestore.rules — see "Enabling self-signup" in HANDOFF.md.
const ALLOW_SELF_SIGNUP = false;

// THE FOUNDER — the one account that may hand someone a whole new company.
// A `newOrg` invite creates a separate org with the invitee as its admin, so
// this is the most powerful thing in the app and it is NOT a role: a new
// company's owner is an admin too, and keying it on a role would let every
// company you start spawn further companies. Must match isFounder() in
// firestore.rules — the rule is the real enforcement; this copy only decides
// whether the UI is shown.
const FOUNDER_EMAIL = 'davor.demic@gmail.com';
function emailIsFounder(email) {
  return String(email || '').trim().toLowerCase() === FOUNDER_EMAIL;
}
// The email → document id mangling used by both invite collections. It was
// written out by hand in five places; a single slip would have silently made an
// invite unfindable, which looks exactly like "the invite never arrived".
// TRIMS: a pasted address with a trailing space would otherwise key the invite
// under a document id nothing can ever match — the invite would appear to send
// and then simply never work, with nothing to see anywhere.
function emailKeyOf(email) {
  return String(email || '').trim().toLowerCase().replace(/\./g, ',');
}
function cleanEmail(email) { return String(email || '').trim(); }
let _userEmail = null;
let _orgName = '';
let _orgCreatedAt = null;

// How long a founder invite stays usable. Long enough that someone can get to
// it after a holiday, short enough that a forgotten invite isn't a live key to
// a brand new company a year later. Mirrored by the expiresAt check in
// firestore.rules, which is the actual enforcement.
const NEW_ORG_INVITE_DAYS = 14;

// Returns orgId. Joins via invite, or (if self-signup enabled) creates a new org.
// Tags a failure with the step it happened in (v2026.10.03-2117), so "couldn't be
// loaded" can say WHAT was refused instead of a bare permission error.
async function step(label, p) {
  try { return await p; } catch (e) { if (e && typeof e === 'object' && !e.step) e.step = label; throw e; }
}
// FAST START (v2026.12.14-2152): which company and role this account has, remembered on the device, so
// the next start can open straight from the saved data instead of waiting on two server
// reads in a row. The reads still happen, in the background (verifyOrgLater); if the answer
// changed, or there's no longer any access, the app starts again the slow way.
let _usedOrgCache = false;
const ORG_MEMO = (uid) => 'na-org-' + uid;
function rememberOrg(uid, orgId, role) {
  try { localStorage.setItem(ORG_MEMO(uid), JSON.stringify({ orgId, role })); } catch (e) {}
}
function recalledOrg(uid) {
  try { const m = JSON.parse(localStorage.getItem(ORG_MEMO(uid)) || 'null'); return m && m.orgId && m.role ? m : null; } catch (e) { return null; }
}
function verifyOrgLater(userId, userEmail, memo) {
  resolveOrg(userId, userEmail).then(({ orgId, role }) => {
    if (_uid !== userId) return;
    rememberOrg(userId, orgId, role);
    if (orgId !== memo.orgId || role !== memo.role) location.reload();
  }).catch(err => {
    if (_uid !== userId) return;
    const code = (err && err.code) || '';
    if (code === 'unavailable' || code === 'deadline-exceeded' || /offline/i.test((err && err.message) || '')) return;   // no signal: keep going
    try { localStorage.removeItem(ORG_MEMO(userId)); } catch (e) {}
    location.reload();   // the slow way shows whatever is really wrong
  });
}
async function resolveOrg(userId, userEmail) {
  // 1. Check if user already has an org membership doc anywhere
  //    We store a pointer in a top-level user doc: users/{uid}/orgId
  const userDocRef = doc(db, `users/${userId}`);
  const userSnap = await step('reading your sign-in record', getDoc(userDocRef));
  if (userSnap.exists() && userSnap.data().orgId) {
    const existingOrgId = userSnap.data().orgId;
    // Confirm membership still exists
    const memberSnap = await step('reading your membership', getDoc(doc(db, `orgs/${existingOrgId}/members/${userId}`)));
    if (memberSnap.exists()) {
      return { orgId: existingOrgId, role: memberSnap.data().role };
    }
  }

  // 2. Check for a pending invite by email
  if (userEmail) {
    const emailKey = emailKeyOf(userEmail);
    // Search all orgs for an invite — we store invite lookup at top level
    const inviteLookupRef = doc(db, `inviteLookup/${emailKey}`);
    const inviteLookup = await step('looking up your invitation', getDoc(inviteLookupRef));
    if (inviteLookup.exists()) {
      const invite = inviteLookup.data();
      // A FOUNDER INVITE: don't join anyone's org — start your own.
      // Everything goes in ONE batch, so either the whole company exists (org
      // doc, your admin membership, your sign-in pointer, invite consumed) or
      // none of it does. A half-created org with no admin would be unreachable
      // and unfixable from inside the app.
      if (invite.kind === 'newOrg') {
        // The id was decided when the invite was SENT and is pinned by the
        // rules, so this invite can create that one org and no other.
        const newOrgId = invite.newOrgId;
        if (!newOrgId) {
          const err = new Error('This invite is from an older version and can no longer be used. Ask for a new one.');
          err.code = 'app/invite-invalid';
          throw err;
        }
        // Checked here as well as in the rules: the rules produce a bare
        // permission-denied, which reads as a bug rather than as "your invite
        // ran out". The rules remain the thing that actually stops it.
        const expiresAt = Number(invite.expiresAt) || 0;
        if (!expiresAt || Date.now() >= expiresAt) {
          const err = new Error('This invitation has expired.');
          err.code = 'app/invite-expired';
          throw err;
        }
        const batch = writeBatch(db);
        batch.set(doc(db, `orgs/${newOrgId}`), {
          createdAt: nowIso(),
          createdBy: userId,
          name: invite.companyName || '',
          // Who started this company, and from where. Kept so the origin of an
          // org is answerable later without digging through auth logs.
          foundedByInviteFrom: invite.issuedBy || null,
          foundedByInviteOrg: invite.issuedByOrg || null,
        });
        batch.set(doc(db, `orgs/${newOrgId}/members/${userId}`), {
          role: 'admin', email: userEmail, name: userEmail, joinedAt: nowIso(),
        });
        batch.set(userDocRef, { orgId: newOrgId });
        // The copy in the ISSUING org's pending list, so it stops showing there.
        // Deletable by the invitee because the doc id is their own email key.
        if (invite.issuedByOrg) {
          batch.delete(doc(db, `orgs/${invite.issuedByOrg}/invites/${emailKey}`));
        }
        batch.delete(inviteLookupRef);
        await step('joining the company', batch.commit());
        // Same reason as the self-signup path below: give Firestore a moment to
        // propagate the membership, or the listeners attach before the rules can
        // see that this person is a member and every read is refused.
        await new Promise(r => setTimeout(r, 1000));
        return { orgId: newOrgId, role: 'admin' };
      }
      const { orgId, role } = invite;
      // Accept invite: add member, write user pointer, delete invite lookup
      const batch = writeBatch(db);
      batch.set(doc(db, `orgs/${orgId}/members/${userId}`), {
        role, email: userEmail, name: userEmail, joinedAt: nowIso(),
      });
      batch.set(userDocRef, { orgId });
      batch.delete(doc(db, `orgs/${orgId}/invites/${emailKey}`));
      batch.delete(inviteLookupRef);
      await step('joining the company', batch.commit());
      // Same pause the new-company path takes (v2026.10.03-2119): the membership was just
      // created, and reads that check it can briefly lag behind on a first
      // sign-in — which looked like a failed sign-in that a restart fixed.
      await new Promise(r => setTimeout(r, 1000));
      return { orgId, role };
    }
  }

  // 3. No membership, no invite
  if (!ALLOW_SELF_SIGNUP) {
    const err = new Error('No membership or invite found for this account.');
    err.code = 'app/no-access';
    throw err;
  }

  // Self-signup: create a new org, user becomes admin
  const newOrgId = uid();
  const batch = writeBatch(db);
  batch.set(doc(db, `orgs/${newOrgId}`), { createdAt: nowIso(), createdBy: userId });
  batch.set(doc(db, `orgs/${newOrgId}/members/${userId}`), {
    role: 'admin', email: userEmail || '', name: userEmail || '', joinedAt: nowIso(),
  });
  batch.set(userDocRef, { orgId: newOrgId });
  await step('joining the company', batch.commit());
  // Small delay to let Firestore propagate membership before attaching listeners
  await new Promise(r => setTimeout(r, 1000));
  return { orgId: newOrgId, role: 'admin' };
}

// ---------- public API ----------
export const Storage = {
  onChange(cb) { _listeners.add(cb); return () => _listeners.delete(cb); },
  // Sync status for the header indicator
  onSyncChange(cb) { _syncListeners.add(cb); return () => _syncListeners.delete(cb); },
  pendingWrites() { return _pendingWrites; },
  // Called when THIS user's role changes while the app is open:
  // cb(newRole, previousRole); newRole is null if they were removed.
  onRoleChange(cb) { _onRoleChange = cb; },
  isReady() { return _ready; },
  // Startup (v2026.12.14-2152): whether this start used the remembered company, and the startup-times
  // records — orgs/{org}/startupTimes/{uid} = { name, email, list: last 20 starts }. Each person
  // writes only their own; admins read everyone's (firestore.rules).
  usedOrgCache() { return _usedOrgCache; },
  async saveStartupTime(entry) {
    if (!_orgId || !_uid || !entry) return;
    const ref = doc(db, `orgs/${_orgId}/startupTimes/${_uid}`);
    let list = [];
    try { const snap = await getDoc(ref); if (snap.exists()) list = snap.data().list || []; } catch (e) {}
    list = [entry, ...list.filter(x => !(x.at === entry.at && x.device === entry.device))]
      .sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))).slice(0, 20);
    const me = _cache.members.find(m => m.uid === _uid);
    tracked(setDoc(ref, { name: (me && me.name) || _userEmail || '', email: _userEmail || '', list, updated: nowIso() }))
      .catch(err => console.warn('startupTimes', err));
  },
  async loadStartupTimes() {
    if (!_orgId || !_uid) return [];
    try {
      if (_role === 'admin') {
        const snap = await getDocs(collection(db, `orgs/${_orgId}/startupTimes`));
        return snap.docs.map(d => ({ ...d.data(), uid: d.id }));
      }
      const one = await getDoc(doc(db, `orgs/${_orgId}/startupTimes/${_uid}`));
      return one.exists() ? [{ ...one.data(), uid: one.id }] : [];
    } catch (e) { console.warn('loadStartupTimes', e); return null; }
  },

  // Revive the realtime stream after the OS froze the app.
  //
  // Android Chrome discards backgrounded tabs and PWAs (and iOS suspends them),
  // which kills the Firestore websocket. The listeners are still attached and
  // the cache still serves reads, so the app looks fine and quietly shows
  // yesterday's data — the symptom that started this: prices entered on a
  // desktop never reached a phone until the home ⟳ forced a full reload.
  //
  // disableNetwork/enableNetwork tears the connection down and builds it again.
  // Listeners resume from their RESUME TOKENS, so the server sends only what
  // changed while we were away — this is not a re-read of the collection.
  // Throttled because resume events can arrive in bursts (pageshow AND
  // visibilitychange for the same wake-up).
  async reconnect() {
    if (!_orgId) return;                                  // not signed in yet
    if (Date.now() - _lastReconnect < 10000) return;
    _lastReconnect = Date.now();
    try {
      await disableNetwork(db);
      await enableNetwork(db);
    } catch (e) { console.warn('reconnect', e); }
  },

  getNotesError() { return _notesError; },
  // Start the price rows listener if it isn't running; resolves once rows are
  // in the cache (from the device copy or the server), or after 8s regardless.
  ensurePriceItems() {
    if (!_priceItemsWanted) {
      _priceItemsWanted = true;
      if (priceRowsAllowed()) startPriceItemsListener();
    }
    if (_priceItemsLoaded || !priceRowsAllowed()) return Promise.resolve();
    return new Promise(r => { _priceItemsWaiters.push(r); setTimeout(r, 8000); });
  },
  // True while any live list is still showing the device copy (see liveSnapshot).
  isUpdating() {
    for (const v of _liveState.values()) if (!v) return true;
    return false;
  },

  // Resolves once the member list has arrived (see _membersLoaded).
  // Never resolves for roles that can't read settings/private.
  whenPrivateLoaded() { return _privLoaded ? Promise.resolve() : new Promise(r => _privWaiters.push(r)); },
  whenMembersLoaded() { return _membersLoaded ? Promise.resolve() : new Promise(r => _membersWaiters.push(r)); },
  getRole() { return pvRole(); },
  getRealRole() { return _role; },
  getOrgId() { return _orgId; },
  getUid() { return pvPerson() || _uid; },
  // ---- view as (v2026.11.27-0333) ----
  setViewAs(v) {
    if (_role !== 'admin') return;
    _viewAs = v && v.role ? { uid: v.uid || null, role: v.role, name: v.name || '', cid: v.cid || null } : null;   // cid: a customer record (v2026.12.16-0251)
    emit();
  },
  getViewAs() { return pv() ? { ..._viewAs } : null; },
  isPreviewing() { return !!pv(); },
  onPreviewBlocked(fn) { _onPreviewBlocked = fn; },

  async init(userId, userEmail) {
    _uid = userId;
    _userEmail = userEmail || null;
    _orgName = '';
    _orgCreatedAt = null;
    _ready = false;
    _customersReady = false;
    _notesError = null;
    _cache.notes = [];
    _cache.customers = [];
    _cache.settings = { ...DEFAULT_SETTINGS };
    _pubSettings = {}; _privSettings = {}; _privLoaded = false; _cache.custAccess = {};
    _cache.members = []; _membersLoaded = false;
    _cache.invites = [];
    _cache.priceConfig = { vendors: [], sharedWith: [] };
    _cache.priceItems = []; _priceItemsWanted = false;
    _cache.jobs = [];
    _cache.timelogs = [];
    _cache.invoices = [];
    _cache.custInvoices = []; _invLook = null;

    const memo = recalledOrg(userId);   // fast start (v2026.12.14-2152)
    let orgId, role;
    if (memo) {
      ({ orgId, role } = memo);
      _usedOrgCache = true;
      verifyOrgLater(userId, userEmail, memo);
    } else {
      ({ orgId, role } = await resolveOrg(userId, userEmail));
      _usedOrgCache = false;
      rememberOrg(userId, orgId, role);
    }
    _orgId = orgId;
    _role = role;

    attachListeners();
    // The org doc is one small read and it is the only place the company name
    // lives. Not a listener: the name changes about never, and a rename is
    // picked up on the next sign-in.
    getDoc(orgDoc())
      .then(snap => {
        if (!snap.exists()) return;
        _orgName = snap.data().name || '';
        _orgCreatedAt = snap.data().createdAt || null;
        emit();
      })
      .catch(err => console.warn('loadOrgDoc', err));
  },

  // The company's name, as typed on the invite that created it. Empty for the
  // original org, which predates names.
  getOrgName() { return _orgName; },
  // How many days old this company is, or null if the org doc has no createdAt
  // (or hasn't loaded yet). Callers treat null as OLD — the getting-started
  // cards fail closed rather than surprising an established company.
  getOrgAgeDays() {
    if (!_orgCreatedAt) return null;
    const t = Date.parse(_orgCreatedAt);
    if (Number.isNaN(t)) return null;
    return (Date.now() - t) / 86400000;
  },
  async setOrgName(name) {
    if (_role !== 'admin' || !_orgId) return;
    _orgName = String(name || '').trim();
    emit();
    // Not awaited — see the note in saveJob.
    tracked(setDoc(orgDoc(), { name: _orgName }, { merge: true }))
      .catch(err => console.warn('setOrgName', err));
  },
  // Whether the signed-in account may hand someone a whole new company. The
  // rules enforce this independently — this only decides whether to show the UI.
  canInviteNewOrg() { return emailIsFounder(_userEmail); },
  // Mac mini files: the founder account, as admin of the company, not while viewing as someone.
  // The Mac checks the sign-in itself; this only decides whether the app offers it.
  canUseMacFiles() { return emailIsFounder(_userEmail) && _role === 'admin' && !this.isPreviewing(); },

  // ---------- per-user preferences ----------
  // Stored at users/{uid}/prefs/app, NOT under orgs/ — these belong to the
  // person, so they follow them into a different org. The existing
  // users/{userId}/{document=**} rule already covers it, so no rules deploy.
  // A subcollection rather than a field on users/{uid}: that doc is the
  // sign-in pointer used by the old-path migration and shouldn't be shared.
  async loadUserPrefs() {
    if (!_uid) return null;
    try {
      const snap = await getDoc(doc(db, "users", _uid, "prefs", "app"));
      return snap.exists() ? (snap.data() || null) : null;
    } catch (err) { console.warn("loadUserPrefs", err); return null; }
  },
  async saveUserPrefs(values) {
    if (!_uid) return;
    const payload = { ...values, updated: nowIso() };
    // Not awaited — see the note in saveJob.
    tracked(setDoc(doc(db, "users", _uid, "prefs", "app"), payload))
      .catch(err => console.warn("saveUserPrefs", err));
  },

  signedOut() {
    _viewAs = null;
    detachListeners();
    _uid = null; _orgId = null; _role = null;
    _userEmail = null; _orgName = ''; _orgCreatedAt = null;
    _ready = false;
    _customersReady = false;
    _notesError = null;
    _cache.notes = []; _cache.customers = [];
    _cache.settings = { ...DEFAULT_SETTINGS };
    _pubSettings = {}; _privSettings = {}; _privLoaded = false; _cache.custAccess = {};
    _cache.members = []; _cache.invites = []; _membersLoaded = false;
    _cache.priceConfig = { vendors: [], sharedWith: [] };
    _cache.priceItems = []; _priceItemsWanted = false;
    _cache.jobs = [];
    _cache.timelogs = [];
    _cache.invoices = [];
    _cache.custInvoices = []; _invLook = null;
    emit();
  },

  // ---------- Invoices (v2026.12.07-0415) ----------
  // One document per invoice, lines and all (see the INVOICES section in app.js).
  // Newest number first.
  listInvoices() {
    const n = (i) => { const v = parseInt(String(i.number || '').replace(/\D+/g, ''), 10); return Number.isFinite(v) ? v : -1; };
    return _cache.invoices.slice().sort((a, b) => n(b) - n(a) || String(b.date || '').localeCompare(String(a.date || '')));
  },
  getInvoice(id) { return _cache.invoices.find(i => i.id === id) || null; },
  saveInvoice(inv) {
    if (!inv || !inv.id) return null;
    const now = nowIso();
    const i = _cache.invoices.findIndex(x => x.id === inv.id);
    const created = inv.created || (i !== -1 && _cache.invoices[i].created) || now;
    const next = { ...inv, created, updated: now };
    if (i === -1) _cache.invoices.push(next); else _cache.invoices[i] = next;
    emit();
    tracked(setDoc(doc(invoicesCol(), next.id), stripId(next))).catch(err => console.warn('saveInvoice', err));
    return next;
  },
  deleteInvoice(id) {
    _cache.invoices = _cache.invoices.filter(x => x.id !== id);
    emit();
    tracked(deleteDoc(doc(invoicesCol(), id))).catch(err => console.warn('deleteInvoice', err));
  },
  // Undo of a delete: the same id and every field, created/updated included.
  restoreInvoice(inv) {
    if (!inv || !inv.id || _cache.invoices.some(x => x.id === inv.id)) return;
    const copy = JSON.parse(JSON.stringify(inv));
    _cache.invoices.push(copy);
    emit();
    tracked(setDoc(doc(invoicesCol(), copy.id), stripId(copy))).catch(err => console.warn('restoreInvoice', err));
  },

  // ---------- Invoice look and customer copies (v2026.12.07-0450) ----------
  async loadInvoiceLook() {
    if (_invLook) return _invLook;
    try {
      const snap = await getDoc(invoiceLookDoc());
      _invLook = snap.exists() ? snap.data() : {};
    } catch (e) { console.warn('loadInvoiceLook', e); return {}; }
    return _invLook;
  },
  saveInvoiceLook(patch) {
    const next = { ...patch, updated: nowIso() };
    _invLook = { ...(_invLook || {}), ...next };
    tracked(setDoc(invoiceLookDoc(), next, { merge: true })).catch(err => console.warn('saveInvoiceLook', err));
  },
  listCustInvoices() {
    const n = (i) => { const v = parseInt(String(i.number || '').replace(/\D+/g, ''), 10); return Number.isFinite(v) ? v : -1; };
    return _cache.custInvoices.slice().sort((a, b) => n(b) - n(a));
  },
  saveCustInvoice(id, data) {
    tracked(setDoc(doc(custInvoicesCol(), id), data)).catch(err => console.warn('saveCustInvoice', err));
  },
  deleteCustInvoice(id) {
    tracked(deleteDoc(doc(custInvoicesCol(), id))).catch(err => console.warn('deleteCustInvoice', err));
  },

  // ---------- Notes ----------
  // Deleting sets deletedAt instead of removing the document, so a mistake is
  // recoverable (deleting a customer used to cascade to every note they had,
  // with only a confirm dialog in the way). Every list filters them out; the
  // Trash screen is the only place they appear, and a sweep on admin sign-in
  // purges anything older than TRASH_DAYS.
  liveNotes() {
    const live = _cache.notes.filter(n => !n.deletedAt);
    // Previewing an employee or customer: only the notes assigned to them, as the
    // server's notes query does for them. (v2026.11.27-0333)
    const who = pvPerson();
    const r = pvRole();
    if (who && (r === 'employee' || r === 'customer')) return live.filter(n => Array.isArray(n.assignedTo) && n.assignedTo.includes(who));
    // A customer with no account yet (v2026.12.16-0251): nothing can be shared with them.
    if (r === 'customer' && pv() && pv().cid) return [];
    return live;
  },
  liveCustomers() {
    const r = pvRole();
    if (r === 'employee' || r === 'customer') return [];      // they can't read customers
    return _cache.customers.filter(c => !c.deletedAt);
  },
  listNotes() {
    return newestFirst(this.liveNotes().filter(n => !n.customerId));
  },
  listAllNotes() {
    return newestFirst(this.liveNotes());
  },
  listNotesByCustomer(customerId) {
    const all = this.liveNotes().filter(n => n.customerId === customerId);
    const defaults = all.filter(n => n.isDefault);
    const rest = all.filter(n => !n.isDefault)
      .sort((a, b) => new Date(b.updated).getTime() - new Date(a.updated).getTime());
    return [...defaults, ...rest];
  },
  listRecentCustomerNotes(limit = 4) {
    return newestFirst(this.liveNotes().filter(n => n.customerId)).slice(0, limit);
  },
  getNote(id) { return _cache.notes.find(n => n.id === id && !n.deletedAt) || null; },

  createNote(opts = {}) {
    const id = uid();
    const now = nowIso();
    const note = {
      id,
      body: opts.body || "",
      customerId: opts.customerId || null,
      isDefault: !!opts.isDefault,
      // Employees may only create notes assigned to themselves (firestore.rules)
      assignedTo: _role === 'employee' ? [_uid] : [],
      customerName: opts.customerId ? this.getCustomerNameSnapshot(opts.customerId) : '',
      created: now,
      updated: now,
    };
    _cache.notes.push(note);
    emit();
    tracked(setDoc(doc(notesCol(), id), stripId(note))).catch(err => console.warn("createNote", err));
    return note;
  },

  updateNote(id, body) {
    const i = _cache.notes.findIndex(n => n.id === id);
    if (i === -1) return null;
    if (_cache.notes[i].body === body) return _cache.notes[i]; // no change — don't update timestamp
    const next = { ..._cache.notes[i], body, updated: nowIso() };
    _cache.notes[i] = next;
    emit();
    tracked(setDoc(doc(notesCol(), id), stripId(next))).catch(err => console.warn("updateNote", err));
    // Admin renamed a customer (default note title) — propagate to that customer's notes
    if (_role === 'admin' && next.isDefault && next.customerId) {
      const name = this.getCustomerNameSnapshot(next.customerId);
      _cache.notes.forEach((n, idx) => {
        if (n.customerId === next.customerId && !n.isDefault && (n.customerName || '') !== name) {
          const updated = { ...n, customerName: name };
          _cache.notes[idx] = updated;
          tracked(setDoc(doc(notesCol(), n.id), stripId(updated))).catch(err => console.warn("propagate customerName", err));
        }
      });
    }
    return next;
  },

  deleteNote(id) {
    const i = _cache.notes.findIndex(n => n.id === id);
    if (i === -1) return;
    const next = { ..._cache.notes[i], deletedAt: nowIso() };
    _cache.notes[i] = next;
    emit();
    tracked(setDoc(doc(notesCol(), id), stripId(next))).catch(err => console.warn("deleteNote", err));
  },

  // customerId === null moves the note back to the general pool.
  assignNoteToCustomer(noteId, customerId) {
    const i = _cache.notes.findIndex(n => n.id === noteId);
    if (i === -1) return null;
    // Stamp the denormalized customer name so non-admin viewers see the
    // NEW customer, not a stale snapshot from before the move.
    const next = {
      ..._cache.notes[i], customerId: customerId || null, updated: nowIso(),
      customerName: customerId ? this.getCustomerNameSnapshot(customerId) : '',
    };
    _cache.notes[i] = next;
    emit();
    tracked(setDoc(doc(notesCol(), noteId), stripId(next))).catch(err => console.warn("assignNoteToCustomer", err));
    return next;
  },

  ensureDefaultNoteForCustomer(customerId) {
    let def = _cache.notes.find(n => n.customerId === customerId && n.isDefault);
    if (def) return def;
    return this.createNote({ customerId, isDefault: true, body: "" });
  },

  // ---------- Customers ----------
  listCustomers() {
    return newestFirst(this.liveCustomers());
  },
  getCustomer(id) { return _cache.customers.find(c => c.id === id && !c.deletedAt) || null; },
  getDefaultNoteForCustomer(customerId) {
    return this.liveNotes().find(n => n.customerId === customerId && n.isDefault) || null;
  },

  // Denormalized customer name (first line of the default note) so non-admin
  // viewers can display it without read access to the default note.
  getCustomerNameSnapshot(customerId) {
    const def = this.getDefaultNoteForCustomer(customerId);
    if (!def) return '';
    const nl = (def.body || '').indexOf('\n');
    return (nl === -1 ? (def.body || '') : def.body.slice(0, nl)).trim();
  },

  createCustomer() {
    const cid = uid();
    const now = nowIso();
    const customer = { id: cid, created: now, updated: now };
    _cache.customers.push(customer);
    const defId = uid();
    const defaultNote = {
      id: defId, body: "", customerId: cid, isDefault: true,
      assignedTo: [], created: now, updated: now,
    };
    _cache.notes.push(defaultNote);
    emit();
    tracked(setDoc(doc(customersCol(), cid), stripId(customer))).catch(err => console.warn("createCustomer.customer", err));
    tracked(setDoc(doc(notesCol(), defId), stripId(defaultNote))).catch(err => console.warn("createCustomer.note", err));
    return { customer, defaultNote };
  },

  // updateCustomer(id, patch) removed v2026.09.21-2336. Its only caller was a
  // dead branch in commitSave, and the {name, address} it wrote has not been
  // read since a customer's name and address became its default note's title
  // and body. In git if a direct customer-document patch is ever needed.

  // Marks the customer AND their notes, stamping the same trashedWith id so
  // restoring the customer brings the whole set back together.
  deleteCustomer(id) {
    const now = nowIso();
    const ci = _cache.customers.findIndex(c => c.id === id);
    if (ci !== -1) {
      const nextC = { ..._cache.customers[ci], deletedAt: now };
      _cache.customers[ci] = nextC;
      tracked(setDoc(doc(customersCol(), id), stripId(nextC))).catch(err => console.warn("deleteCustomer.customer", err));
    }
    _cache.notes.forEach((n, idx) => {
      if (n.customerId === id && !n.deletedAt) {
        const nextN = { ...n, deletedAt: now, trashedWith: id };
        _cache.notes[idx] = nextN;
        tracked(setDoc(doc(notesCol(), n.id), stripId(nextN))).catch(err => console.warn("deleteCustomer.note", err));
      }
    });
    emit();
  },

  // ---------- Merging customers ----------
  // Everything filed under `goneId` moves to `keepId`; goneId is then binned with a `merge` record of
  // exactly what moved, so unmergeCustomer() can put it back for as long as Trash keeps it (30
  // days). Only the fields that change are written, so a record keeps its dates and hours. The
  // reads must come from the server: a stale device copy could leave jobs behind. The writes are
  // not awaited (see saveJob); the first batch holds the record, so it is never missing for a
  // merge that has begun. fixed: { invoiceId: bill-to lines } for sent and paid invoices. Why: docs/customers.md.
  ownerOf(id) {   // the live customer an id now stands for
    if (!id || this.getCustomer(id)) return id;
    const c = _cache.customers.find(x => !x.deletedAt && Array.isArray(x.mergedFrom) && x.mergedFrom.includes(id));
    return c ? c.id : id;
  },
  mergedIds() { return _cache.customers.filter(c => !c.deletedAt && Array.isArray(c.mergedFrom)).flatMap(c => c.mergedFrom); },
  listMerges() {
    return _cache.customers.filter(c => c.deletedAt && c.mergedInto && c.merge)
      .map(c => ({ id: c.id, into: c.mergedInto, at: c.deletedAt, name: c.merge.name, address: c.merge.address, intoLive: !!this.getCustomer(c.mergedInto) }))
      .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  },
  // snap: from mergeSnapshot(), for doing many in one go; kept current as they move.
  async _allOf(customerId, snap) {
    if (snap) return snap.map(list => list.filter(x => x.customerId === customerId));
    const got = await Promise.all([notesCol(), jobsCol(), invoicesCol()].map(c => getDocs(query(c, where('customerId', '==', customerId)))));
    return this._fromServer(got);
  },
  _fromServer(got) {
    if (got.some(s => s.metadata && s.metadata.fromCache)) { const e = new Error('offline'); e.code = 'app/offline'; throw e; }
    return got.map(s => s.docs.map(d => ({ ...d.data(), id: d.id })));
  },
  async mergeSnapshot() { return this._fromServer(await Promise.all([notesCol(), jobsCol(), invoicesCol()].map(c => getDocs(c)))); },
  mergeRedraw() { emit(); },   // after many done with quiet
  // Many merges at once put their writes in a queue ([ref, data, whole]), sent in batches: every write
  // on its own would make each open list redraw, thousands of times. Send before letting anything else
  // run, or a listener could put back what isn't sent yet. Returns how many didn't save.
  async flushMerges(queue) {
    const all = queue.splice(0), ops = [];
    for (let i = 0; i < all.length; i += 400) {
      const b = writeBatch(db), part = all.slice(i, i + 400);
      part.forEach(([ref, data, whole]) => (whole ? b.set(ref, data) : b.update(ref, data)));
      ops.push(tracked(b.commit()).then(() => 0, (e) => { console.warn('merge batch', e); return part.length; }));
    }
    return (await Promise.all(ops)).reduce((t, n) => t + n, 0);
  },
  // Two main notes are the same copy when they match word for word, capitals and spacing aside.
  copyKey(body) { return String(body || '').toLowerCase().replace(/\s+/g, ' ').trim(); },
  // [{ id, patch }] for one collection; patch values of undefined are removed.
  _patchAll(key, col, list, ops, snap, queue) {
    const at = new Map(_cache[key].map((x, i) => [x.id, i]));
    list.forEach(({ id, patch }) => {
      const i = at.get(id), send = {};
      Object.entries(patch).forEach(([k, v]) => { send[k] = v === undefined ? deleteField() : v; });
      if (i !== undefined) {
        const next = { ..._cache[key][i], ...patch };
        Object.keys(patch).forEach(k => { if (patch[k] === undefined) delete next[k]; });
        _cache[key][i] = next;
      }
      if (queue) queue.push([doc(col, id), send, false]); else ops.push(tracked(updateDoc(doc(col, id), send)));
    });
    if (snap) {
      const to = new Map(list.map(x => [x.id, x.patch])), k = ['notes', 'jobs', 'invoices'].indexOf(key);
      snap[k] = snap[k].map(x => (to.has(x.id) ? { ...x, ...to.get(x.id) } : x));
    }
  },
  // persistSettings merges maps, which can add or change an entry but never remove one.
  // This writes one entry whole; no value removes it.
  _setSettingKey(key, id, ops, value) { ops.push(tracked(updateDoc(privateSettingsDoc(), { [`${key}.${id}`]: value || deleteField() }))); },
  // A linked account's copies follow the jobs and invoices to whoever they are filed under now.
  _restampCustomer(jobs, invoices, ops) {
    jobs.forEach(({ was, now }) => syncCustJob(now.id, now, was));
    invoices.filter(i => i.custCopy).forEach(i => ops.push(tracked(updateDoc(doc(custInvoicesCol(), i.id), { customerUids: this.customerUidsFor(i.customerId) }))));
  },
  async mergeCustomers(keepId, goneId, { fixed = {}, unsent = [], name = '', address = '', sameCopy = false, covered = false, fill = '', seen = null, snap = null, quiet = false, queue = null } = {}) {
    if (_role !== 'admin' || keepId === goneId) return { ok: false };
    const links = { ...(_cache.settings.customerLinks || {}) };
    if (links[keepId] && links[goneId] && links[keepId] !== links[goneId]) return { ok: false, code: 'accounts' };
    const moveLink = !links[keepId] && links[goneId];
    const [allNotes, jobs, invoices] = await this._allOf(goneId, snap);
    const [, keepJobs, keepInvs] = moveLink ? await this._allOf(keepId, snap) : [[], [], []];
    const keep = this.getCustomer(keepId), gone = this.getCustomer(goneId);
    if (!keep || !gone) return { ok: false };
    const keepName = this.getCustomerNameSnapshot(keepId);
    // An exact copy's main note, or one with nothing but the same name, adds nothing, so it is binned with its customer instead of moved —
    // unless it is shared with someone the kept one isn't. covered: the app compared them, and the kept
    // one's main note has all of it — or will, once `fill`, its new text, is written.
    const keepMain = this.getDefaultNoteForCustomer(keepId), shared = new Set((keepMain && keepMain.assignedTo) || []);
    // seen: both main notes as they were compared. Either one edited since: compare no further, keep both texts.
    const goneMain = allNotes.find(n => n.isDefault && !n.deletedAt);
    if (seen && (((keepMain && keepMain.body) || '') !== seen[0] || ((goneMain && goneMain.body) || '') !== seen[1])) { covered = false; fill = ''; }
    const binned = sameCopy || covered ? allNotes.find(n => n.isDefault && !n.deletedAt && keepMain && (covered || [keepMain.body, keepName].some(b => this.copyKey(n.body) === this.copyKey(b))) && (n.assignedTo || []).every(u => shared.has(u))) : null;
    const notes = allNotes.filter(n => n !== binned);
    const now = nowIso(), ops = [];
    const filled = fill && keepMain && fill !== keepMain.body ? { id: keepMain.id, was: keepMain.body || '', now: fill, mark: keepMain.mergeFill || '' } : null;
    if (filled) _cache.notes = _cache.notes.map(n => (n.id === filled.id ? { ...n, body: fill, mergeFill: now } : n));   // first, so the phones below are the new ones
    const phones = _jobPhonesFor ? _jobPhonesFor(keepId) : [], gonePhones = _jobPhonesFor ? _jobPhonesFor(goneId) : [];
    const hours = { ...(_cache.settings.customerHours || {}) }, h0 = hours[keepId] || null, hg = hours[goneId] || null;
    // The account's own "can see hours" goes with it; the job started is the earlier of the two.
    const h1 = { ...(h0 || {}), ...(moveLink || !h0 ? hg || {} : {}) };
    const started = [h0 && h0.started, hg && hg.started].filter(Boolean).sort()[0];
    if (started) h1.started = started;
    const from = Array.isArray(gone.mergedFrom) ? gone.mergedFrom : [];
    const merge = {
      name, address, by: _userEmail || '',
      // null = the record had no such field, so an undo takes it away again
      notes: notes.map(n => ({ id: n.id, cn: n.customerName === undefined ? null : n.customerName, ...(n.isDefault ? { main: true } : {}) })),
      jobs: jobs.map(j => ({ id: j.id, ...(j.customerName !== name ? { cn: j.customerName === undefined ? null : j.customerName } : {}), ...(canon(j.customerPhones) !== canon(gonePhones) ? { ph: j.customerPhones === undefined ? null : j.customerPhones } : {}) })),
      invoices: invoices.map(i => ({ id: i.id, cn: i.customerName === undefined ? null : i.customerName })),
      ...(binned ? { binned: binned.id } : {}),
      ...(filled ? { filled } : {}),
      from, link: moveLink || '', hoursWas: h0, hoursNow: canon(h1) === canon(h0 || {}) ? null : h1,
    };
    const goneNext = { ...gone, deletedAt: now, mergedInto: keepId, merge };
    const keepNext = { ...keep, mergedFrom: [...new Set([...(keep.mergedFrom || []), goneId, ...from])] };
    const b = queue ? null : writeBatch(db);
    [[goneId, goneNext], [keepId, keepNext]].forEach(([id, c]) => { if (queue) queue.push([doc(customersCol(), id), stripId(c), true]); else b.set(doc(customersCol(), id), stripId(c)); });
    _cache.customers = _cache.customers.map(c => (c.id === goneId ? goneNext : c.id === keepId ? keepNext : c));
    if (b) ops.push(tracked(b.commit()));
    this._patchAll('notes', notesCol(), notes.map(n => ({ id: n.id, patch: { customerId: keepId, customerName: keepName, isDefault: false } })), ops, snap, queue);
    // mergeFill tells every device this new text came from a merge, not typing (see custBodies in app.js).
    if (filled) this._patchAll('notes', notesCol(), [{ id: filled.id, patch: { body: fill, mergeFill: now } }], ops, snap, queue);
    if (binned) this._patchAll('notes', notesCol(), [{ id: binned.id, patch: { deletedAt: now, trashedWith: goneId } }], ops, snap, queue);
    if (moveLink) { links[keepId] = links[goneId]; delete links[goneId]; _cache.settings = { ..._cache.settings, customerLinks: links }; }
    if (merge.hoursNow) _cache.settings = { ..._cache.settings, customerHours: { ...hours, [keepId]: h1 } };
    if (moveLink || merge.hoursNow) persistSettings('mergeCustomers');
    if (moveLink) this._setSettingKey('customerLinks', goneId, ops);
    const uids = this.customerUidsFor(keepId);
    const jobPatch = { customerId: keepId, customerName: keepName, customerPhones: phones, customerUids: uids };
    this._patchAll('jobs', jobsCol(), jobs.map(j => ({ id: j.id, patch: jobPatch })), ops, snap, queue);
    if (moveLink) this._patchAll('jobs', jobsCol(), keepJobs.map(j => ({ id: j.id, patch: { customerUids: uids } })), ops, snap, queue);
    const editable = new Set(unsent);
    const invPatch = (i) => ({ customerId: keepId, ...(editable.has(i.id) ? { customerName: keepName } : {}), ...(fixed[i.id] ? { billToFixed: fixed[i.id] } : {}) });
    this._patchAll('invoices', invoicesCol(), invoices.map(i => ({ id: i.id, patch: invPatch(i) })), ops, snap, queue);
    this._restampCustomer([...jobs.map(j => ({ was: j, now: { ...j, ...jobPatch } })), ...keepJobs.map(j => ({ was: j, now: { ...j, customerUids: uids } }))],
      [...invoices.map(i => ({ ...i, customerId: keepId })), ...keepInvs], ops);
    if (moveLink) this.syncCustAccess({}, keepId);
    if (!quiet) emit();
    return { ok: true, notes: notes.length, jobs: jobs.length, invoices: invoices.length, failed: Promise.allSettled(ops).then(r => r.filter(x => x.status === 'rejected').length) };
  },
  // Puts back exactly what the merge moved, unless it has been filed elsewhere or deleted since.
  // Anything added after the merge stays with the customer that was kept.
  async unmergeCustomer(goneId, { snap = null, quiet = false, queue = null } = {}) {
    const gone = _cache.customers.find(c => c.id === goneId);
    if (_role !== 'admin' || !gone || !gone.merge) return { ok: false };
    const keepId = gone.mergedInto, m = gone.merge, keep = this.getCustomer(keepId);
    if (!keep) return { ok: false, code: 'chain' };
    const [notes, jobs, invoices] = await this._allOf(keepId, snap);
    const orNone = (v) => (v === null ? undefined : v);
    const ops = [], back = (list, recs) => { const have = new Map(list.map(x => [x.id, x])); return recs.filter(r => have.has(r.id)).map(r => ({ r, was: have.get(r.id) })); };
    const { deletedAt: _d, mergedInto: _i, merge: _m, ...goneNext } = gone;
    const drop = new Set([goneId, ...(m.from || [])]);
    const keepNext = { ...keep, mergedFrom: (keep.mergedFrom || []).filter(x => !drop.has(x)) };
    if (!keepNext.mergedFrom.length) delete keepNext.mergedFrom;
    const b = queue ? null : writeBatch(db);
    [[goneId, goneNext], [keepId, keepNext]].forEach(([id, c]) => { if (queue) queue.push([doc(customersCol(), id), stripId(c), true]); else b.set(doc(customersCol(), id), stripId(c)); });
    _cache.customers = _cache.customers.map(c => (c.id === goneId ? goneNext : c.id === keepId ? keepNext : c));
    if (b) ops.push(tracked(b.commit()));
    this._patchAll('notes', notesCol(), back(notes, m.notes).map(({ r, was }) => ({ id: r.id, patch: {
      customerId: goneId, customerName: orNone(r.cn), isDefault: !!r.main, ...(r.main && was.deletedAt ? { deletedAt: undefined, trashedWith: undefined } : {}) } })), ops, snap, queue);
    const main = m.filled && _cache.notes.find(n => n.id === m.filled.id);
    if (main && main.body === m.filled.now) this._patchAll('notes', notesCol(), [{ id: main.id, patch: { body: m.filled.was, mergeFill: m.filled.mark || undefined } }], ops, snap, queue);   // edited since: left as it is
    if (m.binned && _cache.notes.some(n => n.id === m.binned)) this._patchAll('notes', notesCol(), [{ id: m.binned, patch: { deletedAt: undefined, trashedWith: undefined } }], ops, snap, queue);
    const links = { ...(_cache.settings.customerLinks || {}) }, hours = { ...(_cache.settings.customerHours || {}) };
    const moveLink = !!m.link && links[keepId] === m.link;
    if (moveLink) { delete links[keepId]; links[goneId] = m.link; _cache.settings = { ..._cache.settings, customerLinks: links }; }
    const hoursBack = !!m.hoursNow && canon(hours[keepId]) === canon(m.hoursNow);
    if (hoursBack) { if (m.hoursWas) hours[keepId] = m.hoursWas; else delete hours[keepId]; _cache.settings = { ..._cache.settings, customerHours: hours }; }
    if (moveLink || hoursBack) persistSettings('unmergeCustomer');
    if (moveLink) this._setSettingKey('customerLinks', keepId, ops);
    if (hoursBack) this._setSettingKey('customerHours', keepId, ops, m.hoursWas);
    const uids = this.customerUidsFor(goneId), keepUids = this.customerUidsFor(keepId);
    const phones = _jobPhonesFor ? _jobPhonesFor(goneId) : [];
    const jb = back(jobs, m.jobs).map(({ r, was }) => ({ was, patch: { customerId: goneId, customerName: r.cn !== undefined ? orNone(r.cn) : m.name, customerPhones: r.ph !== undefined ? orNone(r.ph) : phones, customerUids: uids } }));
    this._patchAll('jobs', jobsCol(), jb.map(x => ({ id: x.was.id, patch: x.patch })), ops, snap, queue);
    const moved = new Set(jb.map(x => x.was.id)), rest = moveLink ? jobs.filter(j => !moved.has(j.id)) : [];
    this._patchAll('jobs', jobsCol(), rest.map(j => ({ id: j.id, patch: { customerUids: keepUids } })), ops, snap, queue);
    const ib = back(invoices, m.invoices);
    this._patchAll('invoices', invoicesCol(), ib.map(({ r, was }) => ({ id: r.id, patch: { customerId: goneId, customerName: orNone(r.cn), ...(was.billToFixed ? { billToFixed: undefined } : {}) } })), ops, snap, queue);
    const ids = new Set(ib.map(x => x.r.id));
    this._restampCustomer([...jb.map(x => ({ was: x.was, now: { ...x.was, ...x.patch } })), ...rest.map(j => ({ was: j, now: { ...j, customerUids: keepUids } }))],
      invoices.map(i => (ids.has(i.id) ? { ...i, customerId: goneId } : i)), ops);
    if (moveLink) this.syncCustAccess({}, goneId);
    if (!quiet) emit();
    return { ok: true, into: keepId, folderGiven: !!m.folderGiven, failed: Promise.allSettled(ops).then(r => r.filter(x => x.status === 'rejected').length) };
  },
  // The kept customer had no Mac mini folder and took this one's, so an undo takes it away again.
  noteMergeFolder(goneId) {
    const i = _cache.customers.findIndex(c => c.id === goneId && c.merge);
    if (i === -1 || _role !== 'admin') return;
    _cache.customers[i] = { ..._cache.customers[i], merge: { ..._cache.customers[i].merge, folderGiven: true } };
    tracked(updateDoc(doc(customersCol(), goneId), { 'merge.folderGiven': true })).catch(err => console.warn('noteMergeFolder', err));
  },

  // ---------- Trash ----------
  TRASH_DAYS: 30,
  listTrash() {
    const notes = _cache.notes.filter(n => n.deletedAt);
    const customers = _cache.customers.filter(c => c.deletedAt && !c.mergedInto);   // merged ones: Settings › Merge customers
    // A customer and the notes deleted with them show as ONE entry
    const grouped = customers.map(c => ({
      kind: 'customer', id: c.id, deletedAt: c.deletedAt,
      name: (() => {
        const def = _cache.notes.find(n => n.customerId === c.id && n.isDefault);
        const title = def ? (def.body || '').split('\n')[0].trim() : '';
        return title || 'Unnamed customer';
      })(),
      noteCount: notes.filter(n => n.trashedWith === c.id).length,
    }));
    const loose = notes.filter(n => !n.trashedWith).map(n => ({
      kind: 'note', id: n.id, deletedAt: n.deletedAt,
      name: (n.body || '').split('\n')[0].trim() || 'Untitled note',
    }));
    return [...grouped, ...loose].sort((a, b) =>
      new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime());
  },
  async restoreFromTrash(kind, id) {
    if (kind === 'customer') {
      const ci = _cache.customers.findIndex(c => c.id === id);
      if (ci !== -1) {
        const c = { ..._cache.customers[ci] };
        delete c.deletedAt;
        _cache.customers[ci] = c;
        tracked(setDoc(doc(customersCol(), id), stripId(c))).catch(err => console.warn("restore.customer", err));
      }
      _cache.notes.forEach((n, idx) => {
        if (n.trashedWith === id) {
          const nn = { ...n };
          delete nn.deletedAt; delete nn.trashedWith;
          _cache.notes[idx] = nn;
          tracked(setDoc(doc(notesCol(), n.id), stripId(nn))).catch(err => console.warn("restore.note", err));
        }
      });
    } else {
      const i = _cache.notes.findIndex(n => n.id === id);
      if (i !== -1) {
        const nn = { ..._cache.notes[i] };
        delete nn.deletedAt; delete nn.trashedWith;
        _cache.notes[i] = nn;
        tracked(setDoc(doc(notesCol(), id), stripId(nn))).catch(err => console.warn("restore.note", err));
      }
    }
    emit();
  },
  async purgeFromTrash(kind, id) {
    if (kind === 'customer') {
      const noteIds = _cache.notes.filter(n => n.trashedWith === id).map(n => n.id);
      _cache.customers = _cache.customers.filter(c => c.id !== id);
      _cache.notes = _cache.notes.filter(n => n.trashedWith !== id);
      emit();
      tracked(deleteDoc(doc(customersCol(), id))).catch(err => console.warn("purge.customer", err));
      for (const nid of noteIds) tracked(deleteDoc(doc(notesCol(), nid))).catch(err => console.warn("purge.note", err));
    } else {
      _cache.notes = _cache.notes.filter(n => n.id !== id);
      emit();
      tracked(deleteDoc(doc(notesCol(), id))).catch(err => console.warn("purge.note", err));
    }
  },
  // Hard-delete anything binned more than TRASH_DAYS ago (admin sign-in sweep)
  purgeExpiredTrash() {
    if (_role !== 'admin') return 0;
    const cutoff = Date.now() - this.TRASH_DAYS * 24 * 60 * 60 * 1000;
    let purged = 0;
    const expired = (d) => d && new Date(d).getTime() < cutoff;
    _cache.customers.filter(c => expired(c.deletedAt)).forEach(c => { this.purgeFromTrash('customer', c.id); purged++; });
    _cache.notes.filter(n => expired(n.deletedAt) && !n.trashedWith).forEach(n => { this.purgeFromTrash('note', n.id); purged++; });
    return purged;
  },

  // ---------- Price table ----------
  // Rows = items (one doc each), columns = vendors (in the config doc).
  // A cell is an ARRAY of entries { price, date, avail, added }; the grid shows
  // the newest by date, the history sheet shows them all.
  // avail: 'yes' | 'no' | 'soon' (2–3 days) | 'later' (>3 days)
  getPriceConfig() {
    const c = _cache.priceConfig || {};
    return { vendors: Array.isArray(c.vendors) ? c.vendors : [], sharedWith: Array.isArray(c.sharedWith) ? c.sharedWith : [] };
  },
  listPriceItems() {
    return _cache.priceItems.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  },
  // Admins always; employees when the table is shared with them.
  canEditPriceTable() {
    const r = pvRole();
    if (r === 'admin') return true;
    if (r === 'employee') return this.getPriceConfig().sharedWith.includes(pvPerson() || _uid);
    return false;
  },
  canViewPriceTable() {
    const r = pvRole();
    return r === 'admin' || r === 'bookkeeper' || this.canEditPriceTable();
  },
  // Newest entry in a cell, by date then insertion time
  latestPriceEntry(item, vendorId) {
    const arr = (item && item.cells && item.cells[vendorId]) || [];
    if (!arr.length) return null;
    return arr.slice().sort((a, b) => {
      const d = String(b.date || '').localeCompare(String(a.date || ''));
      if (d !== 0) return d;
      return String(b.added || '').localeCompare(String(a.added || ''));
    })[0];
  },
  priceHistory(item, vendorId) {
    const arr = (item && item.cells && item.cells[vendorId]) || [];
    return arr.slice().sort((a, b) => {
      const d = String(b.date || '').localeCompare(String(a.date || ''));
      if (d !== 0) return d;
      return String(b.added || '').localeCompare(String(a.added || ''));
    });
  },

  async savePriceConfig(next) {
    _cache.priceConfig = { vendors: [], sharedWith: [], ..._cache.priceConfig, ...next };
    emit();
    await setDoc(priceConfigDoc(), _cache.priceConfig, { merge: true })
      .catch(err => console.warn("savePriceConfig", err));
  },
  async addPriceVendor(name) {
    const n = (name || '').trim();
    if (!n) return null;
    const cfg = this.getPriceConfig();
    const vendor = { id: uid(), name: n, order: cfg.vendors.length };
    await this.savePriceConfig({ vendors: [...cfg.vendors, vendor] });
    return vendor;
  },
  // Name and phone together (v2026.11.28-1224). An empty name keeps the old one.
  async updatePriceVendor(vendorId, { name, phone } = {}) {
    const cfg = this.getPriceConfig();
    await this.savePriceConfig({ vendors: cfg.vendors.map(v => v.id !== vendorId ? v : {
      ...v,
      name: (name || '').trim() || v.name,
      phone: (phone || '').trim(),
    }) });
  },
  async renamePriceVendor(vendorId, name) {
    const cfg = this.getPriceConfig();
    await this.savePriceConfig({ vendors: cfg.vendors.map(v => v.id === vendorId ? { ...v, name: (name || '').trim() || v.name } : v) });
  },
  async removePriceVendor(vendorId) {
    const cfg = this.getPriceConfig();
    await this.savePriceConfig({ vendors: cfg.vendors.filter(v => v.id !== vendorId) });
    // Drop that column's data from every row
    for (const item of _cache.priceItems) {
      if (item.cells && item.cells[vendorId]) {
        const cells = { ...item.cells };
        delete cells[vendorId];
        await this.savePriceItem(item.id, { cells });
      }
    }
  },
  async addPriceItem(name) {
    const n = (name || '').trim();
    if (!n) return null;
    const id = uid();
    const now = nowIso();
    // TOP, not bottom: a row you just added is the one you are about to type
    // into, and on a long table the bottom is a scroll away. Orders are plain
    // numbers with fractional midpoints already (see movePriceItem), so one
    // below the current lowest needs no renumbering of anything else.
    const lowest = _cache.priceItems.reduce((m, i) => Math.min(m, i.order ?? 0), 0);
    const item = { id, name: n, order: lowest - 1, cells: {}, created: now, updated: now };
    _cache.priceItems.push(item);
    emit();
    await setDoc(doc(priceItemsCol(), id), stripId(item)).catch(err => console.warn("addPriceItem", err));
    return item;
  },
  // Several rows' order at once (v2026.11.22-0950): ONE redraw and one batched write, so
  // Move to top/bottom lands in a single step instead of shuffling row by row.
  async setPriceItemOrders(orders) {   // { [itemId]: order }
    const now = nowIso();
    const batch = writeBatch(db);
    let n = 0;
    _cache.priceItems = _cache.priceItems.map(it => {
      if (!(it.id in orders)) return it;
      const next = { ...it, order: orders[it.id], updated: now };
      batch.set(doc(priceItemsCol(), it.id), stripId(next));
      n++;
      return next;
    });
    if (!n) return;
    emit();
    await tracked(batch.commit()).catch(err => console.warn('setPriceItemOrders', err));
  },
  async savePriceItem(itemId, patch) {
    const i = _cache.priceItems.findIndex(n => n.id === itemId);
    if (i === -1) return null;
    const next = { ..._cache.priceItems[i], ...patch, updated: nowIso() };
    _cache.priceItems[i] = next;
    emit();
    await setDoc(doc(priceItemsCol(), itemId), stripId(next)).catch(err => console.warn("savePriceItem", err));
    return next;
  },
  // Drop `itemId` immediately before `beforeItemId` (null = drop at the end).
  // Uses a midpoint order so a drag costs ONE document write instead of
  // renumbering every row it passed. Orders are plain numbers, so fractions
  // are free — but they halve each time, so renormalize when the gap gets too
  // small to split reliably.
  async reorderPriceItem(itemId, beforeItemId) {
    if (itemId === beforeItemId) return null;
    let items = this.listPriceItems();
    const moving = items.find(i => i.id === itemId);
    if (!moving) return null;
    const place = async () => {
      const rest = items.filter(i => i.id !== itemId);
      const at = beforeItemId ? rest.findIndex(i => i.id === beforeItemId) : rest.length;
      if (beforeItemId && at === -1) return null;
      const prev = at > 0 ? (rest[at - 1].order ?? 0) : null;
      const next = at < rest.length ? (rest[at].order ?? 0) : null;
      let order;
      if (prev == null && next == null) order = 0;
      else if (prev == null) order = next - 1;
      else if (next == null) order = prev + 1;
      else {
        if (next - prev < 1e-6) return false;      // out of room — renormalize
        order = (prev + next) / 2;
      }
      return this.savePriceItem(itemId, { order });
    };
    const done = await place();
    if (done !== false) return done;
    for (let i = 0; i < items.length; i++) {
      if ((items[i].order ?? 0) !== i) await this.savePriceItem(items[i].id, { order: i });
    }
    items = this.listPriceItems();
    return place();
  },
  async removePriceItem(itemId) {
    _cache.priceItems = _cache.priceItems.filter(n => n.id !== itemId);
    emit();
    await deleteDoc(doc(priceItemsCol(), itemId)).catch(err => console.warn("removePriceItem", err));
  },
  // Add one price entry to a cell. price may be null/'' — "not available" often
  // has no figure attached.
  async addPriceEntry(itemId, vendorId, { price, date, avail }) {
    const item = _cache.priceItems.find(n => n.id === itemId);
    if (!item) return null;
    const entry = {
      price: (price === '' || price == null) ? null : Number(price),
      date: date || nowIso().slice(0, 10),
      avail: ['yes', 'no', 'soon', 'later'].includes(avail) ? avail : 'yes',
      added: nowIso(),
    };
    const cells = { ...(item.cells || {}) };
    cells[vendorId] = [...(cells[vendorId] || []), entry];
    await this.savePriceItem(itemId, { cells });
    return entry;
  },
  // ---- Undo for price deletes (v2026.10.03-1909) — see "Don't stop the workflow" in
  // CLAUDE.md. Each puts back EXACTLY what was removed (same ids, same
  // `added` stamps), so history, sorting and later deletes all line up.
  async restorePriceItem(item) {
    if (!item || _cache.priceItems.some(i => i.id === item.id)) return;
    const copy = JSON.parse(JSON.stringify(item));
    _cache.priceItems.push(copy);
    emit();
    await setDoc(doc(priceItemsCol(), copy.id), stripId(copy)).catch(err => console.warn("restorePriceItem", err));
  },
  // cellsByItem: { itemId: [entries] } — that column's data as it was.
  async restorePriceVendor(vendor, cellsByItem) {
    const cfg = this.getPriceConfig();
    if (!vendor || cfg.vendors.some(v => v.id === vendor.id)) return;
    const vendors = [...cfg.vendors, { ...vendor }].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    await this.savePriceConfig({ vendors });
    for (const [itemId, entries] of Object.entries(cellsByItem || {})) {
      const item = _cache.priceItems.find(i => i.id === itemId);
      if (!item || !Array.isArray(entries) || !entries.length) continue;
      await this.savePriceItem(itemId, { cells: { ...(item.cells || {}), [vendor.id]: JSON.parse(JSON.stringify(entries)) } });
    }
  },
  async restorePriceEntry(itemId, vendorId, entry) {
    const item = _cache.priceItems.find(n => n.id === itemId);
    if (!item || !entry) return;
    const cur = (item.cells && item.cells[vendorId]) || [];
    if (cur.some(e => e.added === entry.added)) return;
    await this.savePriceItem(itemId, { cells: { ...(item.cells || {}), [vendorId]: [...cur, { ...entry }] } });
  },
  async removePriceEntry(itemId, vendorId, added) {
    const item = _cache.priceItems.find(n => n.id === itemId);
    if (!item || !item.cells || !item.cells[vendorId]) return;
    const cells = { ...item.cells };
    cells[vendorId] = cells[vendorId].filter(e => e.added !== added);
    await this.savePriceItem(itemId, { cells });
  },

  // ---------- Calendar jobs ----------
  // Jobs are scheduled by Time Logger NAME (what you type and what the grid
  // shows). employeeUids is derived from the optional name→account links in
  // settings: rules and the employee's own query work on uids, because a name
  // string means nothing to the server. A name with no linked account still
  // schedules fine — that person just can't see their schedule in the app.
  // Pull one older month, once. Old jobs essentially never change, so they get
  // a one-off read rather than a live subscription — that's what keeps the
  // cost linear as you scroll back. Trade-off: a history month edited on
  // another device won't update live here until a reload.
  async ensureJobMonth(dateStr) {
    if (!_orgId || _role === 'customer') return;
    if (_role !== 'admin' && _role !== 'bookkeeper') return;   // employee query is unbounded already
    const key = String(dateStr || '').slice(0, 7);             // YYYY-MM
    if (!/^\d{4}-\d{2}$/.test(key)) return;
    if (_fetchedMonths.has(key)) return;
    // Inside the live window? The listener already has it.
    const [y, m] = key.split('-').map(Number);
    const from = `${key}-01`;
    const to = ymdOf(new Date(y, m, 0));
    if (from >= _hotFrom && to <= _hotTo) return;
    _fetchedMonths.add(key);                                   // claim it before awaiting
    try {
      const snap = await getDocs(query(jobsCol(), where('date', '>=', from), where('date', '<=', to)));
      const docs = snap.docs.map(d => ({ ...d.data(), id: d.id }));
      const have = new Set(_cache.jobs.map(j => j.id));
      const added = docs.filter(d => !have.has(d.id));
      if (added.length) { _cache.jobs = _cache.jobs.concat(added); emit(); }
    } catch (err) {
      _fetchedMonths.delete(key);                              // let it retry
      console.warn('ensureJobMonth', err);
    }
  },
  // Every job for ONE customer, whatever its age (v2026.10.03-2017) — for Customer ⋯ →
  // See hours, which needs the oldest hours ever recorded. One equality query,
  // merged into the cache like ensureJobMonth, so no month-by-month cap applies.
  async fetchCustomerJobs(customerId) {
    if (!_orgId || !customerId) return;
    if (_role !== 'admin' && _role !== 'bookkeeper') return;
    try {
      const snap = await getDocs(query(jobsCol(), where('customerId', '==', customerId)));
      const have = new Set(_cache.jobs.map(j => j.id));
      const added = snap.docs.map(d => ({ ...d.data(), id: d.id })).filter(d => !have.has(d.id));
      if (added.length) { _cache.jobs = _cache.jobs.concat(added); emit(); }
    } catch (err) { console.warn('fetchCustomerJobs', err); }
  },
  // Every job's customer and address, any age, for matching Mac mini folders and counting jobs in
  // Merge customers. One read of all the
  // jobs, so app.js asks once per session, on a button; nothing goes into the cache.
  async allJobAddresses() {
    if (!_orgId || _role !== 'admin') return [];
    const snap = await getDocs(jobsCol());
    const list = snap.docs.map(d => d.data()).filter(j => !j.deletedAt && j.customerId).map(j => ({ customerId: j.customerId, address: j.address || '' }));
    list.whole = !(snap.metadata && snap.metadata.fromCache);   // false: only the jobs this device happens to hold
    return list;
  },
  listJobs() {
    const live = _cache.jobs.filter(j => !j.deletedAt).map(empMerged);   // employees' hours count (v2026.12.19-1046)
    const v = pv();
    if (!v) return live;
    // Previewing (v2026.11.27-0333): an employee sees the jobs they're on; a customer sees
    // the customer-safe copies of theirs, as the server gives them.
    if (v.role === 'employee' && v.uid) return live.filter(j => Array.isArray(j.employeeUids) && j.employeeUids.includes(v.uid));
    if (v.role === 'customer') {
      return live
        .filter(j => v.uid ? (Array.isArray(j.customerUids) && j.customerUids.includes(v.uid))
          : v.cid ? j.customerId === v.cid   // no account yet: their jobs as they'd see them (v2026.12.16-0251)
          : (Array.isArray(j.customerUids) && j.customerUids.length))
        // No account yet (v2026.12.16-0331): the safe copy is only made for jobs linked to an account,
        // so it dropped every one of theirs — make it as if they had one.
        .map(j => {
          const src = !v.uid && v.cid && !(Array.isArray(j.customerUids) && j.customerUids.length) ? { ...j, customerUids: ['(preview)'] } : j;
          const c = custSafeCopy(src);
          return c ? { ...c, id: j.id } : null;
        })
        .filter(Boolean);
    }
    return live;
  },
  // ---- customer-safe copies & access (v2026.10.03-2042) ----
  // Rebuild every custJobs doc from the jobs on the server: writes a copy for
  // each job with a linked customer, deletes copies that no longer belong.
  // Run after relinking, a restore, a rename sweep, a hours-visibility change,
  // and once per company as the first backfill.
  // customerId: rebuild only that customer's copies (v2026.10.12). Copies that
  // already match are left alone, so a rebuild costs writes only for what changed.
  async resyncCustJobs(customerId = null) {
    if (_role !== 'admin') return { written: 0, removed: 0, failed: 1 };
    try {
      const jq = customerId ? query(jobsCol(), where('customerId', '==', customerId)) : jobsCol();
      const cq = customerId ? query(custJobsCol(), where('customerId', '==', customerId)) : custJobsCol();
      const [jSnap, cSnap] = await Promise.all([getDocs(jq), getDocs(cq)]);
      const have = new Map(cSnap.docs.map(d => [d.id, d.data()]));
      const sameCopy = (a, b) => {
        if (!a) return false;
        const { updated: _ua, ...ra } = a;
        const { updated: _ub, ...rb } = b;
        return canon(ra) === canon(rb);
      };
      const want = new Set();
      const ops = [];
      let written = 0;
      for (const d of jSnap.docs) {
        const copy = custSafeCopy({ ...d.data(), id: d.id });
        if (!copy) continue;
        want.add(d.id);
        if (sameCopy(have.get(d.id), copy)) continue;
        ops.push(tracked(setDoc(doc(custJobsCol(), d.id), copy)));
        written++;
      }
      let removed = 0;
      for (const d of cSnap.docs) {
        if (want.has(d.id)) continue;
        ops.push(tracked(deleteDoc(doc(custJobsCol(), d.id))));
        removed++;
      }
      // Awaited, so a backfill only counts as done when every write landed —
      // e.g. not when the new rules haven't been deployed yet.
      const res = await Promise.allSettled(ops);
      const failed = res.filter(r => r.status === 'rejected').length;
      if (failed) console.warn('resyncCustJobs: writes failed', failed);
      return { written, removed, failed };
    } catch (err) {
      console.warn('resyncCustJobs', err);
      return { written: 0, removed: 0, failed: 1 };
    }
  },
  // custAccess/{uid} mirrors each linked customer's flags so their own account
  // can read them; unlinked accounts lose theirs. prevLinks: links before the change.
  // onlyCustomerId: refresh just that customer's flags (v2026.10.12).
  async syncCustAccess(prevLinks = {}, onlyCustomerId = null) {
    if (_role !== 'admin') return;
    const links = _cache.settings.customerLinks || {};
    const live = new Set();
    for (const [cid, u] of Object.entries(links)) {
      if (!u) continue;
      live.add(u);
      if (onlyCustomerId && cid !== onlyCustomerId) continue;
      const h = custHoursFor(cid);
      tracked(setDoc(custAccessDoc(u), { customerId: cid, canSeeHours: !!h.canSee, started: h.started || '' }))
        .catch(err => console.warn('custAccess.set', err));
    }
    for (const u of Object.values(prevLinks || {})) {
      if (u && !live.has(u)) tracked(deleteDoc(custAccessDoc(u))).catch(err => console.warn('custAccess.del', err));
    }
  },
  getCustomerHours(customerId) { return { ...custHoursFor(customerId) }; },
  // patch: { canSee?, started? }. Visibility changes rebuild the copies, since
  // the hours are either in them or not.
  async setCustomerHours(customerId, patch) {
    if (_role !== 'admin' || !customerId) return;
    const all = { ...((_cache.settings && _cache.settings.customerHours) || {}) };
    const before = all[customerId] || {};
    const next = { ...before, ...patch };
    if (!next.started) delete next.started;
    all[customerId] = next;
    await this.setSetting('customerHours', all);
    await this.syncCustAccess({}, customerId);
    if (!!before.canSee !== !!next.canSee) await this.resyncCustJobs(customerId);
  },
  // A customer's own flags (their account only).
  getMyCustAccess() {
    const v = pv();
    if (v) {
      // Previewing a customer (v2026.11.27-0333): the flags their own custAccess doc would hold.
      if (v.role !== 'customer' || (!v.uid && !v.cid)) return {};
      const links = _cache.settings.customerLinks || {};
      const cid = v.cid || Object.keys(links).find(k => links[k] === v.uid);
      if (!cid) return {};
      const h = custHoursFor(cid);
      return { customerId: cid, canSeeHours: !!h.canSee, started: h.started || '' };
    }
    return { ...(_cache.custAccess || {}) };
  },

  // Who you're most likely to be booking next. Ranked by how many jobs you
  // scheduled for them inside the window, then by how recently — a customer you
  // book every week should outrank a one-off from yesterday. The window is
  // measured on `updated` (when you did the scheduling), not on the job's date,
  // so booking next month's work today still counts as activity today.
  recentJobCustomerIds(limit = 5, windowDays = 30) {
    const cutoff = Date.now() - windowDays * 86400000;
    const alive = new Set(this.liveCustomers().map(c => c.id));
    const stats = new Map();
    for (const j of this.listJobs()) {
      if (!j.customerId || !alive.has(j.customerId)) continue;
      const t = new Date(j.updated || j.created || 0).getTime() || 0;
      const s = stats.get(j.customerId) || { id: j.customerId, count: 0, last: 0 };
      if (t >= cutoff) s.count++;
      if (t > s.last) s.last = t;
      stats.set(j.customerId, s);
    }
    return [...stats.values()]
      .sort((a, b) => (b.count - a.count) || (b.last - a.last))
      .slice(0, Math.max(0, limit))
      .map(s => s.id);
  },
  // ---- bills on the calendar (v2026.12.17-2120) ---- { id, date, supplier, amount, note, created, updated }
  listBillsByDate(dateStr) {
    if (pv() && pvRole() !== 'admin' && pvRole() !== 'bookkeeper') return [];
    return (_cache.bills || []).filter(b => b.date === dateStr)
      .sort((a, b) => String(a.supplier || '').localeCompare(String(b.supplier || '')));
  },
  getBill(id) { return (_cache.bills || []).find(b => b.id === id) || null; },
  // An employee's own hours and note on a job they're on (v2026.12.19-1046) — the only part of a job they
  // may write, and not once it's confirmed (firestore.rules checks the same).
  saveMyHours(jobId, hours, note) {
    if (_role !== 'employee' || !_uid) return false;
    const i = _cache.jobs.findIndex(x => x.id === jobId);
    const j = i === -1 ? null : _cache.jobs[i];
    if (!j || !(j.employeeUids || []).includes(_uid) || (j.confirmedUids || []).includes(_uid)) return false;
    const prev = (j.empHours || {})[_uid] || {};
    const h = Number.isFinite(Number(hours)) && Number(hours) > 0 ? Math.round(Number(hours) * 100) / 100 : null;
    const at = nowIso();
    const log = Array.isArray(prev.log) ? prev.log.slice() : [];
    const hoursChanged = h !== (prev.hours === undefined ? null : prev.hours);
    if (hoursChanged) log.push({ hours: h, at });
    const me = this.getMember(_uid);
    const slot = { hours: h, hoursAt: hoursChanged ? at : (prev.hoursAt || at), note: String(note || ''), at,
      by: (me && me.name) || _userEmail || '', log: log.slice(-30) };
    _cache.jobs[i] = { ...j, empHours: { ...(j.empHours || {}), [_uid]: slot } };
    emit();
    tracked(updateDoc(doc(jobsCol(), jobId), { ['empHours.' + _uid]: slot })).catch(err => console.warn('saveMyHours', err));
    return true;
  },
  listBills() {   // every bill; the app works out which dates a repeating one falls on (v2026.12.19-0922)
    if (pv() && pvRole() !== 'admin' && pvRole() !== 'bookkeeper') return [];
    return (_cache.bills || []).slice();
  },
  saveBill(bill) {
    if (_role !== 'admin' && _role !== 'bookkeeper') return null;
    const id = bill.id || uid();
    const now = nowIso();
    const next = { ...bill, id, created: bill.created || now, updated: now };
    const list = (_cache.bills || []).filter(b => b.id !== id);
    _cache.bills = [...list, next];
    emit();
    tracked(setDoc(doc(billsCol(), id), stripId(next))).catch(err => console.warn('saveBill', err));
    return next;
  },
  deleteBill(id) {
    if (_role !== 'admin' && _role !== 'bookkeeper') return;
    _cache.bills = (_cache.bills || []).filter(b => b.id !== id);
    emit();
    tracked(deleteDoc(doc(billsCol(), id))).catch(err => console.warn('deleteBill', err));
  },
  // Other jobs' times on a date, for a customer (v2026.12.13-2304) — their own jobs are left out.
  listBusyByDate(dateStr) {
    // Viewing as a customer (v2026.12.16-0251): worked out from all the jobs, as their busySlots would say.
    if (pv() && pvRole() === 'customer') {
      const own = new Set(this.listJobs().map(j => j.id));
      return _cache.jobs.filter(j => !j.deletedAt && j.date === dateStr && !own.has(j.id))
        .map(j => ({ ...busyCopy(j), id: j.id }));
    }
    const mine = new Set(_cache.jobs.map(j => j.id));
    return (_cache.busy || []).filter(b => b.date === dateStr && !mine.has(b.id));
  },
  listJobsByDate(dateStr) {
    return this.listJobs()
      .filter(j => j.date === dateStr)
      .sort((a, b) => String(a.start || '').localeCompare(String(b.start || '')));
  },
  listJobsInRange(fromStr, toStr) {
    return this.listJobs().filter(j => j.date >= fromStr && j.date <= toStr);
  },
  getJob(id) {
    if (pv()) return this.listJobs().find(j => j.id === id) || null;   // v2026.11.27-0333
    return empMerged(_cache.jobs.find(j => j.id === id && !j.deletedAt) || null);
  },
  // settings.employeeLinks: { [employeeName]: uid }
  employeeUidsFor(names) {
    const links = _cache.settings.employeeLinks || {};
    return [...new Set((names || []).map(n => links[n]).filter(Boolean))];
  },
  // settings.customerLinks: { [customerId]: uid } — same idea for the customer
  // role, so a customer can be shown the jobs booked for them.
  customerUidsFor(customerId) {
    const links = _cache.settings.customerLinks || {};
    const u = customerId ? links[customerId] : null;
    return u ? [u] : [];
  },
  // app.js supplies the phone parser (it lives there); see customerPhones in saveJob.
  setJobPhonesResolver(fn) { _jobPhonesFor = fn; },
  // Bring every job from sinceYmd on up to date with its customer's numbers:
  // run once per admin session and whenever a customer's main note changes.
  // Writes only the jobs whose numbers differ.
  async resyncJobPhones(sinceYmd) {
    if (_role !== 'admin' || !_jobPhonesFor) return;
    try {
      const snap = await getDocs(query(jobsCol(), where('date', '>=', sinceYmd)));
      const ops = [];
      for (const d of snap.docs) {
        const j = d.data();
        if (j.deletedAt) continue;
        const want = (j.customerId && !j.noWork) ? _jobPhonesFor(j.customerId) : [];
        if (canon(j.customerPhones || []) === canon(want)) continue;
        ops.push(tracked(setDoc(d.ref, { customerPhones: want }, { merge: true })));
        const c = _cache.jobs.find(x => x.id === d.id);
        if (c) c.customerPhones = want;
      }
      if (ops.length) emit();
      const res = await Promise.allSettled(ops);
      const failed = res.filter(r => r.status === 'rejected').length;
      if (failed) console.warn('resyncJobPhones: writes failed', failed);
    } catch (err) {
      console.warn('resyncJobPhones', err);
    }
  },
  async saveJob(job) {
    const id = job.id || uid();
    const now = nowIso();
    const existing = _cache.jobs.find(j => j.id === id);
    const next = {
      id,
      date: job.date,
      start: job.start || '',
      end: job.end || '',
      // Hours AS TYPED in the job editor. Kept from v2026.09.21-2226 because
      // deriving it from start/end on every open overwrote a hand-entered
      // number. null means "derive it".
      duration: Number.isFinite(Number(job.duration)) && Number(job.duration) > 0
        ? Number(job.duration) : null,
      description: job.description || '',
      employeeNames: Array.isArray(job.employeeNames) ? job.employeeNames : [],
      // { [employeeName]: hours } — only for people actually on the job, and
      // only when a number was entered. A plan, not a timelog: this is what you
      // jotted on the job, separate from the hours note records.
      employeeHours: (job.employeeHours && typeof job.employeeHours === 'object') ? job.employeeHours : {},
      // crew is the SOURCE OF TRUTH from v2026.09.18-0912 on: one entry per
      // line added in the job editor, so the same person can appear twice —
      // once billable, once not. employeeNames/employeeHours above are DERIVED
      // from it by the caller and kept because the calendar chips, the employee
      // rename sweep, the read rules' employeeUids and the employee-role filter
      // all still read them. A job written by an older build has no crew field;
      // normaliseCrew() below builds one on read.
      crew: Array.isArray(job.crew) ? this._crewWithHoursLog(job.crew, existing, now) : [],
      employeeUids: this.employeeUidsFor(job.employeeNames),
      customerUids: this.customerUidsFor(job.customerId),
      customerId: job.customerId || null,
      customerName: job.customerName || '',
      address: job.address || '',
      // The customer's phone numbers, copied from their main note (v2026.11.16-1833).
      // Employees can't read customer notes, so without this copy the job
      // menu had no Call or Text for them. Never put in custSafeCopy().
      customerPhones: (job.customerId && !job.noWork && _jobPhonesFor) ? _jobPhonesFor(job.customerId) : [],
      // A day off rather than a job. It still occupies the calendar (and can
      // have times, so it draws as a block), but it has no customer and never
      // reaches the hours chart or the QuickBooks export.
      noWork: !!job.noWork,
      // Employees' own hours and notes, and which lines are confirmed (v2026.12.19-1046) — kept unless the
      // caller passes new ones. empHours: { [uid]: { hours, hoursAt, note, at, by, log } };
      // confirmed: { [crew name]: { by, at } }; confirmedUids: the same people, for the rules.
      empHours: job.empHours !== undefined ? (job.empHours || {}) : ((existing && existing.empHours) || {}),
      confirmed: job.confirmed !== undefined ? (job.confirmed || {}) : ((existing && existing.confirmed) || {}),
      confirmedUids: job.confirmedUids !== undefined ? (job.confirmedUids || []) : ((existing && existing.confirmedUids) || []),
      created: existing ? existing.created : now,
      updated: now,
    };
    const i = _cache.jobs.findIndex(j => j.id === id);
    if (i === -1) _cache.jobs.push(next); else _cache.jobs[i] = next;
    emit();
// OFFLINE-SAFE WRITE (v2026.09.18-1548). Firestore's setDoc/deleteDoc promise
// does NOT settle while the device is offline: the write applies to the local
// cache at once and the promise stays pending until it reaches the server. Any
// caller that `await`ed one therefore hung offline — the job was saved and
// visible, but the line closing the job editor never ran. The cache update and
// emit() above are what the UI actually needs, so the network write is left to
// tracked(), which keeps counting it for the sync toast and retries it on
// reconnect. Do not put an await back in front of these.
    tracked(setDoc(doc(jobsCol(), id), stripId(next))).catch(err => console.warn("saveJob", err));
    syncCustJob(id, next, existing);
    syncBusySlot(id, next);   // v2026.12.13-2304
    return next;
  },
  // HOURS HISTORY (v2026.10.01-2326). Each crew line carries hoursLog: [{ hours, at, by }],
  // appended whenever its hours change, from any screen — this is the one
  // place every job write passes through. Lines are matched to the saved job
  // as "the same person's n-th line", since callers rebuild crew without the
  // log. The first change to hours entered before this existed keeps the old
  // value as an entry with at/by null ("before history"). Capped at 50.
  _crewWithHoursLog(crewIn, existing, now) {
    const prev = (existing && Array.isArray(existing.crew)) ? existing.crew : [];
    const me = this.getMember(_uid);
    const by = (me && me.name) || _userEmail || '';
    const seen = {};
    const num = (h) => (Number.isFinite(Number(h)) && Number(h) > 0 ? Number(h) : null);
    // An employee's own entry (v2026.12.19-1046): a change that matches it is logged as THEIRS, at their time.
    const links = _cache.settings.employeeLinks || {};
    const slots = (existing && existing.empHours) || {};
    return crewIn.map(c => {
      const name = String(c.name || '');
      const hours = num(c.hours);
      const k = name.toLowerCase();
      const nth = (seen[k] = (seen[k] || 0) + 1);
      let count = 0;
      const old = prev.find(p => String(p.name || '').toLowerCase() === k && ++count === nth) || null;
      const log = Array.isArray(c.hoursLog) ? c.hoursLog.slice()
        : (old && Array.isArray(old.hoursLog) ? old.hoursLog.slice() : []);
      const oldHours = old ? num(old.hours) : null;
      if (name && hours !== oldHours) {
        if (!log.length && oldHours != null) log.push({ hours: oldHours, at: null, by: null });
        const sl = slots[links[name]];
        const lastAt = (log.length && log[log.length - 1].at) || '';
        const theirs = sl && num(sl.hours) === hours && (sl.hoursAt || '') > lastAt;
        log.push(theirs ? { hours, at: sl.hoursAt, by: sl.by || name } : { hours, at: now, by });
      }
      if (name && c.confirmNow) log.push({ hours, at: now, by, confirmed: true });
      if (name && c.unconfirmNow) log.push({ hours, at: now, by, unconfirmed: true });
      const line = {
        name,
        hours,
        billable: c.billable !== false,
        // Why this line's time was what it was — travel, warranty, shop. A
        // line with no name is dropped: the editor can hold an empty row
        // while you pick someone.
        note: String(c.note || ''),
      };
      if (log.length) line.hoursLog = log.slice(-50);
      return line;
    }).filter(c => c.name);
  },
  // Rename an employee EVERYWHERE, in one action.
  //
  // The name is not an id — it is copied into every job that person is on, and
  // it is also the KEY of that job's per-person hours map. So a rename has four
  // places to reach: the employee list, the name→account link, and both of
  // those fields on every job. Miss any one and the exports silently keep the
  // old spelling, or the hours detach from the person.
  //
  // Jobs are swept FROM THE SERVER, not from the cache: the jobs listener only
  // covers a three-month window, and an employee who has been on the crew for a
  // year has jobs well outside it. A cache-only rename would look like it
  // worked and leave last spring untouched.
  //
  // Deliberately NOT rewritten: `timelogs`. Nothing reads that collection any
  // more (see "Future cleanup" in HANDOFF) and rewriting dead records would
  // only make them look maintained.
  async renameEmployee(oldName, newName) {
    if (_role !== 'admin') return null;
    const from = String(oldName || '').trim();
    const to = String(newName || '').trim();
    if (!from || !to) return { ok: false, msg: 'Enter a name.' };
    if (from === to) return { ok: false, msg: 'That is already the name.' };
    const emps = Array.isArray(_cache.settings.employees) ? _cache.settings.employees : [];
    const nameOf = (e) => (typeof e === 'string' ? e : e.name);
    if (!emps.some(e => nameOf(e) === from)) return { ok: false, msg: 'That employee no longer exists.' };
    // Case-insensitive: two employees differing only in case would be
    // indistinguishable on a job and ambiguous to QuickBooks.
    if (emps.some(e => nameOf(e) !== from && nameOf(e).toLowerCase() === to.toLowerCase())) {
      return { ok: false, msg: 'Another employee already has that name.' };
    }

    // ---- settings: the list, and the account link keyed by name ----
    const nextEmps = emps.map(e => (nameOf(e) === from
      ? (typeof e === 'string' ? to : { ...e, name: to })
      : e));
    const links = { ..._cache.settings.employeeLinks };
    if (from in links) { links[to] = links[from]; delete links[from]; }
    _cache.settings = { ..._cache.settings, employees: nextEmps, employeeLinks: links };
    emit();
    // Not awaited — see the note in saveJob.
    persistSettings('renameEmployee.settings');

    // ---- every job, from the server ----
    let jobs = 0;
    try {
      // Only jobs carrying the name (v2026.10.12). employeeNames is derived from
      // crew on every save, so it lists everyone the sweep below would touch.
      const snap = await getDocs(query(jobsCol(), where('employeeNames', 'array-contains', from)));
      for (const d of snap.docs) {
        const j = d.data() || {};
        const names = Array.isArray(j.employeeNames) ? j.employeeNames : [];
        const hrs = (j.employeeHours && typeof j.employeeHours === 'object') ? j.employeeHours : {};
        const jCrew = Array.isArray(j.crew) ? j.crew : [];
        if (!names.includes(from) && !(from in hrs) && !jCrew.some(c => c && c.name === from)) continue;
        const nextNames = names.map(n => (n === from ? to : n));
        const nextHours = {};
        for (const [k, v] of Object.entries(hrs)) nextHours[k === from ? to : k] = v;
        // crew carries the name too, and it is the field everything reads
        // first — missing it here would leave the old spelling on the job even
        // though the derived fields looked renamed.
        const crew = Array.isArray(j.crew) ? j.crew : [];
        const nextCrew = crew.map(c => (c && c.name === from ? { ...c, name: to } : c));
        const patch = { employeeNames: nextNames, employeeHours: nextHours };
        if (crew.length) patch.crew = nextCrew;
        // Not awaited — see saveJob. The sweep still reports how many jobs it
        // MATCHED, which is the number the user cares about; offline it would
        // otherwise stall on the first job and report none.
        tracked(setDoc(doc(jobsCol(), d.id), patch, { merge: true }))
          .catch(err => console.warn('renameEmployee.job', err));
        const i = _cache.jobs.findIndex(x => x.id === d.id);
        if (i !== -1) _cache.jobs[i] = { ..._cache.jobs[i], ...patch };
        jobs++;
      }
    } catch (err) {
      console.warn('renameEmployee.jobs', err);
      // The settings half already landed, so say so rather than implying
      // nothing happened — the two are not in one transaction and cannot be.
      emit();
      return { ok: false, partial: true, jobs, msg: 'Renamed in Settings, but the jobs could not be updated. Try again.' };
    }
    emit();
    if (jobs) this.resyncCustJobs();
    return { ok: true, jobs };
  },

  // Backfill employeeUids across ALL jobs, not just the loaded window. Linking
  // a name to an account in settings only affects jobs saved afterwards — this
  // re-stamps the older ones so that person can finally see them. Admin only
  // (rules enforce it). Returns { scanned, updated }.
  async relinkJobEmployeeUids() {
    if (_role !== 'admin') return { scanned: 0, updated: 0 };
    const snap = await getDocs(jobsCol());
    let updated = 0;
    const same = (a, b) => a.length === b.length && a.every(v => b.includes(v));
    for (const d of snap.docs) {
      const data = d.data() || {};
      if (data.deletedAt) continue;
      const want = this.employeeUidsFor(data.employeeNames || []);
      const have = Array.isArray(data.employeeUids) ? data.employeeUids : [];
      const wantCust = this.customerUidsFor(data.customerId || null);
      const haveCust = Array.isArray(data.customerUids) ? data.customerUids : [];
      if (same(want, have) && same(wantCust, haveCust)) continue;
      // Not awaited — see the note in saveJob.
      tracked(setDoc(doc(jobsCol(), d.id), { employeeUids: want, customerUids: wantCust }, { merge: true }))
        .catch(err => console.warn('relinkJobEmployeeUids', err));
      const i = _cache.jobs.findIndex(j => j.id === d.id);
      if (i !== -1) _cache.jobs[i] = { ..._cache.jobs[i], employeeUids: want, customerUids: wantCust };
      updated++;
    }
    if (updated) emit();
    await this.resyncCustJobs();
    return { scanned: snap.size, updated };
  },
  async deleteJob(id) {
    const gone = _cache.jobs.find(j => j.id === id) || null;
    syncCustJob(id, null, gone);
    syncBusySlot(id, null);   // v2026.12.13-2304
    _cache.jobs = _cache.jobs.filter(j => j.id !== id);
    emit();
    // Not awaited — see the note in saveJob.
    tracked(deleteDoc(doc(jobsCol(), id))).catch(err => console.warn("deleteJob", err));
  },

  // (Time-log read/write functions removed v2026.10.12 — unused since v2026.08.19-0819.
  // Old timelog docs are still included in backups and sample-data cleanup.)

  // ---------- Sample data ----------
  // A full demo org, not just a few notes: customers, notes, employees,
  // keywords, calendar jobs, recorded hours and a price table, so every screen
  // has something real-looking to show and the tutorial has targets to point
  // at. Everything is tagged so it can be taken back out in one press — see
  // SEED_TAG below.
  //
  // DATES ARE REBASED ON TODAY every time it runs. Fixed dates would drift out
  // of the calendar's live window and out of the Hours screen's default
  // fortnight within a month, and the sample would look empty.
  //
  // Documents (customers, notes, jobs, timelogs, price items) carry
  // `demo: true`. Settings-shaped things (employees, keywords, price vendors)
  // can't carry a flag, so what the seed added is recorded in
  // settings.demoSeed and removed by matching that record — and only ever
  // seeded when you have none of your own, so a real setup can't be replaced.
  // ---------- backup: full export + restore-missing (v2026.09.30-2250) ----------
  // Jobs and hours are only partly in the cache (a live window plus months
  // visited), so a backup reads the whole collections once.
  async exportJobsAndLogs() {
    if (!_orgId || (_role !== 'admin' && _role !== 'bookkeeper')) return { jobs: [], timelogs: [] };
    const [j, t] = await Promise.all([getDocs(jobsCol()), getDocs(timelogsCol())]);
    return {
      jobs: j.docs.map(d => ({ ...d.data(), id: d.id })),
      timelogs: t.docs.map(d => ({ ...d.data(), id: d.id })),
    };
  },
  // What a backup would ADD: everything whose id is not on the server at all.
  // Ids come from the server, not the cache, for the same reason as above —
  // and a trashed note or customer still counts as present (Trash brings it
  // back). Nothing that exists is ever overwritten.
  async planRestore(data) {
    const ids = async (col) => new Set((await getDocs(col)).docs.map(d => d.id));
    const [haveCust, haveNotes, haveItems, haveJobs, haveLogs] = await Promise.all([
      ids(customersCol()), ids(notesCol()), ids(priceItemsCol()), ids(jobsCol()), ids(timelogsCol())]);
    const now = nowIso();
    const arr = (x) => Array.isArray(x) ? x : [];
    const customers = [], notes = [];
    // A customer merged into another since the backup stays merged; what is missing goes to the one kept.
    const gone = new Set(this.mergedIds()), to = (id) => (gone.has(id) ? this.ownerOf(id) : id);
    arr(data.customers).forEach(c0 => {
      if (!c0 || !c0.id) return;
      const c = gone.has(c0.id) ? { ...c0, id: to(c0.id), name: this.getCustomerNameSnapshot(to(c0.id)), notes: arr(c0.notes).map(n => ({ ...n, isDefault: false })) } : c0;
      const custNotes = arr(c.notes).filter(n => n && n.id);
      if (!haveCust.has(c.id)) {
        const def = custNotes.find(n => n.isDefault) || {};
        const created = def.created || def.updated || now;
        customers.push({ id: c.id, created, updated: created });
      }
      custNotes.forEach(n => {
        if (haveNotes.has(n.id)) return;
        notes.push({ id: n.id, body: String(n.body || ''), customerId: c.id, isDefault: !!n.isDefault,
          assignedTo: arr(n.assignedTo), customerName: String(c.name || ''),
          created: n.created || n.updated || now, updated: n.updated || now });
      });
    });
    arr(data.generalNotes).forEach(n => {
      if (!n || !n.id || haveNotes.has(n.id)) return;
      notes.push({ id: n.id, body: String(n.body || ''), customerId: null, isDefault: false,
        assignedTo: arr(n.assignedTo), customerName: '',
        created: n.created || n.updated || now, updated: n.updated || now });
    });
    const pt = data.priceTable || {};
    const haveVendors = new Set(this.getPriceConfig().vendors.map(v => v.id));
    const vendors = arr(pt.vendors).filter(v => v && v.id && !haveVendors.has(v.id));
    const priceItems = arr(pt.items).filter(i => i && i.id && !haveItems.has(i.id))
      .map(i => ({ id: i.id, name: String(i.name || ''), order: Number.isFinite(i.order) ? i.order : 0,
        cells: i.cells || {}, created: i.created || now, updated: now }));
    const jobs = arr(data.jobs).filter(j => j && j.id && !haveJobs.has(j.id))
      .map(j => (gone.has(j.customerId) ? { ...j, customerId: to(j.customerId), customerName: this.getCustomerNameSnapshot(to(j.customerId)) } : j));
    const timelogs = arr(data.timelogs).filter(t => t && t.id && !haveLogs.has(t.id));
    return { customers, notes, vendors, priceItems, jobs, timelogs };
  },
  async applyRestore(plan) {
    if (_role !== 'admin') throw new Error('Only an admin can restore a backup');
    const writes = [];
    plan.customers.forEach(c => writes.push([doc(customersCol(), c.id), stripId(c)]));
    plan.notes.forEach(n => writes.push([doc(notesCol(), n.id), stripId(n)]));
    plan.priceItems.forEach(i => writes.push([doc(priceItemsCol(), i.id), stripId(i)]));
    plan.jobs.forEach(j => writes.push([doc(jobsCol(), j.id), stripId(j)]));
    plan.jobs.forEach(j => { const c = busyCopy(j); if (c) writes.push([doc(busySlotsCol(), j.id), c]); });   // v2026.12.13-2304
    plan.timelogs.forEach(t => writes.push([doc(timelogsCol(), t.id), stripId(t)]));
    for (let i = 0; i < writes.length; i += 400) {            // batch limit is 500
      const b = writeBatch(db);
      writes.slice(i, i + 400).forEach(([ref, d]) => b.set(ref, d));
      await tracked(b.commit());
    }
    if (plan.vendors.length) {
      const cfg = this.getPriceConfig();
      await this.savePriceConfig({ vendors: [...cfg.vendors, ...plan.vendors] });
    }
    // Into the cache as well, so it shows without a reload. The listeners may
    // deliver the same docs; dedupe by id.
    const add = (key, list) => {
      const have = new Set(_cache[key].map(x => x.id));
      const fresh = list.filter(x => !have.has(x.id));
      if (fresh.length) _cache[key] = _cache[key].concat(fresh);
    };
    add('customers', plan.customers); add('notes', plan.notes); add('priceItems', plan.priceItems);
    add('jobs', plan.jobs); add('timelogs', plan.timelogs);
    emit();
    if (plan.jobs.length) this.resyncCustJobs();
  },

  async seedSampleData() {
    if (_role !== 'admin') return null;
    await this.ensurePriceItems();
    const now = nowIso();
    const today = new Date();
    // Day offsets from today. Negative = worked (has hours and, mostly, a
    // record); positive = booked but not yet worked.
    const day = (n) => {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
      return ymdOf(d);
    };

    const counts = {
      customers: 0, notes: 0, jobs: 0, timelogs: 0, priceItems: 0,
      employees: 0, keywords: 0, vendors: 0,
    };
    // What the seed added to settings, so removeSampleData can undo exactly
    // that and nothing else.
    const demoSeed = { employees: [], keywords: [], vendorIds: [] };

    // ---- customers and their notes ----
    // Four, deliberately different: a couple with two jobs on the go, a
    // straightforward one-job customer, a business (contact person instead of a
    // second name), and a property manager who books several small jobs.
    const samples = [
      {
        def: 'Bill & Karen Eagle\n148 Eagle Crescent\n(403) 555-0142\nbill.eagle@example.com',
        notes: [
          'Kitchen reno\nStarted framing Tuesday.\n\ntodo: order cabinet handles\n☐ confirm sink cutout size\n☐ call inspector before drywall\n\nmaterials: 12 sheets 1/2" drywall, 3 boxes screws',
          'Deck quote\nRough estimate 22x14 cedar deck.\n\ntodo: send written quote by Friday',
        ],
      },
      {
        def: 'Anne Bull\n77 Bull Crescent\n(403) 555-0199',
        notes: [
          'Basement bathroom\nRough-in inspection passed.\n\nmaterials: vanity, 2 shutoff valves, silicone\n\ntodo: pick up vanity from supplier',
        ],
      },
      {
        def: 'Sunrise Cafe\n1120 Main Street\n(403) 555-0177\nAsk for Dana',
        notes: [
          'Patio lighting\nOwner wants string lights before the long weekend.\n\ntodo: quote transformer + 60ft cable\n☑ site visit done',
        ],
      },
      {
        def: 'Ridgeview Property Management\n8 Ridgeview Road, Unit 3\n(403) 555-0110\nMaint. requests go to Priya',
        notes: [
          'Unit 12 — leaking tap\nCartridge replaced, watch for weeping.\n\ntodo: invoice through the office, not the tenant',
          'Common area punch list\n☑ replace hallway bulbs\n☐ reseal back step\n☐ quote parkade lighting\n\nmaterials: 6 LED bulbs, tube of urethane sealant',
        ],
      },
    ];
    // Keyed by the customer's display name (its default note's first line), so
    // the jobs and hour records below can find the id they need.
    const custIds = {};
    const custAddr = {};
    for (const s of samples) {
      const cid = uid();
      const name = (s.def.split('\n')[0] || '').trim();
      custIds[name] = cid;
      custAddr[name] = (s.def.split('\n')[1] || '').trim();
      const customer = { id: cid, created: now, updated: now, demo: true };
      _cache.customers.push(customer);
      tracked(setDoc(doc(customersCol(), cid), stripId(customer))).catch(err => console.warn("seed.customer", err));
      counts.customers++;
      const defId = uid();
      const defaultNote = {
        id: defId, body: s.def, customerId: cid, isDefault: true,
        assignedTo: [], created: now, updated: now, demo: true,
      };
      _cache.notes.push(defaultNote);
      tracked(setDoc(doc(notesCol(), defId), stripId(defaultNote))).catch(err => console.warn("seed.defnote", err));
      counts.notes++;
      for (const body of s.notes) {
        const nid = uid();
        const note = {
          id: nid, body, customerId: cid, isDefault: false, assignedTo: [],
          customerName: name, created: now, updated: now, demo: true,
        };
        _cache.notes.push(note);
        tracked(setDoc(doc(notesCol(), nid), stripId(note))).catch(err => console.warn("seed.note", err));
        counts.notes++;
      }
    }

    // ---- general notes (no customer) ----
    // The third is mostly checkboxes, so the editor's tick behaviour has an
    // obvious place to be tried.
    const generals = [
      'Shop list\ntodo: pick up 2x4s and deck screws\n☐ return borrowed nailer',
      'Ideas\nmaterials: try the composite decking sample from the supplier\nCall back about the trailer hitch.',
      'Truck checks\n☑ oil change\n☑ new wiper blades\n☐ book winter tires\n☐ replace the missing 10mm socket\n\ntodo: renew the trailer registration',
    ];
    for (const body of generals) {
      const nid = uid();
      const note = {
        id: nid, body, customerId: null, isDefault: false, assignedTo: [],
        customerName: '', created: now, updated: now, demo: true,
      };
      _cache.notes.push(note);
      tracked(setDoc(doc(notesCol(), nid), stripId(note))).catch(err => console.warn("seed.general", err));
      counts.notes++;
    }

    // ---- employees (settings) ----
    // Only when there are none: these names end up in the EMP column of a real
    // QuickBooks import, and replacing someone's configured spelling would
    // break their import. One apprentice among journeymen so the two IIF item
    // mappings are both exercised.
    const SEED_EMPLOYEES = [
      { name: 'Sam Rivera',  type: 'journeyman', colour: '#2563eb' },
      { name: 'Janet Wu',    type: 'journeyman', colour: '#16a34a' },
      { name: 'Tyler Novak', type: 'apprentice', colour: '#d97706' },
    ];
    const existingEmps = Array.isArray(_cache.settings.employees) ? _cache.settings.employees : [];
    const empNames = existingEmps.length
      ? existingEmps.map(e => (typeof e === 'string' ? e : e.name))
      : SEED_EMPLOYEES.map(e => e.name);
    if (!existingEmps.length) {
      _cache.settings = { ..._cache.settings, employees: SEED_EMPLOYEES };
      demoSeed.employees = SEED_EMPLOYEES.map(e => e.name);
      counts.employees = SEED_EMPLOYEES.length;
    }
    // Jobs are scheduled against whatever names are actually configured, so the
    // sample works on an org that already has its own crew.
    const emp = (i) => empNames[i % empNames.length];

    // ---- keywords (settings) ----
    const SEED_KEYWORDS = ['todo', 'materials'];
    const kw = Array.isArray(_cache.settings.keywords) ? _cache.settings.keywords : [];
    if (kw.length === 0) {
      _cache.settings = { ..._cache.settings, keywords: SEED_KEYWORDS };
      demoSeed.keywords = SEED_KEYWORDS.slice();
      counts.keywords = SEED_KEYWORDS.length;
    }

    // ---- calendar jobs ----
    // Chosen to cover the shapes the calendar and the Hours chart have to
    // handle, not just to fill space:
    //   · timed and untimed (an untimed job sits in the strip above the day
    //     timeline instead of on it)
    //   · one person and several, with DIFFERENT hours each
    //   · two jobs on the same day for the same customer
    //   · past jobs with hours, one past job WITHOUT (the "you still owe hours
    //     for this" dash), and upcoming jobs with none yet
    //   · crew detail (v2026.10.03): the same person on two lines, one of them
    //     not billable, crew notes, and an hours history on two jobs
    //   · a No work day, an overnight shift, and Hours typed by hand that
    //     differ from start → end
    // `crew` lines are [employee index, hours, billable, note, hoursLog]; a
    // hoursLog is [[hours, daysAgo], …] oldest first, ending at the current hours.
    const jobSpecs = [
      { d: -12, start: '08:00', end: '16:30', cust: 'Bill & Karen Eagle',
        crew: [[0, 8.5, true, '', [[8, 12], [8.5, 11]]], [1, 8.5]],
        desc: 'Framing — kitchen wall opened up' },
      { d: -11, start: '08:00', end: '12:00', cust: 'Anne Bull',
        crew: [[2, 4], [2, 1, false, 'Drive to the supplier for parts — not billed']],
        desc: 'Rough-in inspection' },
      { d: -9, start: '', end: '', cust: 'Ridgeview Property Management',
        crew: [[1, 2, true, '', [[1.5, 9], [2, 8]]]],
        desc: 'Unit 12 tap — no set time, fit in when passing' },
      { d: -6, start: '07:30', end: '15:00', cust: 'Bill & Karen Eagle',
        crew: [[0, 7.5, true, 'Picked up the drywall from the yard first'], [2, 7]],
        desc: 'Drywall delivery and hang' },
      { d: -5, start: '09:00', end: '11:00', cust: 'Sunrise Cafe',
        crew: [[0, 2]], desc: 'Site visit — measure for string lights' },
      { d: -5, start: '13:00', end: '16:00', cust: 'Sunrise Cafe',
        crew: [[0, 3]], desc: 'Second visit same day — ran the cable' },
      { d: -3, start: '08:00', end: '16:00', cust: 'Ridgeview Property Management',
        crew: [[1, null], [2, null]], desc: 'Common area punch list — hours not entered yet' },
      { d: -2, start: '09:00', end: '12:00', duration: 2.5, cust: 'Ridgeview Property Management',
        crew: [[1, 2.5]], desc: 'Parkade lighting quote — booked 3 h, on site 2.5 h' },
      { d: -1, start: '20:00', end: '02:00', cust: 'Sunrise Cafe',
        crew: [[0, 6], [2, 6]], desc: 'After-hours panel swap — overnight while the cafe is closed' },
      { d: 1, start: '', end: '', noWork: true,
        crew: [], desc: 'Shop closed — stat holiday' },
      { d: 2, start: '08:00', end: '17:00', cust: 'Bill & Karen Eagle',
        crew: [[0, null], [1, null]], desc: 'Cabinet install — booked' },
      { d: 4, start: '', end: '', cust: 'Anne Bull',
        crew: [[2, null]], desc: 'Drop off the vanity' },
      { d: 6, start: '10:00', end: '14:00', cust: 'Sunrise Cafe',
        crew: [[0, null], [2, null]], desc: 'Hang the lights before the weekend' },
    ];
    const agoIso = (n) => new Date(Date.now() - n * 86400000).toISOString();
    for (const spec of jobSpecs) {
      const id = uid();
      const crew = spec.crew.map(([i, hours, billable = true, note = '', log]) => {
        const line = { name: emp(i), hours: hours == null ? null : hours, billable, note };
        if (log) line.hoursLog = log.map(([h, ago]) => ({ hours: h, at: agoIso(ago), by: 'Sample data' }));
        return line;
      });
      // employeeNames / employeeHours are derived from the crew, exactly as the
      // job editor does it (crewLegacyFields): unique names, each person's TOTAL.
      const names = [];
      const employeeHours = {};
      crew.forEach(c => {
        if (!names.includes(c.name)) names.push(c.name);
        if (c.hours != null) employeeHours[c.name] = (employeeHours[c.name] || 0) + c.hours;
      });
      const cust = spec.noWork ? '' : spec.cust;
      const job = {
        id,
        date: day(spec.d),
        start: spec.start,
        end: spec.end,
        duration: spec.duration || null,
        description: spec.desc,
        employeeNames: names,
        employeeHours,
        crew,
        // Demo employees aren't linked to real accounts, so nothing to filter
        // on — the fields still have to EXIST for the read rules to evaluate.
        employeeUids: [],
        customerUids: [],
        customerId: (cust && custIds[cust]) || null,
        customerName: cust || '',
        address: (cust && custAddr[cust]) || '',
        noWork: !!spec.noWork,
        created: now, updated: now, demo: true,
      };
      _cache.jobs.push(job);
      tracked(setDoc(doc(jobsCol(), id), stripId(job))).catch(err => console.warn("seed.job", err));
      syncBusySlot(id, job);   // v2026.12.13-2304
      counts.jobs++;
    }
    // No `timelogs` any more (v2026.10.03): nothing has read them since the
    // Hours chart moved onto jobs (v2026.08.19-0819). removeSampleData still
    // sweeps any an older seed left behind.

    // ---- price table ----
    // Vendors are columns in one shared config doc, so like employees they are
    // only seeded into an empty table. Items always seed: they're their own
    // documents and carry demo:true.
    const cfg = this.getPriceConfig();
    let vendors = cfg.vendors;
    if (!vendors.length) {
      vendors = [
        { id: uid(), name: 'Beacon Supply', order: 0 },
        { id: uid(), name: 'Northgate',     order: 1 },
        { id: uid(), name: 'Trade Depot',   order: 2 },
      ];
      demoSeed.vendorIds = vendors.map(v => v.id);
      counts.vendors = vendors.length;
      await this.savePriceConfig({ vendors });
    }
    // [price, days ago, availability]. null = no price from that vendor.
    // Several cells carry two or three entries so the history sheet has
    // something to show, and all four availability states appear.
    const V = vendors.map(v => v.id);
    const priceSpecs = [
      { name: '2x4x8 SPF stud', cells: [
        [[4.29, 30, 'yes'], [4.65, 9, 'yes'], [4.49, 2, 'yes']],
        [[4.55, 12, 'yes']],
        [[4.19, 4, 'soon']],
      ] },
      { name: '1/2" drywall sheet', cells: [
        [[16.80, 21, 'yes'], [17.95, 3, 'yes']],
        [[18.40, 5, 'later']],
        null,
      ] },
      { name: 'Deck screws 5lb', cells: [
        [[42.00, 16, 'yes']],
        [[39.75, 6, 'yes'], [41.20, 1, 'no']],
        [[40.50, 8, 'yes']],
      ] },
      { name: 'Cedar 5/4x6 decking (lin ft)', cells: [
        [[3.85, 40, 'yes'], [4.40, 11, 'later']],
        null,
        [[4.10, 7, 'yes']],
      ] },
      { name: 'Vanity 30" white', cells: [
        null,
        [[289.00, 14, 'soon']],
        [[319.00, 2, 'yes']],
      ] },
      { name: 'LED bulb A19 (6 pack)', cells: [
        [[18.99, 25, 'yes']],
        [[17.49, 10, 'yes']],
        [[21.00, 3, 'no']],
      ] },
      // Other trades (v2026.10.03), so Filter, A–Z and Latest have enough rows
      // to show what they do. A null price is a real entry: "asked, none to be
      // had" — the red dot with a dash.
      { name: '14/2 NMD cable (per m)', cells: [
        [[1.42, 20, 'yes'], [1.55, 3, 'yes']],
        [[1.49, 8, 'yes']],
        [[1.39, 5, 'soon']],
      ] },
      { name: '15A Decora switch', cells: [
        [[1.45, 12, 'yes']],
        [[1.62, 4, 'yes']],
        [[null, 2, 'no']],
      ] },
      { name: '15A single-pole breaker', cells: [
        null,
        [[12.60, 9, 'yes']],
        [[14.07, 6, 'yes'], [13.20, 1, 'yes']],
      ] },
      { name: '1/2" PEX-B pipe (100 ft)', cells: [
        [[42.90, 18, 'yes']],
        [[39.99, 7, 'later']],
        [[44.50, 3, 'yes']],
      ] },
      { name: '3/4" copper elbow', cells: [
        [[2.35, 22, 'yes'], [2.59, 4, 'yes']],
        [[2.49, 10, 'yes']],
        null,
      ] },
      { name: 'Furnace filter 16x25x1', cells: [
        [[11.98, 15, 'yes']],
        null,
        [[10.49, 5, 'yes']],
      ] },
      { name: '6" galvanized duct (5 ft)', cells: [
        [[18.75, 26, 'yes']],
        [[17.40, 6, 'soon']],
        [[19.99, 2, 'yes']],
      ] },
      { name: 'Interior paint (gallon)', cells: [
        [[54.99, 30, 'yes'], [49.99, 5, 'yes']],
        [[52.00, 9, 'yes']],
        null,
      ] },
      { name: 'Roofing nails 1-1/4" (5 lb)', cells: [
        null,
        [[24.50, 11, 'yes']],
        [[22.95, 4, 'later']],
      ] },
      { name: 'Concrete mix 30 kg', cells: [
        [[8.49, 14, 'yes']],
        [[7.99, 3, 'yes']],
        [[8.29, 7, 'no']],
      ] },
    ];
    priceSpecs.forEach((spec, row) => {
      const id = uid();
      const cells = {};
      spec.cells.forEach((entries, col) => {
        if (!entries || !V[col]) return;
        cells[V[col]] = entries.map(([price, ago, avail]) => ({
          price,
          date: day(-ago),
          avail,
          // `added` breaks ties when two entries share a date; spacing them
          // keeps "newest" deterministic rather than dependent on write order.
          added: new Date(Date.now() - ago * 86400000).toISOString(),
        }));
      });
      const item = { id, name: spec.name, order: row, cells, created: now, updated: now, demo: true };
      _cache.priceItems.push(item);
      tracked(setDoc(doc(priceItemsCol(), id), stripId(item))).catch(err => console.warn("seed.priceItem", err));
      counts.priceItems++;
    });

    // Record what went into settings LAST, so a failure earlier can't leave a
    // removal record pointing at things that were never created.
    if (demoSeed.employees.length || demoSeed.keywords.length || demoSeed.vendorIds.length) {
      _cache.settings = { ..._cache.settings, demoSeed };
    }
    if (counts.employees || counts.keywords || demoSeed.vendorIds.length) {
      persistSettings('seed.settings');
    }
    emit();
    return counts;
  },

  hasSampleData() {
    return _cache.notes.some(n => n.demo)
      || _cache.customers.some(c => c.demo)
      || _cache.jobs.some(j => j.demo)
      || _cache.timelogs.some(t => t.demo)
      || _cache.priceItems.some(i => i.demo);
  },

  // What removeSampleData would delete. Returns both the COUNTS (for the
  // confirmation dialog) and the documents themselves, so the dialog and the
  // deletion agree exactly — the caller passes the plan straight back into
  // removeSampleData rather than letting it recount.
  //
  // Jobs and timelogs are swept FROM THE SERVER, not from the cache: the jobs
  // listener only covers a three-month window and timelogs are fetched on
  // demand, so cache-only deletion would silently strand demo records outside
  // whatever happened to be loaded. That's a full read of both collections, but
  // only on an explicit press of a button that isn't even shown unless sample
  // data exists.
  async sampleDataPlan() {
    await this.ensurePriceItems();
    const notes = _cache.notes.filter(n => n.demo);
    const customers = _cache.customers.filter(c => c.demo);
    const items = _cache.priceItems.filter(i => i.demo);
    let jobs = _cache.jobs.filter(j => j.demo);
    let logs = _cache.timelogs.filter(t => t.demo);
    if (_orgId && _role === 'admin') {
      try {
        const [jSnap, tSnap] = await Promise.all([getDocs(jobsCol()), getDocs(timelogsCol())]);
        jobs = jSnap.docs.filter(d => d.data().demo).map(d => ({ ...d.data(), id: d.id }));
        logs = tSnap.docs.filter(d => d.data().demo).map(d => ({ ...d.data(), id: d.id }));
      } catch (err) {
        console.warn('sampleDataPlan', err);   // fall back to what's cached
      }
    }
    const ds = _cache.settings.demoSeed || {};
    const emps = Array.isArray(_cache.settings.employees) ? _cache.settings.employees : [];
    const empNames = emps.map(e => (typeof e === 'string' ? e : e.name));
    const kws = Array.isArray(_cache.settings.keywords) ? _cache.settings.keywords : [];
    const cfgVendors = this.getPriceConfig().vendors;
    // Only what is still there and still recognisable: anything renamed or
    // removed by hand since seeding is left alone.
    const employees = (ds.employees || []).filter(n => empNames.includes(n));
    const keywords = (ds.keywords || []).filter(k => kws.includes(k));
    const vendorIds = (ds.vendorIds || []).filter(id => cfgVendors.some(v => v.id === id));
    return {
      docs: { notes, customers, jobs, logs, items },
      settings: { employees, keywords, vendorIds },
      counts: {
        customers: customers.length,
        notes: notes.length,
        jobs: jobs.length,
        timelogs: logs.length,
        priceItems: items.length,
        employees: employees.length,
        keywords: keywords.length,
        vendors: vendorIds.length,
      },
    };
  },

  // Removes the demo documents, and the settings entries the seed recorded in
  // settings.demoSeed — matched by name/id, so anything you renamed or added
  // yourself survives.
  async removeSampleData(plan) {
    if (_role !== 'admin') return null;
    const p = plan || await this.sampleDataPlan();
    const { notes, customers, jobs, logs, items } = p.docs;

    const gone = (list) => new Set(list.map(x => x.id));
    const goneNotes = gone(notes), goneCust = gone(customers);
    const goneJobs = gone(jobs), goneLogs = gone(logs), goneItems = gone(items);
    _cache.notes = _cache.notes.filter(n => !goneNotes.has(n.id));
    _cache.customers = _cache.customers.filter(c => !goneCust.has(c.id));
    _cache.jobs = _cache.jobs.filter(j => !goneJobs.has(j.id));
    _cache.timelogs = _cache.timelogs.filter(t => !goneLogs.has(t.id));
    _cache.priceItems = _cache.priceItems.filter(i => !goneItems.has(i.id));

    // ---- settings the seed added ----
    const { employees, keywords, vendorIds } = p.settings;
    let settingsChanged = false;
    if (employees.length) {
      const emps = Array.isArray(_cache.settings.employees) ? _cache.settings.employees : [];
      _cache.settings = {
        ..._cache.settings,
        employees: emps.filter(e => !employees.includes(typeof e === 'string' ? e : e.name)),
      };
      settingsChanged = true;
    }
    if (keywords.length) {
      const kws = Array.isArray(_cache.settings.keywords) ? _cache.settings.keywords : [];
      _cache.settings = { ..._cache.settings, keywords: kws.filter(k => !keywords.includes(k)) };
      settingsChanged = true;
    }
    if (_cache.settings.demoSeed) {
      // null, not delete: this goes out with { merge: true }, which would leave
      // an omitted key sitting on the server.
      _cache.settings = { ..._cache.settings, demoSeed: null };
      settingsChanged = true;
    }
    if (settingsChanged) {
      persistSettings('unseed.settings');
    }
    // Vendor columns live in the price config, and dropping a column has to
    // drop its cells from every REMAINING row too, or the deleted vendor's
    // prices sit there invisibly and come back if the column is re-added.
    if (vendorIds.length) {
      const cfg = this.getPriceConfig();
      await this.savePriceConfig({ vendors: cfg.vendors.filter(v => !vendorIds.includes(v.id)) });
      for (const item of _cache.priceItems.slice()) {
        if (!item.cells) continue;
        const cells = { ...item.cells };
        let touched = false;
        for (const vid of vendorIds) {
          if (vid in cells) { delete cells[vid]; touched = true; }
        }
        if (touched) await this.savePriceItem(item.id, { cells });
      }
    }

    emit();
    for (const n of notes) tracked(deleteDoc(doc(notesCol(), n.id))).catch(err => console.warn("unseed.note", err));
    for (const c of customers) tracked(deleteDoc(doc(customersCol(), c.id))).catch(err => console.warn("unseed.customer", err));
    for (const j of jobs) { tracked(deleteDoc(doc(jobsCol(), j.id))).catch(err => console.warn("unseed.job", err)); syncBusySlot(j.id, null); }
    for (const t of logs) tracked(deleteDoc(doc(timelogsCol(), t.id))).catch(err => console.warn("unseed.timelog", err));
    for (const i of items) tracked(deleteDoc(doc(priceItemsCol(), i.id))).catch(err => console.warn("unseed.priceItem", err));
    return p.counts;
  },

  isOrgEmpty() {
    return _cache.notes.length === 0 && _cache.customers.length === 0;
  },

  // ---------- Aggregator ----------
  aggregateParagraphsByKeyword(keyword) {
    if (!keyword) return [];
    const kwLower = keyword.toLowerCase();
    const results = [];
    const alive = new Set(this.liveCustomers().map(c => c.id));   // looked up once, not once per note (v2026.12.31-0756)
    for (const note of this.liveNotes()) {
      // General notes (no customerId) ARE aggregated — the app labels them
      // with the note title (plus the owner's name when it isn't the viewer's).
      if (note.customerId && _customersReady && !alive.has(note.customerId)) {
        // Orphaned note — skip it in aggregation results.
        // The app will prompt the user to delete or ignore orphaned notes.
        continue;
      }
      if (!(note.body || "").toLowerCase().includes(kwLower)) continue;
      const lines = (note.body || "").split("\n");
      let i = 0;
      while (i < lines.length) {
        const line = lines[i];
        const lineLower = line.trimStart().toLowerCase();
        if (lineLower.startsWith(kwLower)) {
          const next = lineLower[kwLower.length];
          if (next === undefined || !/[a-z0-9]/.test(next)) {
            let paraLines = [];
            let j = i;
            while (j < lines.length && lines[j].trim() !== "") {
              paraLines.push(lines[j]);
              j++;
            }
            results.push({
              noteId: note.id, customerId: note.customerId || null,
              paragraph: paraLines.join("\n"), updated: note.updated,
            });
            i = j;
            continue;
          }
        }
        i++;
      }
    }
    results.sort((a, b) => new Date(b.updated).getTime() - new Date(a.updated).getTime());
    return results;
  },

  listOrphanedNotes() {
    if (!_customersReady) return [];
    const alive = new Set(this.liveCustomers().map(c => c.id));
    return this.liveNotes().filter(n => n.customerId && !alive.has(n.customerId));
  },

  // ---------- Settings ----------
  getSettings() { return { ...DEFAULT_SETTINGS, ..._cache.settings }; },
  // Update a setting in the local cache only (instant UI), leaving the
  // Firestore write to a later writeSettings() — used by the debounced
  // home-screen steppers so rapid taps cost one write, not one per tap.
  setSettingLocal(key, value) {
    _cache.settings = { ...DEFAULT_SETTINGS, ..._cache.settings, [key]: value };
    emit();
  },
  async writeSettings() {
    // Not awaited — see the note in saveJob.
    persistSettings('writeSettings');
  },

  async setSetting(key, value) {
    _cache.settings = { ...DEFAULT_SETTINGS, ..._cache.settings, [key]: value };
    emit();
    // Not awaited — see the note in saveJob.
    persistSettings('setSetting');
  },

  // ---------- Members ----------
  listMembers() {
    const r = pvRole();
    if (pv() && r !== 'admin' && r !== 'bookkeeper') {
      const who = pvPerson();
      return who ? _cache.members.filter(m => m.uid === who) : [];   // only their own (v2026.11.27-0333)
    }
    return _cache.members.slice();
  },

  assignUsersToNote(noteId, uids) {
    const i = _cache.notes.findIndex(n => n.id === noteId);
    if (i === -1) return;
    const note = _cache.notes[i];
    // Refresh the denormalized customer name at share time
    const customerName = note.customerId ? this.getCustomerNameSnapshot(note.customerId) : (note.customerName || '');
    const next = { ...note, assignedTo: uids, customerName };
    _cache.notes[i] = next;
    emit();
    tracked(setDoc(doc(notesCol(), noteId), stripId(next))).catch(err => console.warn("assignUsersToNote", err));
  },

  // One-time catch-up: stamp customerName onto already-shared notes that lack it.
  backfillAssignedCustomerNames() {
    if (_role !== 'admin') return;
    _cache.notes.forEach((n, idx) => {
      if (!n.customerId || n.isDefault) return;
      if (!Array.isArray(n.assignedTo) || n.assignedTo.length === 0) return;
      const name = this.getCustomerNameSnapshot(n.customerId);
      if ((n.customerName || '') === name) return;
      const updated = { ...n, customerName: name };
      _cache.notes[idx] = updated;
      tracked(setDoc(doc(notesCol(), n.id), stripId(updated))).catch(err => console.warn("backfill customerName", err));
    });
  },
  getMember(uid) { return _cache.members.find(m => m.uid === uid) || null; },
  // SEEN (v2026.12.12-0659): { uid: ISO time } for one note. An employee or customer opening a note shared
  // with them writes only their own time, at most once an hour per note.
  noteSeenAt(noteId) { return (_cache.noteSeen && _cache.noteSeen[noteId]) || {}; },
  markNoteSeen(noteId) {
    if (!noteId || !_orgId || !_uid || pv() || (_role !== 'employee' && _role !== 'customer')) return;
    const n = _cache.notes.find(x => x.id === noteId);
    if (!n || !Array.isArray(n.assignedTo) || !n.assignedTo.includes(_uid)) return;
    let at = {};
    try { at = JSON.parse(localStorage.getItem('na-seen-at') || '{}') || {}; } catch (e) {}
    if (Date.now() - (Number(at[noteId]) || 0) < 3600000) return;
    at[noteId] = Date.now();
    const keep = Object.entries(at).sort((a, b) => b[1] - a[1]).slice(0, 200);
    try { localStorage.setItem('na-seen-at', JSON.stringify(Object.fromEntries(keep))); } catch (e) {}
    setDoc(doc(noteSeenCol(), noteId), { [_uid]: nowIso() }, { merge: true }).catch(err => console.warn('markNoteSeen', err));
  },

  // Which getting-started cards this PERSON has dismissed, kept on their own
  // member doc rather than in org settings. Two admins of a new company each
  // get the offer and each dismiss it for themselves; and because it lives on
  // the server (streamed by the members listener) a dismissal on the phone is
  // already gone on the laptop.
  gettingStartedDismissed() {
    const me = _cache.members.find(m => m.uid === _uid);
    const gs = (me && me.gettingStarted) || {};
    return { tour: !!gs.tour, sample: !!gs.sample };
  },
  async dismissGettingStarted(card) {
    if (!_uid || !_orgId) return;
    if (card !== 'tour' && card !== 'sample') return;
    const next = { ...this.gettingStartedDismissed(), [card]: true };
    // Mirror into the cache so the card goes NOW — the listener round-trip is
    // fast but not instant, and a ✕ that visibly does nothing gets pressed again.
    const i = _cache.members.findIndex(m => m.uid === _uid);
    if (i !== -1) _cache.members[i] = { ..._cache.members[i], gettingStarted: next };
    emit();
    // Not awaited — see the note in saveJob.
    tracked(setDoc(doc(membersCol(), _uid), { gettingStarted: next }, { merge: true }))
      .catch(err => console.warn('dismissGettingStarted', err));
  },

  async updateMemberRole(memberUid, role) {
    const ref = doc(membersCol(), memberUid);
    await setDoc(ref, { role }, { merge: true });
  },

  async removeMember(memberUid) {
    const gone = _cache.members.find(m => m.uid === memberUid);
    await deleteDoc(doc(membersCol(), memberUid));
    // Clear any invite still on file for their email (v2026.11.10-2012), or they
    // could use it to walk back in. Not awaited and allowed to fail: with no
    // row there the rules refuse the delete, which is the normal case.
    if (gone && gone.email) {
      const key = emailKeyOf(gone.email);
      deleteDoc(doc(db, `inviteLookup/${key}`)).catch(() => {});
      deleteDoc(doc(invitesCol(), key)).catch(() => {});
    }
    // Un-share: strip their uid from all notes' assignedTo (edits the field only — nothing is deleted)
    this.unassignUidFromAllNotes(memberUid);
    // Best-effort: clear their user pointer if it points to this org.
    // NOTE: firestore.rules only allow the user themselves to write users/{uid},
    // so this usually fails — harmless under invite-only (stale pointer still gets "no access").
    try {
      const userSnap = await getDoc(doc(db, `users/${memberUid}`));
      if (userSnap.exists() && userSnap.data().orgId === _orgId) {
        await deleteDoc(doc(db, `users/${memberUid}`));
      }
    } catch (e) {
      console.warn('removeMember: could not clear user pointer (expected under current rules)', e);
    }
  },

  // Remove a uid from every note's assignedTo list. Field edit only; no deletions.
  unassignUidFromAllNotes(memberUid) {
    _cache.notes.forEach((n, idx) => {
      if (!Array.isArray(n.assignedTo) || !n.assignedTo.includes(memberUid)) return;
      const updated = { ...n, assignedTo: n.assignedTo.filter(u => u !== memberUid) };
      _cache.notes[idx] = updated;
      tracked(setDoc(doc(notesCol(), n.id), stripId(updated))).catch(err => console.warn("unassign", err));
    });
    emit();
  },

  // Sweep: drop uids that are no longer members from all assignedTo lists.
  // (assignedTo only ever contains member uids — the assign modal lists members,
  // and employee self-assignment requires membership — so this is safe.)
  cleanupOrphanedAssignments() {
    // An empty list means "not loaded yet", never "everyone left" — the admin
    // running this is a member themselves.
    if (_role !== 'admin' || !_membersLoaded || !_cache.members.length) return;
    const memberUids = new Set(_cache.members.map(m => m.uid));
    _cache.notes.forEach((n, idx) => {
      if (!Array.isArray(n.assignedTo) || n.assignedTo.length === 0) return;
      const kept = n.assignedTo.filter(u => memberUids.has(u));
      if (kept.length === n.assignedTo.length) return;
      const updated = { ...n, assignedTo: kept };
      _cache.notes[idx] = updated;
      tracked(setDoc(doc(notesCol(), n.id), stripId(updated))).catch(err => console.warn("cleanup assignments", err));
    });
    emit();
  },

  // Sweep: admins/bookkeepers see every note, so their uids don't belong in
  // assignedTo lists. Strips them from all notes (field edit only; no deletions).
  cleanupElevatedAssignments() {
    if (_role !== 'admin') return;
    const elevated = new Set(
      _cache.members.filter(m => m.role === 'admin' || m.role === 'bookkeeper').map(m => m.uid)
    );
    if (elevated.size === 0) return;
    _cache.notes.forEach((n, idx) => {
      if (!Array.isArray(n.assignedTo) || n.assignedTo.length === 0) return;
      const kept = n.assignedTo.filter(u => !elevated.has(u));
      if (kept.length === n.assignedTo.length) return;
      const updated = { ...n, assignedTo: kept };
      _cache.notes[idx] = updated;
      tracked(setDoc(doc(notesCol(), n.id), stripId(updated))).catch(err => console.warn("cleanup elevated assignments", err));
    });
    emit();
  },

  // ---------- Invites ----------
  listInvites() { return _cache.invites.slice(); },

  async inviteUser(email, role) {
    if (!email || !role) return;
    const emailKey = emailKeyOf(email);
    const clean = cleanEmail(email);
    const batch = writeBatch(db);
    // Store in org's invites collection
    batch.set(doc(invitesCol(), emailKey), { email: clean, role, invitedAt: nowIso(), invitedBy: _uid });
    // Store lookup so sign-in can find it
    batch.set(doc(db, `inviteLookup/${emailKey}`), { orgId: _orgId, role, email: clean });
    await batch.commit();
  },

  // Invite someone to start THEIR OWN COMPANY — a separate org they administer,
  // with none of your data in it. The lookup row names no target org, because
  // the org doesn't exist yet; resolveOrg creates it when they first sign in.
  //
  // A copy goes in this org's invites collection purely so it appears in your
  // pending list and can be cancelled. It is NOT an invitation to join here,
  // and the sign-in path never reads it — hence role:'admin' AND kind:'newOrg',
  // so anything that treats it as an ordinary invite still shows something
  // sensible rather than a blank.
  async inviteNewOrg(email, companyName) {
    if (!email) return;
    if (!this.canInviteNewOrg()) {
      const err = new Error('Only the founder account can start a new company.');
      err.code = 'app/not-founder';
      throw err;
    }
    const emailKey = emailKeyOf(email);
    const clean = cleanEmail(email);
    const name = String(companyName || '').trim();
    // The new org's id is chosen HERE, not at sign-in, and the rules pin the
    // creation to it — so one invite buys exactly one company.
    const newOrgId = uid();
    const expiresAt = Date.now() + NEW_ORG_INVITE_DAYS * 86400000;
    const batch = writeBatch(db);
    batch.set(doc(invitesCol(), emailKey), {
      email: clean, role: 'admin', kind: 'newOrg', companyName: name,
      newOrgId, expiresAt, invitedAt: nowIso(), invitedBy: _uid,
    });
    batch.set(doc(db, `inviteLookup/${emailKey}`), {
      kind: 'newOrg', email: clean, companyName: name,
      newOrgId, expiresAt, issuedByOrg: _orgId, issuedBy: _uid,
    });
    await batch.commit();
  },

  async cancelInvite(email) {
    const emailKey = emailKeyOf(email);
    const batch = writeBatch(db);
    batch.delete(doc(invitesCol(), emailKey));
    batch.delete(doc(db, `inviteLookup/${emailKey}`));
    await batch.commit();
  },

  // ---------- Bulk import ----------
  async importCustomers(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return { created: 0, skipped: 0 };
    const batch = writeBatch(db);
    const now = nowIso();
    let created = 0, skipped = 0;
    // Anyone already here word for word is left out, and so is a line repeated in the list.
    const have = new Set(this.liveNotes().filter(n => n.isDefault && n.customerId).map(n => this.copyKey(n.body)));
    for (const row of rows) {
      const body = (row && typeof row.body === "string") ? row.body : "";
      if (!body.trim()) continue;
      const key = this.copyKey(body);
      if (have.has(key)) { skipped++; continue; }
      have.add(key);
      const cid = uid();
      const nid = uid();
      const customer = { created: now, updated: now };
      const note = { body, customerId: cid, isDefault: true, assignedTo: [], created: now, updated: now };
      batch.set(doc(customersCol(), cid), customer);
      batch.set(doc(notesCol(), nid), note);
      _cache.customers.push({ id: cid, ...customer });
      _cache.notes.push({ id: nid, ...note });
      created++;
    }
    if (!created) return { created, skipped };
    emit();
    try { await batch.commit(); } catch (e) { console.warn("importCustomers batch", e); }
    return { created, skipped };
  },

  // ---------- Migration from old users/{uid}/ path ----------
  async maybeMigrateFromOldPath(userId) {
    // Only migrate if org has no notes/customers yet
    if (_cache.notes.length > 0 || _cache.customers.length > 0) return false;

    const oldNotesSnap = await step('checking for notes from an older version', getDocs(collection(db, `users/${userId}/notes`)));
    const oldCustomersSnap = await step('checking for notes from an older version', getDocs(collection(db, `users/${userId}/customers`)));
    const oldSettingsSnap = await step('checking for notes from an older version', getDoc(doc(db, `users/${userId}/settings/preferences`)));

    if (oldNotesSnap.empty && oldCustomersSnap.empty) {
      // Try localStorage migration as before
      return this._maybeMigrateFromLocalStorage();
    }

    const batch = writeBatch(db);
    for (const d of oldCustomersSnap.docs) {
      batch.set(doc(customersCol(), d.id), d.data());
    }
    for (const d of oldNotesSnap.docs) {
      const data = d.data();
      batch.set(doc(notesCol(), d.id), { assignedTo: [], ...data });
    }
    if (oldSettingsSnap.exists()) {
      batch.set(settingsDoc(), oldSettingsSnap.data());
    }
    try {
      await batch.commit();
      return true;
    } catch (e) {
      console.warn("migration from old path failed", e);
      return false;
    }
  },

  async _maybeMigrateFromLocalStorage() {
    const raw = localStorage.getItem("note-aggregator/v1");
    if (!raw) return false;
    let parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return false; }
    if (!parsed || (!Array.isArray(parsed.notes) && !Array.isArray(parsed.customers))) return false;
    const batch = writeBatch(db);
    for (const c of parsed.customers || []) {
      batch.set(doc(customersCol(), c.id), { created: c.created || nowIso(), updated: c.updated || nowIso() });
    }
    for (const n of parsed.notes || []) {
      batch.set(doc(notesCol(), n.id), {
        body: n.body || "", customerId: n.customerId || null,
        isDefault: !!n.isDefault, assignedTo: [],
        created: n.created || nowIso(), updated: n.updated || nowIso(),
      });
    }
    const oldRecent = parseInt(localStorage.getItem("note-aggregator/recent-count"), 10);
    const oldAgg = parseInt(localStorage.getItem("note-aggregator/aggregator-count"), 10);
    const oldKwsRaw = localStorage.getItem("note-aggregator/keywords");
    const oldOrderRaw = localStorage.getItem("note-aggregator/pinned-order");
    const oldSort = localStorage.getItem("note-aggregator/customer-sort");
    const newSettings = { ...DEFAULT_SETTINGS };
    if (!Number.isNaN(oldRecent)) newSettings.recentCount = oldRecent;
    if (!Number.isNaN(oldAgg)) newSettings.aggregatorCount = oldAgg;
    if (oldKwsRaw) { try { newSettings.keywords = JSON.parse(oldKwsRaw); } catch {} }
    if (oldOrderRaw) {
      try {
        const p = JSON.parse(oldOrderRaw);
        if (Array.isArray(p)) newSettings.pinnedOrder = p;
      } catch {
        if (oldOrderRaw === "aggregator-first") newSettings.pinnedOrder = ["aggregator", "recent", "notes"];
      }
    }
    if (oldSort === "alpha" || oldSort === "recent") newSettings.customerSort = oldSort;
    batch.set(settingsDoc(), newSettings);
    try {
      await batch.commit();
      localStorage.removeItem("note-aggregator/v1");
      return true;
    } catch (e) {
      console.warn("localStorage migration failed", e);
      return false;
    }
  },
};

// Every user-facing write, refused while previewing (v2026.11.27-0333): nothing is saved
// under the wrong person. Async ones resolve to null; sync ones return null.
// The app hides the + buttons and makes the editor read-only in preview, so the
// sync creators aren't reachable in normal use.
const PREVIEW_BLOCKED = [
  'setOrgName', 'saveUserPrefs', 'createNote', 'updateNote', 'deleteNote', 'assignNoteToCustomer',
  'createCustomer', 'deleteCustomer', 'restoreFromTrash', 'purgeFromTrash',
  'savePriceConfig', 'addPriceVendor', 'updatePriceVendor', 'renamePriceVendor', 'removePriceVendor', 'addPriceItem',
  'setPriceItemOrders', 'savePriceItem', 'reorderPriceItem', 'removePriceItem', 'addPriceEntry',
  'restorePriceItem', 'restorePriceVendor', 'restorePriceEntry', 'removePriceEntry',
  'setCustomerHours', 'saveJob', 'renameEmployee', 'relinkJobEmployeeUids', 'deleteJob',
  'applyRestore', 'seedSampleData', 'removeSampleData', 'setSettingLocal', 'writeSettings', 'setSetting',
  'assignUsersToNote', 'dismissGettingStarted', 'updateMemberRole', 'removeMember',
  'inviteUser', 'inviteNewOrg', 'cancelInvite', 'importCustomers',
  'saveInvoice', 'deleteInvoice', 'restoreInvoice', 'saveInvoiceLook', 'saveCustInvoice', 'deleteCustInvoice',
  'saveBill', 'deleteBill',   // v2026.12.17-2120
  'saveMyHours',   // v2026.12.19-1046
];
PREVIEW_BLOCKED.forEach(name => {
  const fn = Storage[name];
  if (typeof fn !== 'function') return;
  const isAsync = fn.constructor && fn.constructor.name === 'AsyncFunction';
  Storage[name] = function (...args) {
    if (pv()) {
      if (_onPreviewBlocked) { try { _onPreviewBlocked(name); } catch (e) {} }
      return isAsync ? Promise.resolve(null) : null;
    }
    return fn.apply(this, args);
  };
});

function stripId(rec) {
  const { id, ...rest } = rec;
  return rest;
}
