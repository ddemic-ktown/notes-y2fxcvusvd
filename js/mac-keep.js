// mac-keep.js — what this device keeps of the Mac mini's files, so they open without it:
// folder lists, previews, and originals (stored in 8 MB parts, so a big movie never has to fit
// in memory). Everything here is a copy; the Mac has the real one. Files waiting to be SENT are
// not here but in files.js. Any failure means "not kept", never an error. Why: docs/customers.md.
const DB = 'jobpilot-mac';
let _db = null;
function open() {
  return _db || (_db = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('info');
      r.result.createObjectStore('lists');
      r.result.createObjectStore('items', { keyPath: 'key' });   // key: 'o:' original or 'p:' preview + folder/path
      r.result.createObjectStore('parts');                        // [pid, n] → Blob
    };
    r.onsuccess = () => { r.result.onclose = () => { _db = null; }; res(r.result); };
    r.onerror = () => { _db = null; rej(r.error); };
  }));
}
async function run(stores, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction(stores, mode);
    let out;
    const req = fn(...[].concat(stores).map(s => tx.objectStore(s)));
    if (req) req.onsuccess = () => { out = req.result; };
    tx.oncomplete = () => res(out);
    tx.onerror = tx.onabort = () => rej(tx.error || new Error('storage'));
  });
}
const fresh = () => ({ which: '', uid: '', folderOf: {}, pins: [] });
let info = fresh();
let items = new Map();       // key → { key, folder, path, name, type, size, mtime, used, pid, n }
let ready = null;
const partsOf = (m) => IDBKeyRange.bound([m.pid, 0], [m.pid, Infinity]);
const under = (path, dir) => !dir || path === dir || path.startsWith(dir + '/');

