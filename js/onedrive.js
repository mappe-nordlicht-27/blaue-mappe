// Verschlüsselter Abgleich über den eigenen App-Ordner in OneDrive. Microsoft sieht nur unlesbare Daten.
import { CLIENT_ID } from '../config.js';
import * as S from './store.js';
import { merge } from './model.js';
import { b64, clean, newCode, syncKey, seal, unseal } from './crypto.js';

const AUTH = 'https://login.microsoftonline.com/consumers/oauth2/v2.0', ROOT = 'https://graph.microsoft.com/v1.0/me/drive/special/approot';
const SCOPE = 'openid profile offline_access Files.ReadWrite.AppFolder';
export const ready = () => !!CLIENT_ID;
const home = () => new URL('./', location.href.split(/[?#]/)[0]).href;
const url64 = bytes => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => url64(crypto.getRandomValues(new Uint8Array(32)));
export class NeedLogin extends Error {}
export class NeedCode extends Error {}
export class Empty extends Error {}

export async function login(silent = false) {
  const verifier = random(), state = random(), hint = (await S.getMeta('auth'))?.hint;
  sessionStorage.oauth = JSON.stringify({ verifier, state });
  const challenge = url64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const q = new URLSearchParams({ client_id: CLIENT_ID, response_type: 'code', redirect_uri: home(), response_mode: 'fragment', scope: SCOPE, state, code_challenge: challenge, code_challenge_method: 'S256' });
  if (silent) q.set('prompt', 'none'); if (hint) q.set('login_hint', hint);
  location.assign(`${AUTH}/authorize?${q}`);
}
async function token(body) {
  const r = await fetch(`${AUTH}/token`, { method: 'POST', body: new URLSearchParams({ client_id: CLIENT_ID, scope: SCOPE, ...body }) }), j = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 400 || r.status === 401) throw new NeedLogin(j.error_description ?? j.error); throw new Error('Microsoft antwortet gerade nicht.'); }
  const old = await S.getMeta('auth'); let hint = old?.hint;
  try { hint = JSON.parse(atob(j.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).preferred_username ?? hint; } catch { /* ohne Vorbelegung */ }
  const now = Date.now(), auth = { access: j.access_token, until: now + (j.expires_in - 120) * 1000, refresh: j.refresh_token ?? old?.refresh, since: body.grant_type === 'authorization_code' ? now : old?.since ?? now, hint };
  await S.setMeta('auth', auth); return auth.access;
}
// Rückkehr von der Microsoft-Anmeldung. true = angemeldet, false = abgelehnt, null = keine Rückkehr.
export let loginError = '';
export async function finishLogin() {
  const p = new URLSearchParams(location.hash.slice(1)); if (!p.has('state')) return null;
  const mine = JSON.parse(sessionStorage.oauth ?? 'null'); sessionStorage.removeItem('oauth');
  history.replaceState(null, '', home());
  if (!mine || p.get('state') !== mine.state || !p.has('code')) { loginError = p.get('error_description') ?? p.get('error') ?? ''; return false; }
  try { await token({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: home(), code_verifier: mine.verifier }); return true; } catch (e) { loginError = e.message; return false; }
}
export const connected = async () => !!(await S.getMeta('auth'));
export const loginOld = async () => { const a = await S.getMeta('auth'); return !!a && Date.now() - a.since > 23 * 36e5; };
export async function disconnect() { await S.setMeta('auth', undefined); await S.setMeta('uploaded', undefined); }
async function access() {
  const a = await S.getMeta('auth'); if (!a) throw new NeedLogin();
  return a.until > Date.now() ? a.access : token({ grant_type: 'refresh_token', refresh_token: a.refresh });
}
async function graph(path, opt = {}) {
  const r = await fetch(ROOT + path, { ...opt, headers: { ...opt.headers, Authorization: 'Bearer ' + await access() } });
  if (r.status === 401) { const a = await S.getMeta('auth'); await S.setMeta('auth', { ...a, until: 0 }); throw new Error('Die Anmeldung wird erneuert. Bitte gleich noch einmal versuchen.'); }
  return r;
}
async function get(name) {
  const r = await graph(`:/${name}`); if (r.status === 404) return null;
  if (!r.ok) throw new Error(`OneDrive meldet Fehler ${r.status}.`);
  const j = await r.json(), f = await fetch(j['@microsoft.graph.downloadUrl']); if (!f.ok) throw new Error('Die Datei konnte nicht geladen werden.');
  return { tag: j.eTag, bytes: new Uint8Array(await f.arrayBuffer()) };
}
const put = (name, bytes, tag) => graph(`:/${name}:/content${tag ? '' : '?@microsoft.graph.conflictBehavior=' + (tag === null ? 'fail' : 'replace')}`, { method: 'PUT', body: bytes, headers: { 'Content-Type': 'application/octet-stream', ...(tag ? { 'If-Match': tag } : {}) } });

const DATA = 'finanzen.bin', bill = id => `beleg-${id}.bin`, text = new TextEncoder(), un = new TextDecoder();
const filesOf = recs => Object.values(recs).filter(r => r.type === 'tx' && !r.deleted).flatMap(r => r.files ?? []);
const equal = (a, b) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every(i => b[i] && a[i].updatedAt === b[i].updatedAt && JSON.stringify(a[i]) === JSON.stringify(b[i])); };
let running = null;
export const sync = () => running ??= run().finally(() => running = null);
async function run() {
  for (let i = 0; i < 4; i++) {
    const remote = await get(DATA); let code = await S.getMeta('code'), local = await S.loadRecords(), theirs = {}, first = false;
    if (remote) {
      if (!code) throw new NeedCode('Gib den Code von deinem ersten Gerät ein.');
      try { theirs = JSON.parse(un.decode(await unseal(remote.bytes, await syncKey(code)))).records; } catch { throw new NeedCode('Der Code passt nicht zu den Daten in OneDrive.'); }
    } else {
      if (!Object.keys(local).length) throw new Empty('In OneDrive liegen noch keine Daten. Verbinde zuerst den PC.');
      if (!code) { code = newCode(); await S.setMeta('code', code); } first = true;
    }
    const before = local, key = await syncKey(code), all = await S.saveRecords(theirs);
    if (!equal(all, theirs)) {
      const r = await put(DATA, await seal(text.encode(JSON.stringify({ records: all })), key), remote?.tag ?? null);
      if (r.status === 412 || r.status === 409) continue; // anderes Gerät war schneller: neu zusammenführen
      if (!r.ok) throw new Error(`OneDrive meldet Fehler ${r.status}.`);
    }
    // Belege: neue hochladen, gelöschte entfernen. Fehlende werden erst beim Öffnen geladen.
    const up = new Set(await S.getMeta('uploaded') ?? []), files = filesOf(all), ids = new Set(files.map(f => f.id));
    for (const f of files) if (!up.has(f.id)) {
      const b = await S.getFile(f.id); if (!b) continue;
      const r = await put(bill(f.id), await seal(new Uint8Array(await b.arrayBuffer()), key)); if (!r.ok) throw new Error('Ein Beleg konnte nicht hochgeladen werden.');
      up.add(f.id); await S.setMeta('uploaded', [...up]);
    }
    for (const id of [...up]) if (!ids.has(id)) { const r = await graph(`:/${bill(id)}:`, { method: 'DELETE' }); if (r.ok || r.status === 404) { up.delete(id); await S.setMeta('uploaded', [...up]); } }
    return { changed: !equal(before, all), first, code };
  }
  throw new Error('Gerade ändert ein anderes Gerät die Daten. Ich versuche es gleich noch einmal.');
}
export async function fetchFile(f) {
  const code = await S.getMeta('code'), r = await get(bill(f.id)); if (!r) return null;
  const blob = new Blob([await unseal(r.bytes, await syncKey(code))], { type: f.type }); await S.putFile(f.id, blob);
  await S.setMeta('uploaded', [...new Set([...(await S.getMeta('uploaded') ?? []), f.id])]); return blob;
}
export const validCode = c => /^[A-HJ-NP-Z2-9]{24}$/.test(clean(c));
