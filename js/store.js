import { merge } from './model.js';
let db;
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('finanzen', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('files'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function run(store, mode, fn) {
  db ??= await open();
  return new Promise((ok, no) => {
    const t = db.transaction(store, mode), box = {};
    fn(t.objectStore(store), box);
    t.oncomplete = () => ok(box.value); t.onerror = t.onabort = () => no(t.error);
  });
}
const read = (store, key) => run(store, 'readonly', (s, b) => { s.get(key).onsuccess = e => b.value = e.target.result; });
export const getMeta = k => read('kv', k);
export const setMeta = (k, v) => run('kv', 'readwrite', s => s.put(v, k));
export const getFile = id => read('files', id);
export const putFile = (id, blob) => run('files', 'readwrite', s => s.put(blob, id));
export const delFile = id => run('files', 'readwrite', s => s.delete(id));
export const loadRecords = async () => (await read('kv', 'records')) ?? {};
// Lesen, Zusammenführen und Schreiben in einem Schritt, damit zwei offene Fenster sich nicht überschreiben.
export const saveRecords = changed => run('kv', 'readwrite', (s, b) => {
  s.get('records').onsuccess = e => { b.value = merge(e.target.result ?? {}, changed); s.put(b.value, 'records'); };
});
export const wipe = async () => { await run('kv', 'readwrite', s => s.clear()); await run('files', 'readwrite', s => s.clear()); };
