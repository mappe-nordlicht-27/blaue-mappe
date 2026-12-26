const enc = new TextEncoder(), dec = new TextDecoder();
export const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };
export const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const base = pw => crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits', 'deriveKey']);
const params = salt => ({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 });
const key = async (code, salt) => crypto.subtle.deriveKey(params(salt), await base(clean(code)), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
export const clean = code => code.toUpperCase().replace(/[^A-Z2-9]/g, '');
export function newCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...crypto.getRandomValues(new Uint8Array(24))].map(x => abc[x % 32]).join('').match(/.{4}/g).join('-');
}
export async function hashPin(pin, salt = crypto.getRandomValues(new Uint8Array(16))) {
  return { salt, hash: b64(new Uint8Array(await crypto.subtle.deriveBits(params(salt), await base(pin), 256))) };
}
export async function encrypt(data, code) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(code, salt), enc.encode(JSON.stringify(data)));
  return JSON.stringify({ format: 'finanzen-sicherung', v: 1, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(out)) });
}
export async function decrypt(box, code) {
  const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, await key(code, unb64(box.salt)), unb64(box.data));
  return JSON.parse(dec.decode(out));
}
// Schlüssel für den Abgleich. Der Code hat 120 Bit Zufall, deshalb genügt hier ein fester Zusatz und der Schlüssel wird nur einmal berechnet.
let cached = {};
export async function syncKey(code) {
  const c = clean(code); if (cached.c !== c) cached = { c, k: await key(c, enc.encode('finanzen-abgleich-1')) };
  return cached.k;
}
export async function seal(bytes, k) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, bytes)), out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12); return out;
}
export const unseal = async (bytes, k) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, k, bytes.subarray(12)));
