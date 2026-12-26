// Verschlüsselter Abgleich über ein privates GitHub-Projekt. GitHub sieht nur unlesbare Daten.
import { REPO } from '../config.js';
export { REPO };
import * as S from './store.js';
import { b64, unb64, clean, newCode, syncKey, seal, unseal } from './crypto.js';

const API = 'https://api.github.com';
// Öffnet das Formular für den Zugangsschlüssel mit den richtigen Rechten. Das Projekt wählt man dort selbst aus.
// Jeder Schlüssel braucht bei GitHub einen eigenen Namen, länger als 365 Tage gilt keiner.
const keyName = `Finanzen ${/Android|iPhone/.test(navigator.userAgent) ? 'Handy' : 'PC'} ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
export const KEY_URL = `https://github.com/settings/personal-access-tokens/new?name=${encodeURIComponent(keyName)}&description=Abgleich+der+Finanz-App&expires_in=365&contents=write`;
export class NeedLogin extends Error {}
export class NeedCode extends Error {}
export class Empty extends Error {}

async function api(path, opt = {}, key) {
  key ??= (await S.getMeta('auth'))?.key; if (!key) throw new NeedLogin('Bitte gib deinen Zugangsschlüssel ein.');
  let r;
  // Kurze Aussetzer überbrücken: bis zu drei Versuche. Kam der erste doch an, meldet GitHub 409 oder 422 und es wird neu zusammengeführt.
  for (let i = 0; !r; i++) {
  // no-store: GitHub erlaubt dem Browser sonst, einen bis zu 60 Sekunden alten Stand zu zeigen.
  try { r = await fetch(API + path, { ...opt, cache: 'no-store', headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...opt.headers, Authorization: 'Bearer ' + key } }); }
  catch (e) {
    if (i < 2) { await wait(1000 * (i + 1)); continue; }
    const mb = opt.body ? ` (${(opt.body.length / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB)` : '', step = opt.method === 'DELETE' ? 'Löschen' : opt.body ? 'Hochladen' + mb : path === '/user' || path.split('/').length < 5 ? 'Anmelden' : 'Laden';
    throw new Error(`Keine Verbindung zu GitHub beim ${step}. Deine Einträge sind auf diesem Gerät gespeichert. Technischer Hinweis: ${e.name}, ${String(e.message).replaceAll(key, '…').slice(0, 120)}`);
  }
  }
  if (r.status === 401) throw new NeedLogin('Der Zugangsschlüssel ist abgelaufen oder ungültig. Deine Einträge sind auf diesem Gerät gespeichert.');
  if (r.status === 429 || (r.status === 403 && (r.headers.get('retry-after') || r.headers.get('x-ratelimit-remaining') === '0'))) throw new Error('GitHub ist gerade ausgelastet. Der Abgleich folgt später.');
  if (r.status === 403) throw new NeedLogin('Dem Zugangsschlüssel fehlt das Recht „Contents: Read and write“.');
  return r;
}
const bad = r => new Error(`GitHub meldet Fehler ${r.status}.`);
// Vor jedem Abgleich prüfen: Das Projekt muss erreichbar und privat sein, sonst wird nichts hochgeladen.
async function checkRepo(repo, key) {
  const r = await api(`/repos/${repo}`, {}, key);
  if (r.status === 404) throw new NeedLogin(`Der Zugangsschlüssel hat keinen Zugriff auf das Projekt „${REPO}“.`);
  if (!r.ok) throw bad(r);
  if ((await r.json()).private !== true) throw new Error(`Das Projekt „${REPO}“ ist öffentlich. Stell es bei GitHub auf privat, vorher wird nichts abgeglichen.`);
}
export async function connect(input) {
  const key = input.replace(/\s/g, '');
  if (/^gh[a-z]_/.test(key)) throw new Error('Dieser Schlüssel gilt für dein ganzes Konto. Erstell bitte einen über den Link oben, der nur für das eine Projekt gilt.');
  if (!/^github_pat_\w{20,}$/.test(key)) throw new Error('Der Zugangsschlüssel beginnt mit „github_pat_“. Kopier ihn bitte vollständig.');
  const r = await api('/user', {}, key); if (!r.ok) throw bad(r);
  const repo = `${(await r.json()).login}/${REPO}`; await checkRepo(repo, key);
  // Anderes Konto: Dort liegen die Belege noch nicht.
  const old = await S.getMeta('auth'); if (old && old.repo !== repo) { await S.setMeta('uploaded', undefined); await S.setMeta('importSync', undefined); }
  await S.setMeta('auth', { key, repo });
}
export const connected = async () => !!(await S.getMeta('auth'))?.key;
export async function disconnect() { await S.setMeta('auth', undefined); await S.setMeta('uploaded', undefined); await S.setMeta('importSync', undefined); }

