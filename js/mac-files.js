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
  async send(rec, customerName, create) {
    let sha256 = '';
    if (rec.blob.size <= 200 * 1024 * 1024 && globalThis.crypto && crypto.subtle) {
      const d = await crypto.subtle.digest('SHA-256', await rec.blob.arrayBuffer());
      sha256 = [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join('');
    }
    const r = await json('/upload', { wait: 0, body: rec.blob.type ? rec.blob : new Blob([rec.blob], { type: 'application/octet-stream' }), q: {
      customer: rec.customerId, id: 'jp-' + rec.id, name: rec.name, path: rec.mac.path || '', sha256,
      mtime: rec.mac.mtime || 0, customerName, create: create ? 1 : 0,
    } });
    if (r.size !== rec.blob.size || (sha256 && r.sha256 !== sha256)) throw new MacError('damaged');
    return r;
  },
};

// ---------- which folder is whose ----------
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const COMMON = new Set(('the and of in on at a st street rd road ave avenue dr drive cres crescent ct court pl place way lane ln blvd hwy highway '
  + 'unit suite bc canada kelowna vernon west north south east inc ltd corp company co phone email').split(' '));
const words = (s) => plain(s).split(' ').filter(Boolean);

// Sure matches only: the same name, or a folder holding the customer's whole name (two words or
// more), with nobody else and no other folder it could be. customers: [{ id, name, address }].
export function sureMatches(customers, folders, matches) {
  const taken = new Set(Object.values(matches));
  const F = folders.map(f => ({ f, p: plain(f), w: new Set(words(f)) }));
  const C = customers.map(c => ({ c, p: plain(c.name), w: words(c.name) })).filter(x => x.p);
  const holds = (f, c) => c.w.length > 1 && c.w.every(w => f.w.has(w));
  const out = {};
  for (const c of C) {
    if (matches[c.c.id]) continue;
    const same = F.filter(f => f.p === c.p);
    const hits = same.length ? same : F.filter(f => holds(f, c));
    if (hits.length !== 1 || taken.has(hits[0].f)) continue;
    const others = C.filter(o => o !== c && (o.p === c.p || o.p === hits[0].p || (!same.length && holds(hits[0], o))));
    if (!others.length) out[c.c.id] = hits[0].f;
  }
  return out;
}
// Folders that might be this customer's, likeliest first: shared names, then the address.
export function likelyFolders(customer, folders, matches, max = 5) {
  const name = new Set(words(customer.name).filter(w => w.length > 1 && !COMMON.has(w)));
  const addr = new Set(words(customer.address).filter(w => w.length > 2 && !COMMON.has(w) && !name.has(w)));
  const F = folders.map(f => ({ f, w: new Set(words(f)) }));
  const seen = {};
  F.forEach(x => x.w.forEach(w => { seen[w] = (seen[w] || 0) + 1; }));
  const taken = new Set(Object.entries(matches).filter(([id]) => id !== customer.id).map(([, f]) => f));
  return F.map(x => {
    let score = 0, n = 0, a = 0;
    x.w.forEach(w => {
      const rare = 1 / Math.sqrt(seen[w]);
      if (name.has(w)) { score += 3 * rare; n++; } else if (addr.has(w)) { score += rare; a++; }
    });
    return { f: x.f, score: taken.has(x.f) ? score / 2 : score, fits: n > 0 || a > 1 };
  }).filter(x => x.fits).sort((x, y) => y.score - x.score || x.f.localeCompare(y.f)).slice(0, max).map(x => x.f);
}
