// files.js — per-customer files stored LOCALLY on this device (IndexedDB).
// Files never sync to the cloud: they exist only on the device that added them.
// With Mac mini files on (mac-files.js), a new file waits here, marked `mac`, until the Mac has it.
// Sharing uses the phone's native share sheet (Web Share API).

const DB_NAME = 'jobpilot-files';
const DB_VERSION = 1;
const STORE = 'files';

let _dbPromise = null;

function openDB() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('byCustomer', 'customerId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return _dbPromise;
}

function txStore(db, mode) {
  return db.transaction(STORE, mode).objectStore(STORE);
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export const LocalFiles = {
  // Ask the browser to protect this origin's storage from automatic eviction.
  // Best-effort — iOS in particular gives no hard guarantee.
  async requestPersistence() {
    try {
      if (navigator.storage && navigator.storage.persist) {
        return await navigator.storage.persist();
      }
    } catch (e) { /* non-fatal */ }
    return false;
  },

  async add(customerId, file, extra) {
    const db = await openDB();
    const rec = {
      id: uid(),
      customerId,
      name: file.name || 'file',
      type: file.type || 'application/octet-stream',
      size: file.size || 0,
      blob: file,
      addedAt: new Date().toISOString(),
      ...(extra || {}),
    };
    await new Promise((resolve, reject) => {
      const req = txStore(db, 'readwrite').put(rec);
      req.onsuccess = resolve;
      req.onerror = () => reject(req.error);
    });
    return rec;
  },

  async list(customerId) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const req = txStore(db, 'readonly').index('byCustomer').getAll(customerId);
      req.onsuccess = () => {
        const recs = req.result || [];
        recs.sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''));
        resolve(recs);
      };
      req.onerror = () => reject(req.error);
    });
  },

  // Files follow a merged customer, and go back if the merge is undone: `home` is who a file was
  // added for, ownerOf(home) who has it now. Returns how many moved.
  async follow(ownerOf) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      let n = 0;
      const req = txStore(db, 'readwrite').openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c) { resolve(n); return; }
        const home = c.value.home || c.value.customerId, to = ownerOf(home);
        if (to && to !== c.value.customerId) { c.update({ ...c.value, customerId: to, home }); n++; }
        c.continue();
      };
      req.onerror = () => reject(req.error);
    });
  },

  // Files still to be sent to the Mac mini, oldest first.
  async waiting() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const out = [];
      const req = txStore(db, 'readonly').openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c) { resolve(out.sort((a, b) => (a.addedAt || '').localeCompare(b.addedAt || ''))); return; }
        if (c.value.mac) out.push(c.value);
        c.continue();
      };
      req.onerror = () => reject(req.error);
    });
  },

  async get(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const req = txStore(db, 'readonly').get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  },

  // Undo for a delete (v2026.10.03-1909): put the exact record back, blob and all.
  async restore(rec) {
    if (!rec) return;
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const req = txStore(db, 'readwrite').put(rec);
      req.onsuccess = resolve;
      req.onerror = () => reject(req.error);
    });
  },

  async remove(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const req = txStore(db, 'readwrite').delete(id);
      req.onsuccess = resolve;
      req.onerror = () => reject(req.error);
    });
  },

  // Share via the phone's native share sheet. Returns:
  // 'shared' | 'unsupported' | 'cancelled'
  async share(rec) {
    const file = new File([rec.blob], rec.name, { type: rec.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return 'shared';
      } catch (e) {
        return 'cancelled'; // user dismissed the sheet
      }
    }
    return 'unsupported';
  },
};