const file = async name => `/repos/${(await S.getMeta('auth'))?.repo}/contents/${name}`;
async function get(name) {
  const r = await api(await file(name), { headers: { Accept: 'application/vnd.github.object+json' } }); if (r.status === 404) return null;
  if (!r.ok) throw bad(r);
  const j = await r.json(); if (j.content) return { tag: j.sha, bytes: unb64(j.content.replace(/\s/g, '')) };
  // Über 1 MB liefert GitHub den Inhalt nur auf diesem Weg.
  const f = await api(`/repos/${(await S.getMeta('auth'))?.repo}/git/blobs/${j.sha}`, { headers: { Accept: 'application/vnd.github.raw+json' } }); if (!f.ok) throw bad(f);
  return { tag: j.sha, bytes: new Uint8Array(await f.arrayBuffer()) };
}
const send = async (method, name, body) => api(await file(name), { method, body: JSON.stringify({ message: 'Abgleich', ...body }), headers: { 'Content-Type': 'application/json' } });
const put = (name, bytes, tag) => send('PUT', name, { content: b64(bytes), ...(tag ? { sha: tag } : {}) });
const wait = ms => new Promise(ok => setTimeout(ok, ms));
// Belege ändern sich nie. 422 heißt hier: liegt schon dort. 409 heißt: ein anderes Gerät schreibt gerade.
async function putBill(name, bytes) {
  for (let i = 0; i < 4; i++) { const r = await put(name, bytes); if (r.ok || r.status === 422) return; if (r.status !== 409) throw bad(r); await wait(500 * (i + 1)); }
  throw new Error('Ein Beleg konnte nicht hochgeladen werden. Ich versuche es später noch einmal.');
}
async function dropBill(name) {
  const r = await api(await file(name)); if (r.status === 404) return true; if (!r.ok) return false;
  const d = await send('DELETE', name, { sha: (await r.json()).sha }); return d.ok || d.status === 404;
}
// Vor dem Verschlüsseln packen, weil GitHub jeden Stand aufhebt.
const pipe = async (bytes, s) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(s)).arrayBuffer());
const pack = o => pipe(text.encode(JSON.stringify(o)), new CompressionStream('gzip'));
const unpack = async bytes => JSON.parse(un.decode(await pipe(bytes, new DecompressionStream('gzip'))));

