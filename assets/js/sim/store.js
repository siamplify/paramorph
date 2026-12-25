/* ==========================================================================
   Paramorph — saved simulation runs (IndexedDB, this browser only)
   "meta" holds one light row per run for the list, "data" the full result.
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (DE) {
  'use strict';
  const R = DE.simStore = {}, KEEP = 40; let dbP = null;
  function db() {
    if (!dbP) dbP = new Promise((ok, no) => {
      if (!window.indexedDB) return no(new Error('This browser has no storage for runs.'));
      const q = indexedDB.open('paramorph-sim', 1);
      q.onupgradeneeded = () => { q.result.createObjectStore('meta', { keyPath: 'id' }); q.result.createObjectStore('data', { keyPath: 'id' }); };
      q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
    });
    return dbP;
  }
  const tx = async (stores, mode, fn) => { const d = await db(); return new Promise((ok, no) => { const t = d.transaction(stores, mode); let out; const r = fn(t); if (r) r.onsuccess = () => { out = r.result; }; t.oncomplete = () => ok(out); t.onerror = t.onabort = () => no(t.error || new Error('Storage failed')); }); };
  R.list = async () => (await tx(['meta'], 'readonly', (t) => t.objectStore('meta').getAll())).sort((a, b) => b.id - a.id);
  R.save = async (meta, data) => { await tx(['meta', 'data'], 'readwrite', (t) => { t.objectStore('meta').put(meta); t.objectStore('data').put({ id: meta.id, ...data }); }); const all = await R.list(); for (const m of all.slice(KEEP)) await R.remove(m.id); };
  R.update = (meta) => tx(['meta'], 'readwrite', (t) => { t.objectStore('meta').put(meta); });
  R.get = (id) => tx(['data'], 'readonly', (t) => t.objectStore('data').get(id));
  R.remove = (id) => tx(['meta', 'data'], 'readwrite', (t) => { t.objectStore('meta').delete(id); t.objectStore('data').delete(id); });
})(window.DE);