export const MacKeep = {
  init() {
    return ready || (ready = (async () => {
      try {
        info = { ...fresh(), ...(await run('info', 'readonly', s => s.get('info')) || {}) };
        items = new Map((await run('items', 'readonly', s => s.getAll())).map(m => [m.key, m]));
        // Parts of a download that never finished (a day old, so another window's isn't touched).
        const live = new Set([...items.values()].map(m => m.pid));
        const pids = new Set((await run('parts', 'readonly', s => s.getAllKeys())).map(k => k[0]));
        for (const pid of pids) if (!live.has(pid) && parseInt(pid, 36) < Date.now() - 86400000) await run('parts', 'readwrite', s => s.delete(partsOf({ pid })));
      } catch (e) { console.warn('kept files', e); }
    })());
  },
  saveInfo() { return run('info', 'readwrite', s => s.put(info, 'info')).catch(e => console.warn('kept info', e)); },
  // A different account, or the Mac's other folder (test copy / real): nothing kept applies.
  async context(uid, which) {
    await this.init();
    if (info.uid === uid && (!which || info.which === which)) return;
    if (info.uid || info.which) await this.clear();
    info.uid = uid; info.which = which || '';
    await this.saveInfo();
  },
  folderOf(customerId) { return info.folderOf[customerId] || ''; },
  async setFolders(matches) {
    if (JSON.stringify(matches) === JSON.stringify(info.folderOf)) return;
    info.folderOf = { ...matches };
    await this.saveInfo();
  },

  async list(folder, path) { await this.init(); return run('lists', 'readonly', s => s.get(`${folder}/${path}`)).catch(() => null); },
  // A fresh list from the Mac. Drops what it no longer has there; returns kept originals that changed.
  async saveList(folder, path, d) {
    await this.init();
    await run('lists', 'readwrite', s => s.put({ at: Date.now(), dirs: d.dirs, files: d.files }, `${folder}/${path}`)).catch(() => {});
    const pre = path ? path + '/' : '';
    const files = new Map(d.files.map(f => [f.name, f])), dirs = new Set(d.dirs.map(x => x.name));
    const drop = [], changed = [];
    for (const m of items.values()) {
      if (m.folder !== folder || !m.path.startsWith(pre)) continue;
      const rest = m.path.slice(pre.length), cut = rest.indexOf('/');
      if (cut >= 0) { if (!dirs.has(rest.slice(0, cut))) drop.push(m); continue; }
      const f = files.get(rest);
      if (f && f.mtime === m.mtime && f.size === m.fsize) continue;
      drop.push(m);
      if (f && m.key.startsWith('o:')) changed.push({ ...f, path: m.path });
    }
    await this.drop(drop);
    return changed;
  },

  original(folder, f) { const m = items.get(`o:${folder}/${f.path}`); return m && m.mtime === f.mtime && m.fsize === f.size ? m : null; },
  preview(folder, f) { const m = items.get(`p:${folder}/${f.path}`); return m && m.mtime === f.mtime && m.fsize === f.size ? m : null; },
  async blob(m) {
    try {
      const parts = await run('parts', 'readonly', s => s.getAll(partsOf(m)));
      const b = new Blob(parts, { type: m.type });
      if (parts.length !== m.n || b.size !== m.size) throw new Error('incomplete');
      m.used = Date.now();
      run('items', 'readwrite', s => s.put(m)).catch(() => {});
      return b;
    } catch (e) { await this.drop([m]); return null; }   // the browser cleared part of it
  },
  // Write in parts, then commit; until the commit nothing counts as kept.
  writer() {
    const pid = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    let n = 0, size = 0;
    return {
      async add(b) { await run('parts', 'readwrite', s => s.put(b, [pid, n])); n++; size += b.size; },
      async commit(kind, folder, f, type) {
        const m = { key: `${kind}:${folder}/${f.path}`, folder, path: f.path, name: f.name, type: type || f.type, size, fsize: f.size, mtime: f.mtime, used: Date.now(), pid, n };
        const old = items.get(m.key);
        await run('items', 'readwrite', s => s.put(m));
        items.set(m.key, m);
        if (old) run('parts', 'readwrite', s => s.delete(partsOf(old))).catch(() => {});
        return m;
      },
      abort() { return run('parts', 'readwrite', s => s.delete(partsOf({ pid }))).catch(() => {}); },
    };
  },
  async savePreview(folder, f, b) {
    const w = this.writer();
    try { await w.add(b); await w.commit('p', folder, f, b.type); } catch (e) { await w.abort(); }
  },
  async drop(list) {
    if (!list.length) return;
    list.forEach(m => { if (items.get(m.key) === m) items.delete(m.key); });
    await run(['items', 'parts'], 'readwrite', (i, p) => { list.forEach(m => { if (!items.has(m.key)) i.delete(m.key); p.delete(partsOf(m)); }); }).catch(e => console.warn('kept drop', e));
  },
  // A file deleted on the Mac from here: gone from the kept list too.
  async forget(folder, path) {
    const cut = path.lastIndexOf('/'), dir = cut < 0 ? '' : path.slice(0, cut), l = await this.list(folder, dir);
    if (l) await run('lists', 'readwrite', s => s.put({ ...l, files: l.files.filter(f => f.name !== path.slice(cut + 1)) }, `${folder}/${dir}`)).catch(() => {});
  },

  pins() { return info.pins.slice(); },
  pinFor(folder, path) { return info.pins.find(p => p.folder === folder && under(path, p.path)) || null; },
  async setPin(folder, path, on) {
    info.pins = info.pins.filter(p => !(p.folder === folder && (on ? under(p.path, path) : p.path === path)));
    if (on) info.pins.push({ folder, path });
    await this.saveInfo();
  },
  inPin(p) { return [...items.values()].filter(m => m.folder === p.folder && under(m.path, p.path)); },
  // Staying until removed: files in a kept folder, and big ones. The rest share the limit.
  stays(m, big) { return !!this.pinFor(m.folder, m.path) || (m.key.startsWith('o:') && m.size > big); },
  bigOnes(big) { return [...items.values()].filter(m => m.key.startsWith('o:') && m.size > big && !this.pinFor(m.folder, m.path)); },
  usage(big) {
    let stay = 0, other = 0;
    items.forEach(m => { if (this.stays(m, big)) stay += m.size; else other += m.size; });
    return { stay, other };
  },
  async trim(limit, big) {
    const list = [...items.values()].filter(m => !this.stays(m, big));
    let total = list.reduce((t, m) => t + m.size, 0);
    if (total <= limit) return;
    const out = [];   // originals first, longest unopened first; the small previews only if that isn't enough
    list.sort((a, b) => (a.key[0] === b.key[0] ? a.used - b.used : a.key[0] < b.key[0] ? -1 : 1));
    for (const m of list) { if (total <= limit) break; out.push(m); total -= m.size; }
    await this.drop(out);
  },
  everything() { return [...items.values()]; },
  async clear() {
    await this.init();
    items = new Map();
    info = { ...fresh(), uid: info.uid, which: info.which, folderOf: info.folderOf };
    try {
      await run(['info', 'lists', 'items', 'parts'], 'readwrite', (i, l, m, p) => { i.clear(); l.clear(); m.clear(); p.clear(); });
      await this.saveInfo();
    } catch (e) { console.warn('kept clear', e); }
  },
  async forgetAccount() { await this.clear(); info = fresh(); await this.saveInfo(); },
};
