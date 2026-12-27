// mac-files.js — the company's customer folders on a Mac mini, reached over Tailscale.
// The other half is a small program on the Mac that checks the sign-in on every request;
// this file only talks to it. The sign-in token is sent to a *.ts.net address and nowhere else.
import { auth } from "./firebase-init.js";

let _base = '';

export class MacError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status || 0; }
}

// 'https://name.tailnet.ts.net:8443' from whatever was pasted, or '' if it isn't one.
export function macAddress(text) {
  let u;
  try { u = new URL(String(text || '').trim()); } catch (e) { return ''; }
  return u.protocol === 'https:' && !u.username && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/i.test(u.hostname) ? u.origin : '';
}

async function call(route, { q, body, wait = 12000, retry = true, signal } = {}) {
  if (!_base) throw new MacError('off');
  if (!auth.currentUser) throw new MacError('sign-in');
  const stop = new AbortController();
  if (signal) { if (signal.aborted) throw new MacError('cancelled'); signal.addEventListener('abort', () => stop.abort(), { once: true }); }
  const timer = wait ? setTimeout(() => stop.abort(), wait) : 0;
  try {
    let resp;
    try {
      const token = await auth.currentUser.getIdToken(!retry);
      const json = body && !(body instanceof Blob);
      resp = await fetch(`${_base}${route}${q ? '?' + new URLSearchParams(q) : ''}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': json ? 'application/json' : 'application/octet-stream' } : {}) },
        body: json ? JSON.stringify(body) : body,
        signal: stop.signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
      });
    } catch (e) { throw new MacError(signal && signal.aborted ? 'cancelled' : 'offline'); }
    if (resp.status === 401 && retry) return await call(route, { q, body, wait, retry: false, signal });
    if (!resp.ok) {
      const d = await resp.json().catch(() => ({}));
      // An answer that isn't from our program (Tailscale's own 502 while the Mac restarts).
      throw new MacError(d.error || 'offline', resp.status);
    }
    return resp;
  } finally { clearTimeout(timer); }
}
const json = async (route, opts) => {
  const r = await call(route, opts);
  try { return await r.json(); } catch (e) { throw new MacError('offline'); }
};
const blob = async (route, opts) => {
  const r = await call(route, opts);
  try { return await r.blob(); } catch (e) { throw new MacError('offline'); }
};

export const MacFiles = {
  setAddress(a) { _base = macAddress(a); },
  health() { return json('/health'); },
  folders() { return json('/folders'); },
  setMatches(set, onlyNew = false) { return json('/match', { body: { set, onlyNew } }); },
  makeFolder(customer, customerName) { return json('/match', { body: { set: {}, create: { customer, customerName } } }); },
  list(customer, path = '') { return json('/list', { q: { customer, path } }); },
  preview(customer, f) { return blob('/preview', { q: { customer, path: f.path, v: f.mtime }, wait: 60000 }); },
  // Whole files have no time limit, but one that stops arriving for a minute is given up.
  // Hands over the original in parts of about 8 MB; resolves once every byte has come.
  async download(customer, f, { signal, onPart, onBytes }) {
    const stop = new AbortController();
    if (signal) { if (signal.aborted) stop.abort(); else signal.addEventListener('abort', () => stop.abort(), { once: true }); }
    let idle = 0, got = 0, held = [], size = 0;
    const alive = () => { clearTimeout(idle); idle = setTimeout(() => stop.abort(), 60000); };
    const failed = () => new MacError(signal && signal.aborted ? 'cancelled' : 'offline');
    alive();
    try {
      const resp = await call('/file', { q: { customer, path: f.path }, wait: 0, signal: stop.signal });
      const reader = resp.body.getReader();
      for (;;) {
        let r;
        try { r = await reader.read(); } catch (e) { throw failed(); }
        if (r.done) break;
        alive();
        held.push(r.value); size += r.value.length; got += r.value.length;
        if (onBytes) onBytes(r.value.length);
        if (size >= 8 * 1024 * 1024) { const b = new Blob(held); held = []; size = 0; await onPart(b); }
      }
      if (got !== f.size) throw failed();
      if (size || !got) await onPart(new Blob(held));
    } catch (e) {
      stop.abort();
      if (e instanceof MacError && e.code === 'cancelled') throw failed();
      throw e;
    } finally { clearTimeout(idle); }
  },
  remove(customer, path) { return json('/delete', { body: { customer, path } }); },
  restore(trashId) { return json('/restore', { body: { trashId } }); },
  // Sends one waiting file. Resolves only when the Mac has reported the same size and, up to
  // 200 MB, the same fingerprint. Sending the same record again never makes a second copy.
  async send(rec) {
    let sha256 = '';
    if (rec.blob.size <= 200 * 1024 * 1024 && globalThis.crypto && crypto.subtle) {
      const d = await crypto.subtle.digest('SHA-256', await rec.blob.arrayBuffer());
      sha256 = [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join('');
    }
    const r = await json('/upload', { wait: 0, body: rec.blob.type ? rec.blob : new Blob([rec.blob], { type: 'application/octet-stream' }), q: {
      customer: rec.customerId, id: 'jp-' + rec.id, name: rec.name, path: rec.mac.path || '', sha256,
      mtime: rec.mac.mtime || 0,
    } });
    if (r.size !== rec.blob.size || (sha256 && r.sha256 !== sha256)) throw new MacError('damaged');
    return r;
  },
};

// ---------- which folder is whose ----------
// Folders were named by hand, mostly "first name + street name" ("Tracey Okaview", "Sukh on
// McKenzie", "Kimberley 1034 Emslie St"). Why these rules: docs/customers.md.
// customers: [{ id, name, address, streets: [{ number, name }] }] — address is loose text, for
// suggestions; streets are the clearly read ones, and only those can match by themselves.
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const SHORT = { lk: 'lake', mt: 'mount', mtn: 'mountain', ok: 'okanagan', cr: 'cres', crescent: 'cres' };
const words = (s) => plain(s).split(' ').filter(Boolean).map(w => SHORT[w] || w);
const LINK = new Set('on at in the of'.split(' '));
const TYPES = new Set(('st street rd road ave av avenue dr drive way ln lane ct court crt pl place cres blvd boulevard hwy highway tr trl trail '
  + 'terr terrace close loop mews cir circle pkwy parkway sq square cmn common sideroad gdns').split(' '));
const COMMON = new Set([...LINK, ...TYPES, ...('and a unit suite bc canada kelowna vernon west north south east inc ltd corp company co phone email mr mrs ms').split(' ')]);
const tokenCache = new Map();
function folderWords(f) {
  let w = tokenCache.get(f);
  if (!w) { if (tokenCache.size > 5000) tokenCache.clear(); w = words(f); tokenCache.set(f, w); }
  return w;
}
// "Lower Glenrosa Rd N" → ['lower', 'glenrosa']. Null when nothing distinctive is left.
function streetCore(name) {
  const w = words(name);
  while (w.length && /^(n|s|e|w|ne|nw|se|sw|north|south|east|west)$/.test(w[w.length - 1])) w.pop();
  if (w.length > 1 && TYPES.has(w[w.length - 1])) w.pop();
  return w.some(x => x.length > 2 && /[a-z]/.test(x) && !TYPES.has(x)) ? w : null;
}
// First names: the first word, the one after "and" ("Dan & Rose Smith"), or after a comma ("Smith, Dan").
function firstNames(name) {
  const w = words(String(name || '').includes(',') ? String(name).split(',').slice(1).join(' ') || name : name).filter(x => !/^(mr|mrs|ms)$/.test(x));
  const out = [w[0], ...w.filter((x, i) => i && w[i - 1] === 'and')];
  return out.filter(x => x && x.length > 1 && /[a-z]/.test(x) && !COMMON.has(x));
}
// Does the folder read as this person at this street? The street name must stand on its own there:
// "Barb Shannon Lake" is not Barb on Lake Ave, nor "Harold Lake Country" Harold on it.
function atStreet(F, c) {
  return c.streets.some(s => {
    for (let i = 1; i + s.core.length <= F.length; i++) {
      if (!s.core.every((w, k) => F[i + k] === w)) continue;
      let b = i;
      const nums = [];
      while (b > 0 && /^\d+[a-z]?$/.test(F[b - 1])) nums.unshift(F[--b]);
      const before = F.slice(0, b), prev = before[before.length - 1], next = F[i + s.core.length];
      if (!before.some(w => c.first.includes(w))) continue;
      if (!(LINK.has(prev) || c.all.has(prev) || before[before.length - 2] === 'and' || (prev.length === 1 && c.initials.has(prev)))) continue;
      if (next && !(TYPES.has(next) || LINK.has(next) || c.all.has(next))) continue;
      if (nums.length) {   // a house number in the folder has to agree: "1034", or "949-951"
        const n = parseInt(s.number, 10), N = nums.map(x => parseInt(x, 10));
        if (!(N.includes(n) || (N.length === 2 && N[0] < N[1] && String(N[0]).length === String(N[1]).length && n > N[0] && n < N[1]))) continue;
      }
      return true;
    }
    return false;
  });
}
// Sure matches only: { customerId: { folder, why: 'name' | 'street' } }. The same name; or a folder
// holding the whole name (two words or more), or the first name and street. And only when no other
// folder, and no other customer, could be meant.
export function sureMatches(customers, folders, matches) {
  const taken = new Set(Object.values(matches));
  const F = folders.map(f => ({ f, p: plain(f), w: folderWords(f), set: new Set(folderWords(f)) }));
  const C = customers.map(c => {
    const w = words(c.name);
    return { id: c.id, p: plain(c.name), w, all: new Set(w), initials: new Set(w.slice(1).map(x => x[0])), first: firstNames(c.name),
      streets: (c.streets || []).map(s => ({ number: s.number, core: streetCore(s.name) })).filter(s => s.core) };
  }).filter(c => c.p);
  const byName = new Map();
  F.forEach(f => byName.set(f.p, [...(byName.get(f.p) || []), f]));
  const fits = new Map(C.map(c => {
    const same = byName.get(c.p);
    // "Dave Chase" could also be Dave on Chase, so a folder for this customer's street still counts against it.
    if (same) return [c, [...same.map(f => ({ f, why: 'name' })), ...F.filter(f => !same.includes(f) && atStreet(f.w, c)).map(f => ({ f, why: 'street' }))]];
    const full = c.w.length > 1;
    return [c, F.map(f => ({ f, why: full && c.w.every(w => f.set.has(w)) ? 'name' : atStreet(f.w, c) ? 'street' : '' })).filter(x => x.why)];
  }));
  const wanted = new Map();
  fits.forEach(hits => hits.forEach(x => wanted.set(x.f.f, (wanted.get(x.f.f) || 0) + 1)));
  const out = {};
  fits.forEach((hits, c) => {
    if (matches[c.id] || hits.length !== 1 || taken.has(hits[0].f.f) || wanted.get(hits[0].f.f) > 1) return;
    out[c.id] = { folder: hits[0].f.f, why: hits[0].why };
  });
  return out;
}
// What a new folder is called to begin with, in the way the others are named: "Tracey Okaview" for
// Tracey Pugliese at 1450 Okaview Rd. A longer or business name is kept whole. No street: the name.
export function newFolderName(customer) {
  const name = String(customer.name || '').trim() || 'Customer', street = (customer.streets || [])[0];
  if (!street || !streetCore(street.name)) return name;
  const s = String(street.name).trim().split(/\s+/), low = (x) => x.toLowerCase().replace(/\./g, '');
  while (s.length > 1 && /^(n|s|e|w|ne|nw|se|sw|north|south|east|west)$/.test(low(s[s.length - 1]))) s.pop();
  if (s.length > 1 && (TYPES.has(low(s[s.length - 1])) || low(s[s.length - 1]) === 'cr' || low(s[s.length - 1]) === 'crescent')) s.pop();
  const given = name.includes(',') ? name.split(',').slice(1).join(' ').trim() || name : name;
  const couple = given.split(/\s+(?:and|&)\s+/i);
  const first = couple.length === 2 ? `${couple[0].split(/\s+/)[0]} and ${couple[1].split(/\s+/)[0]}`
    : given.split(/\s+/).length <= 2 && !/['’]s\b/i.test(given.split(/\s+/)[0]) ? given.split(/\s+/)[0] : given;
  return `${first} ${s.join(' ')}`;
}
// One slip of the finger apart: a letter changed, missing, added, or two swapped ("Okaview", "Oakview").
function slip(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 5) return false;
  let i = 0, x = a.length, y = b.length;
  while (i < x && i < y && a[i] === b[i]) i++;
  while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; }
  return (x - i <= 1 && y - i <= 1) || (x - i === 2 && y - i === 2 && a[i] === b[i + 1] && a[i + 1] === b[i]);
}
// Folders that might be this customer's, likeliest first: shared names, then the address.
let vocab = { folders: null };
function vocabOf(folders) {   // word → the folders with it; made once per list, as this runs for every customer
  if (vocab.folders === folders) return vocab;
  const at = new Map();
  folders.forEach((f, i) => new Set(folderWords(f)).forEach(w => { if (!at.has(w)) at.set(w, []); at.get(w).push(i); }));
  return (vocab = { folders, at, list: [...at.keys()] });
}
export function likelyFolders(customer, folders, matches, max = 5) {
  const v = vocabOf(folders);
  const name = new Set(words(customer.name).filter(w => w.length > 1 && !COMMON.has(w)));
  const addr = new Set();
  (customer.streets || []).forEach(s => { (streetCore(s.name) || []).forEach(w => addr.add(w)); if (s.number) addr.add(plain(s.number)); });
  const street = new Set(addr);
  words(customer.address).forEach(w => addr.add(w));
  addr.forEach(w => { if (w.length < 3 || COMMON.has(w) || name.has(w)) addr.delete(w); });
  const S = new Map();
  const count = (w, kind, by) => {
    const list = v.at.get(w), rare = by / Math.sqrt(list.length);
    list.forEach(i => { const x = S.get(i) || { n: 0, a: 0, score: 0 }; if (kind === 'n') { x.n++; x.score += 3 * rare; } else { x.a++; x.score += (street.has(kind) ? 2 : 1) * rare; } S.set(i, x); });
  };
  name.forEach(w => { if (v.at.has(w)) count(w, 'n', 1); v.list.forEach(x => { if (slip(w, x) && !name.has(x)) count(x, 'n', 0.5); }); });
  addr.forEach(w => { if (v.at.has(w)) count(w, w, 1); else if (street.has(w)) v.list.forEach(x => { if (slip(w, x) && !name.has(x)) count(x, w, 0.5); }); });
  const taken = new Set(Object.entries(matches).filter(([id]) => id !== customer.id).map(([, f]) => f));
  return [...S].filter(([, x]) => x.n > 0 || x.a > 1).map(([i, x]) => ({ f: folders[i], score: (taken.has(folders[i]) ? 0.5 : 1) * x.score * (x.n && x.a ? 2 : 1) }))
    .sort((x, y) => y.score - x.score || x.f.localeCompare(y.f)).slice(0, max).map(x => x.f);
}