const DATA = 'finanzen.bin', bill = id => `beleg-${id}.bin`, text = new TextEncoder(), un = new TextDecoder();
const filesOf = recs => Object.values(recs).filter(r => r.type === 'tx' && !r.deleted).flatMap(r => r.files ?? []);
const equal = (a, b) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every(i => b[i] && a[i].updatedAt === b[i].updatedAt && JSON.stringify(a[i]) === JSON.stringify(b[i])); };
let running = null;
export const sync = () => running ??= run().finally(() => running = null);
async function run() {
  await checkRepo((await S.getMeta('auth'))?.repo);
  for (let i = 0; i < 4; i++) {
    if (i) await wait(400 * i + Math.random() * 400);
    const remote = await get(DATA); let code = await S.getMeta('code'), local = await S.loadRecords(), theirs = {}, first = false;
    if (remote) {
      if (!code) throw new NeedCode('Gib den Code von deinem ersten Gerät ein.');
      try { theirs = (await unpack(await unseal(remote.bytes, await syncKey(code)))).records; } catch { throw new NeedCode('Der Code passt nicht zu deinen Daten bei GitHub.'); }
    } else {
      if (!Object.keys(local).length) throw new Empty('Bei GitHub liegen noch keine Daten. Verbinde zuerst den PC.');
      if (!code) { code = newCode(); await S.setMeta('code', code); } first = true;
    }
    const before = local, key = await syncKey(code), all = await S.saveRecords(theirs);
    if (!equal(all, theirs)) {
      const r = await put(DATA, await seal(await pack({ records: all }), key), remote?.tag);
      if (r.status === 409 || r.status === 422) continue; // anderes Gerät war schneller: neu zusammenführen
      if (!r.ok) throw bad(r);
    }
    // Belege: neue hochladen, gelöschte entfernen. Fehlende werden erst beim Öffnen geladen.
    const up = new Set(await S.getMeta('uploaded') ?? []), files = filesOf(all), ids = new Set(files.map(f => f.id));
    for (const f of files) if (!up.has(f.id)) {
      const b = await S.getFile(f.id); if (!b) continue;
      await putBill(bill(f.id), await seal(new Uint8Array(await b.arrayBuffer()), key));
      up.add(f.id); await S.setMeta('uploaded', [...up]);
    }
    for (const id of [...up]) if (!ids.has(id)) if (await dropBill(bill(id))) { up.delete(id); await S.setMeta('uploaded', [...up]); }
    return { changed: !equal(before, all), first, code };
  }
  throw new Error('Gerade ändert ein anderes Gerät die Daten. Ich versuche es gleich noch einmal.');
}
// Der angefangene Bankimport liegt in einer eigenen Datei. Er enthält Map und Set, die JSON allein nicht kennt.
const toJson = o => JSON.parse(JSON.stringify(o, (k, v) => v instanceof Map ? { $map: [...v] } : v instanceof Set ? { $set: [...v] } : v));
const fromJson = v => Array.isArray(v) ? v.map(fromJson) : v && typeof v === 'object' ? v.$map ? new Map(fromJson(v.$map)) : v.$set ? new Set(fromJson(v.$set)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fromJson(x)])) : v;
const DRAFT = 'import.bin';
// mine/theirs: { id, at, … } oder nach dem Ende { id, at, gone: 'done' | 'drop' }. true = anderen Stand nehmen, null = nachfragen.
export function takeTheirs(mine, theirs) {
  if (mine.gone) return !!theirs.gone || theirs.id !== mine.id;
  if (theirs.gone) return theirs.gone === 'done' && theirs.id === mine.id;
  return null;
}
export async function syncImport(adopt, pick) {
  const key = await syncKey(await S.getMeta('code')); let dev = await S.getMeta('device'); if (!dev) { dev = crypto.randomUUID(); await S.setMeta('device', dev); }
  for (let i = 0; i < 4; i++) {
    if (i) await wait(400 * i + Math.random() * 400);
    const mine = await S.getMeta('import') ?? null, seen = await S.getMeta('importSync') ?? {}, remote = await get(DRAFT);
    const dirty = !!mine && (mine.at !== seen.at || (!remote && !mine.gone)), done = (at, tag) => S.setMeta('importSync', { at, tag });
    if (remote && remote.tag !== seen.tag) {
      const { dev: by, ...theirs } = fromJson(await unpack(await unseal(remote.bytes, key)));
      if (mine && theirs.id === mine.id && theirs.at === mine.at) { await done(mine.at, remote.tag); return {}; }
      // Eigener Stand, dessen Bestätigung verloren ging: einfach überschreiben.
      const take = !dirty ? true : by === dev ? false : pick ? pick === 'theirs' : takeTheirs(mine, theirs);
      if (take === null) return { conflict: theirs.at };
      if (take) { if (!await adopt(theirs, mine?.at)) return { later: true }; await done(theirs.at, remote.tag); return { taken: theirs }; }
    } else if (!dirty) return {};
    if (mine.gone && !remote) { await done(mine.at); return {}; }
    const r = await put(DRAFT, await seal(await pack(toJson({ ...mine, dev })), key), remote?.tag);
    if (r.status === 409 || r.status === 422) continue;
    if (!r.ok) throw bad(r);
    await done(mine.at, (await r.json()).content.sha); return {};
  }
  throw new Error('Gerade ändert ein anderes Gerät die Daten. Ich versuche es gleich noch einmal.');
}
export async function fetchFile(f) {
  const code = await S.getMeta('code'), r = await get(bill(f.id)); if (!r) return null;
  const blob = new Blob([await unseal(r.bytes, await syncKey(code))], { type: f.type }); await S.putFile(f.id, blob);
  await S.setMeta('uploaded', [...new Set([...(await S.getMeta('uploaded') ?? []), f.id])]); return blob;
}
export const validCode = c => /^[A-HJ-NP-Z2-9]{24}$/.test(clean(c));
