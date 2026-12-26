// Bank-CSV lesen und mit vorhandenen Einträgen abgleichen. Reine Funktionen, nichts verlässt das Gerät.
import { parseAmount, days, suggest, similar, monthOfWage } from './model.js';

// Häufige Verwechslungen am Dateianfang erkennen, damit die Meldung sagt, was wirklich los ist.
export function checkFile(buffer) {
  const b = new Uint8Array(buffer.slice(0, 512)), at = (...x) => x.every((v, i) => b[i] === v), text = new TextDecoder('windows-1252').decode(b).trimStart().toLowerCase();
  if (!b.length) throw new Error('Die Datei ist leer.');
  if (text.startsWith('%pdf')) throw new Error('Das ist eine PDF-Datei. Der Import braucht eine CSV-Datei.');
  if (at(0x50, 0x4b) || at(0xd0, 0xcf, 0x11, 0xe0)) throw new Error('Das ist eine Excel- oder ZIP-Datei. Der Import braucht eine CSV-Datei.');
  if (at(0x89, 0x50, 0x4e, 0x47) || at(0xff, 0xd8, 0xff) || text.startsWith('gif8')) throw new Error('Das ist ein Bild. Der Import braucht eine CSV-Datei.');
  if (/^(<!doctype html|<html)/.test(text)) throw new Error('Das ist eine Internetseite, keine CSV-Datei.');
  if (/^\{\s*"/.test(text)) throw new Error('Das ist keine Bankdatei, sondern vermutlich eine Sicherung.');
}
export function decode(buffer) {
  const h = new Uint8Array(buffer.slice(0, 2)); if ((h[0] === 0xff && h[1] === 0xfe) || (h[0] === 0xfe && h[1] === 0xff)) return new TextDecoder(h[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(buffer);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, ''); }
  catch { return new TextDecoder('windows-1252').decode(buffer); }
}
export function parseCsv(text) {
  const head = text.split(/\r?\n/).slice(0, 25).join('\n'), sep = [';', '\t', ','].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += c; i++; } else q = false; } else cell += c; }
    else if (c === '"' && !cell) q = true;
    else if (c === sep) { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}
const COL = {
  paid: /^(kaufdatum|transaktionsdatum|belegdatum|umsatzdatum|zahlungsdatum|datum der transaktion)$/,
  date: /^(buchungstag|buchungsdatum|buchung|datum)$/, valuta: /^(valuta|valutadatum|wertstellung|wertstellungsdatum)$/,
  who: /^(auftraggeber\s*\/\s*empf(ä|ae)nger|name zahlungsbeteiligter|beg(ü|ue)nstigter.*|zahlungsempf(ä|ae)nger.*|empf(ä|ae)nger|name|auftraggeber)$/,
  acct: /^iban auftragskonto$/, label: /^bezeichnung auftragskonto$/, iban: /^(iban zahlungsbeteiligter|iban\/bic zahlungsbeteiligter|iban (des )?(auftraggebers?|empf(ä|ae)ngers?).*)$/,
  kind: /^(buchungstext|umsatzart|umsatztyp)$/, note: /^(verwendungszweck|zweck)$/, amount: /^(betrag|umsatz)( ?\(.*\)| eur)?$/, saldo: /^(saldo|saldo nach buchung|kontostand)$/,
};
// Weitere Textspalten der Bank, z. B. Bemerkung oder Rechnungsnummer. Mandat und Gläubiger-ID sagen nichts über den Kauf aus.
const MORE = /^(bemerkung(en)?|notiz(en)?|hinweise?|kommentar|info|information(en)?|zusatzinfo.*|zusätzliche informationen?|(kunden|end-to-end|ende-zu-ende|zahlungs)?-?\s?referenz.*|rechnungs(nummer|nr\.?|-nr\.?))$/;
// Alles, was die Bank zu einer Buchung schreibt.
export const fullNote = r => [r.note, r.more].filter(Boolean).join(' · ');
function isoDay(s) {
  let m = /^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})$/.exec(s); if (m) m = [0, m[3].length === 2 ? '20' + m[3] : m[3], m[2], m[1]]; else m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s);
  if (!m) return null;
  const d = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`, t = new Date(d + 'T00:00Z');
  return !isNaN(t) && t.toISOString().slice(0, 10) === d ? d : null;
}
function money(s) {
  s = s.replace(/[€\s]|EUR/g, ''); const neg = /^[-−]|[-−]$/.test(s), c = parseAmount(s.replace(/^[-−+]|[-−]$/g, ''));
  return c === null ? null : neg ? -c : c;
}
// Kaufdatum steht bei Kartenzahlungen oft nur im Verwendungszweck.
// Zeiträume und Fälligkeiten ("01.12. bis 31.12.", "fällig am …") sind kein Kaufdatum.
function boughtOn(text, booked, kind) {
  const found = [], yy = +booked.slice(2, 4), add = (m, y, mo, d, far = 14) => {
    if (/(bis|zum|ab|fällig( am)?|zeitraum|abgerechnet|[-–])\s*:?\s*$/i.test(text.slice(0, m.index)) || /^\.?\s*(bis\b|[-–]\s*\d)/i.test(text.slice(m.index + m[0].length))) return;
    for (const x of y ? [y.slice(-2)] : [String(yy), String(yy - 1).padStart(2, '0')]) { const day = `20${x}-${mo}-${d}`, n = isoDay(day) ? days(day, booked) : -1; if (n >= 0 && n <= far) found.push(day); }
  };
  for (const m of text.matchAll(/(\d{4})-(\d\d)-(\d\d)(?=T|\s|\/|$)/g)) add(m, m[1], m[2], m[3]);
  for (const m of text.matchAll(/(?<=(?:kaufumsatz|kauf|kaufdatum|datum|vom|am):?\s+)(\d\d)\.(\d\d)\.?(\d{4}|\d\d(?![\d:.]))?(?!\d)/gi)) add(m, m[3], m[2], m[1]);
  // Tag mit Uhrzeit, wie auf dem Kassenbon.
  for (const m of text.matchAll(/(?<![\d.])(\d\d)\.(\d\d)\.?(\d{4}|\d\d)?(?=[\s\/,]+(?:um\s+)?\d\d[:.]\d\d(?!\.?\d))/g)) add(m, m[3], m[2], m[1]);
  // Ein volles Datum ohne weiteren Hinweis zählt nur bei Ausgaben und nur, wenn es nah an der Buchung liegt.
  if (kind === 'exp') for (const m of text.matchAll(/(?<![\d.])(\d\d)\.(\d\d)\.(\d{4}|\d\d)(?![\d.])/g)) add(m, m[3], m[2], m[1], 7);
  return found[0] ?? booked;
}
// Kaufdatum: eigene Spalte der Bank, sonst aus dem Text, sonst der Buchungstag.
const dayOf = r => r.paid || boughtOn(fullNote(r), r.booked, r.kind);
function hash(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of s) { const c = ch.codePointAt(0); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0');
}
const ibanOf = s => { const x = (s ?? '').replace(/\s/g, '').toUpperCase(); return /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(x) ? x : ''; };
// Depotübersicht: keine Umsätze, sondern der Bestand. Übernommen wird nur der Gesamtwert, und nur wenn er eindeutig ist.
const PAPER = /^(isin|wkn|wertpapier|stück|stueck|nominale)/, UNIT = /^(währung|waehrung|whg|currency)/;
const WORTH = ['kurswert', 'aktueller kurswert', 'aktueller wert', 'marktwert', 'depotwert', 'gesamtwert', 'positionswert', 'gegenwert', 'wert'];
function worth(s) {
  s = s.replace(/[€\s]|EUR/g, ''); if (!/^\+?\d[\d.,]*$/.test(s)) return null; s = s.replace('+', '');
  const c = s.lastIndexOf(','), d = s.lastIndexOf('.');
  if (c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (c >= 0) s = s.replace(',', '.'); else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return isNaN(+s) ? null : Math.round(+s * 100);
}
export function readDepot(text) {
  const all = parseCsv(text), at = all.findIndex(r => r.filter(Boolean).length >= 3 && r.some(c => PAPER.test(c.toLowerCase())) && !r.some(c => /\d/.test(c)));
  if (at < 0) return null;
  const h = all[at].map(c => c.toLowerCase().replace(/\s+/g, ' ')), bare = h.map(c => c.replace(/ ?[([]?(in )?(eur|euro|€)[)\]]?$/, '').trim());
  if (h.some(c => COL.date.test(c)) && h.some(c => COL.amount.test(c))) return null;
  let v = -1; for (const w of WORTH) { const hits = bare.flatMap((c, i) => c === w ? [i] : []); if (hits.length) { v = hits.find(i => bare[i] !== h[i]) ?? hits[0]; break; } }
  if (v < 0) throw new Error(`Das ist eine Depotübersicht, aber ich finde den aktuellen Wert nicht. Spalten: ${all[at].filter(Boolean).join(', ')}`);
  const units = h.flatMap((c, i) => UNIT.test(c) ? [i] : []), unit = bare[v] !== h[v] ? -1 : units.includes(v + 1) || h[v + 1] === '' ? v + 1 : units.length === 1 ? units[0] : -1;
  const isin = h.indexOf('isin'), name = h.findIndex(c => /^(wertpapier|bezeichnung|name)/.test(c)); let cents = 0, count = 0, total = null;
  for (const r of all.slice(at + 1)) {
    const raw = r[v] ?? ''; if (!raw) { if (isin >= 0 && r[isin]) throw new Error('In der Depotübersicht fehlt bei einem Wertpapier der Wert.'); continue; }
    const c = worth(raw), sum = r.some(x => /^(summe|gesamt|total|depotwert)/i.test(x)) || (isin >= 0 ? !r[isin] && !(name >= 0 && r[name]) : name >= 0 && !r[name]);
    if (sum) { total = c ?? total; continue; }
    if (c === null) throw new Error('In der Depotübersicht konnte ich einen Wert nicht lesen.');
    if (unit >= 0 && /^[A-Z]{3}$/.test(r[unit] ?? '') && r[unit] !== 'EUR') throw new Error('In der Depotübersicht steht ein Wert nicht in Euro. Trag den Depotwert bitte über „Stand eintragen“ ein.');
    cents += c; count++;
  }
  if (!count) throw new Error('In der Depotübersicht stehen keine Wertpapiere.');
  if (total !== null && Math.abs(total - cents) > count) throw new Error('In der Depotübersicht passt die Summe nicht zu den einzelnen Werten. Trag den Depotwert bitte über „Stand eintragen“ ein.');
  const date = all.slice(0, at).flat().map(c => isoDay(/\d{1,2}\.\d{1,2}\.\d{4}/.exec(c)?.[0] ?? '')).find(Boolean) ?? '';
  return { cents, count, date };
}
export const readBank = text => readBanks(text)[0];
// Eine Datei kann mehrere Konten enthalten (VR-Bank), deshalb kommt eine Liste zurück.
export function readBanks(text) {
  const all = parseCsv(text), norm = r => r.map(c => c.toLowerCase().trim());
  const at = all.findIndex(r => { const n = norm(r); return n.some(c => COL.date.test(c)) && n.some(c => COL.amount.test(c)); });
  if (at < 0) throw new Error('In der Datei fehlen Spalten für Buchungsdatum und Betrag.');
  const h = norm(all[at]), ix = Object.fromEntries(Object.entries(COL).map(([k, re]) => [k, h.findIndex(c => re.test(c))]));
  const extra = h.flatMap((c, i) => MORE.test(c) && i !== ix.note ? [i] : []);
  const info = Object.fromEntries(all.slice(0, at).filter(r => r.length > 1).map(r => [r[0].toLowerCase().replace(/:$/, ''), r[1]]));
  if (h.some(c => /^(isin|wkn|stück|stueck|nominale|kurs)/.test(c))) throw new Error('Das ist eine Depot-Datei. Sparpläne erkenne ich schon am Girokonto.');
  const get = (r, k) => ix[k] >= 0 ? r[ix[k]] ?? '' : '', groups = new Map(), bad = [], seen = {}; let pending = 0;
  for (const r of all.slice(at + 1)) {
    if (!r.some(Boolean)) continue;
    if (/vorgemerkt/i.test(r.join(' '))) { pending++; continue; }
    const booked = isoDay(get(r, 'date')), cents = money(get(r, 'amount'));
    if (!booked || cents === null) { bad.push(r.join(' ').slice(0, 80)); continue; }
    if (!cents) continue;
    const acct = ibanOf(get(r, 'acct')), who = get(r, 'who'), note = get(r, 'note').replace(/\s+/g, ' '), type = get(r, 'kind');
    // more gehört bewusst nicht zum Schlüssel, sonst würden schon importierte Buchungen als neu gelten.
    const more = [...new Set(extra.map(i => (r[i] ?? '').replace(/\s+/g, ' ').trim()))].filter(s => s && !/^(-|notprovided|nicht angegeben)$/i.test(s) && !note.includes(s)).join(' · ');
    const key = [booked, cents, who, note].join('|'), n = seen[acct + '|' + key] = (seen[acct + '|' + key] ?? 0) + 1;
    if (!groups.has(acct)) groups.set(acct, { label: get(r, 'label'), rows: [] });
    const paid = isoDay(get(r, 'paid').split(/[ T]/)[0]), near = paid && days(paid, booked) >= 0 && days(paid, booked) <= 31;
    const row = { key: key + '|' + n, booked, date: booked, ...(near ? { paid } : {}), cents: Math.abs(cents), kind: cents > 0 ? 'inc' : 'exp', who, note, ...(more ? { more } : {}), type, iban: ibanOf(get(r, 'iban')), saldo: ix.saldo >= 0 ? money(get(r, 'saldo')) : null }; row.date = dayOf(row); groups.get(acct).rows.push(row);
  }
  if (!groups.size) throw new Error(bad.length ? 'Ich konnte keine einzige Zeile lesen.' : pending ? 'Alle Umsätze in der Datei sind erst vorgemerkt.' : 'In der Datei stehen keine Umsätze.');
  const bank = /\bing\b/i.test(info.bank ?? '') ? 'ing' : h.includes('name zahlungsbeteiligter') || /vr.?bank|volksbank|raiffeisen/i.test(all.slice(at + 1, at + 2).join(' ')) ? 'vr' : '';
  return [...groups].map(([acct, { label, rows }], i) => {
    const desc = rows.length > 1 && rows[0].booked >= rows.at(-1).booked, last = desc ? rows[0] : rows.at(-1);
    return { rows, bad: i ? [] : bad, bank, iban: acct || ibanOf(info.iban), owner: info.kunde ?? '', savings: /extra|tagesgeld|spar/i.test((info.kontoname ?? '') + ' ' + label), end: last?.saldo != null ? { cents: last.saldo, date: last.booked } : null };
  });
}
// Sparbrief und Festgeld haben keine eigenen Umsatzdateien.
const TERM = /sparbrief|festgeld/i;
// Ordnet jeder Datei ein Konto zu: gemerkte IBAN, dann Bank und Kontoart, dann das einzige übrige Konto dieser Bank.
export function guessPlaces(db, files) {
  const out = files.map(() => ''), free = new Set(db.places.filter(p => ['giro', 'savings'].includes(p.kind) && !TERM.test(p.name)).map(p => p.id)), byIban = new Map(), sure = files.map(() => true);
  const take = (i, id) => { out[i] = id; free.delete(id); if (files[i].iban) byIban.set(files[i].iban, id); };
  files.forEach((f, i) => { const p = f.iban && db.places.find(p => p.iban === f.iban); if (p) take(i, p.id); });
  const order = files.map((f, i) => i).sort((a, b) => files[b].savings - files[a].savings || files[b].rows.length - files[a].rows.length);
  for (const strict of [true, false]) for (const i of order) {
    const f = files[i]; if (out[i] || !f.bank) continue;
    if (byIban.has(f.iban)) { out[i] = byIban.get(f.iban); continue; }
    const re = f.bank === 'ing' ? /\bing\b/i : /\bvr/i, own = db.places.filter(p => free.has(p.id) && re.test(p.name) && (!p.iban || !f.iban));
    const hit = strict ? own.filter(p => p.kind === (f.savings ? 'savings' : 'giro')) : f.iban ? own : [];
    if (hit.length === 1 || (strict && hit.length)) { take(i, hit[0].id); sure[i] = strict; }
  }
  return out.map((place, i) => ({ place, sure: sure[i] }));
}
export const guessPlace = (db, file) => guessPlaces(db, [file])[0].place;

const plainText = s => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = s => plainText(s).split(' ').filter(w => w.length >= 3);
export function shopName(raw, note, names) {
  const text = ` ${plainText(raw)} `, hit = names.filter(n => plainText(n).length >= 3 && text.includes(` ${plainText(n)} `)).sort((a, b) => b.length - a.length)[0];
  if (hit) return hit;
  const s = raw.replace(/^visa\s+/i, '').replace(/\s*\/\/.*$/, '').replace(/\s+/g, ' ').trim();
  return (s && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s.-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : s) || note.slice(0, 40);
}
// Zahlungsdienste sind nicht der Laden. Der echte Name steht dann im Verwendungszweck.
const AGENT = /\b(paypal|dz bank|klarna|sumup|stripe|adyen|mollie|ratepay|payone|concardis|nexi|unzer|worldline|first data|fiserv|telecash|easycash|vr payment|logpay|secupay|i?zettle|computop|giropay|helaba|landesbank hessen|sofort gmbh|billpay|riverty)\b/;
const NICE = { paypal: 'PayPal', 'dz bank': 'DZ Bank', sumup: 'SumUp', klarna: 'Klarna', 'landesbank hessen': 'Landesbank' };
export const agentOf = who => { const m = AGENT.exec(plainText(who))?.[1]; return m ? NICE[m] ?? m.replace(/(^| )\w/g, c => c.toUpperCase()) : ''; };
// Banken trennen Wörter mitten im Text, deshalb darf zwischen den Buchstaben ein Leerzeichen stehen.
const loose = s => [...s].map(c => c === ' ' ? '\\s*' : c).join('\\s?');
const BUY = new RegExp(loose('einkauf') + '\\s*' + loose('bei') + '\\b[\\s:]*(.*)', 'i'), BEFORE = new RegExp('^(.*?)[,;]?\\s*(?:' + loose('ihr') + '\\s*)?' + loose('einkauf') + '\\s*' + loose('bei'), 'i');
const LEGAL = /[\s,]+(gmbh|mbh|ag|ab|se|kg|kgaa|ltd|limited|inc|llc|ohg|gbr|ug|bv|b\.v|e\.? ?k|s\.? ?[aà]\.? ?r\.? ?l|co|&|\+|\(haftungsbeschränkt\)|\(publ\))\.?$/i;
function tidy(s) {
  s = s.replace(/\b(EREF|MREF|CRED|KREF|SVWZ|ABWA|IBAN|BIC|Mandat\w*|Referenz\w*|Gl(ä|ae)ubiger\w*|Kundenref\w*|End-to-End)\b.*$/i, '').replace(/\/\/.*$/, '').replace(/^.*\bPP\s*\.\s*\d+\s*\.\s*PP\b/i, '').replace(/^[\s\d./:,*-]*(?=\D)/, '')
    .replace(/^(kartenzahlung|kartenumsatz|kauf|debitkarte|girocard|visa|mastercard|lastschrift|sepa|basislastschrift)\b[\s:.-]*/gi, '').replace(/[\s,]+\d{4,}.*$/, '').split(/[,;]/)[0].trim();
  while (LEGAL.test(s)) s = s.replace(LEGAL, '').trim();
  return s.replace(/[\s.*-]+$/, '').slice(0, 40);
}
// { via, shop }: shop bleibt leer, wenn der Text den Laden nicht hergibt.
export function merchant(who, note, names = []) {
  const via = agentOf(who); if (!via) return { via, shop: '' };
  const star = /\*\s*(\S.*)$/.exec(who)?.[1] ?? /\b(?:paypal|sumup|klarna|i?zettle)\s*\*\s*(\S.*)$/i.exec(note)?.[1];
  const raw = [star, BUY.exec(note)?.[1], BEFORE.exec(note)?.[1], /^(.+?)\/\//.exec(note)?.[1], /^(.+?)\s+sagt\s+danke/i.exec(note)?.[1]].map(s => tidy(s ?? ''));
  const good = names.filter(n => plainText(n).length >= 4 && !agentOf(n) && tokens(n).some(w => !DULL.has(w))).sort((a, b) => b.length - a.length), tight = s => plainText(s).replace(/ /g, '');
  const hit = raw.find(s => tokens(s).some(w => !DULL.has(w)) && !agentOf(s)) ?? '';
  if (hit) return { via, shop: good.find(n => ` ${plainText(hit)} `.includes(` ${plainText(n)} `) || tight(hit) === tight(n)) ?? shopName(hit, '', []) };
  return { via, shop: good.find(n => ` ${plainText(note)} `.includes(` ${plainText(n)} `)) ?? '' };
}
// Allerweltswörter beweisen nicht, dass zwei Buchungen zusammengehören.
const DULL = new Set('gmbh mbh gbr ohg bank ing ihr ihre einkauf bei und der die das von vom mit fuer europe deutschland germany paypal klarna sumup landesbank markt online shop store www com kauf kaufumsatz zahlung kartenzahlung lastschrift basislastschrift ueberweisung rechnung rechnungsnr referenz mandat sepa visa mastercard debitkarte eur euro sonstiges einzahlung verschiedenes'.split(' '));

// Kurzfassung des Banktexts für das Feld "Bemerkung": ohne Kennungen, Kartennummern, Datum und Ladenname. Leer, wenn nichts Brauchbares bleibt.
export function gist(r, who = '') {
  const s = [r.note, r.more].filter(Boolean).join(' · ').replace(/\b(EREF|MREF|CRED|KREF|ABWA|IBAN|BIC|Mandat\w*|Gl(ä|ae)ubiger\w*|End-to-End\w*)\b[\s:.+-]*\S*/gi, ' ').replace(/\bSVWZ\b[\s:+]*/gi, ' ').replace(/\S*\bPP\s*\.\s*\d+\s*\.\s*PP\S*/gi, ' ').replace(/\S*\/\/\S*(\/[A-Z]{2}\b)?/g, ' ')
    .replace(/\bNR\s+X+\s*\d+/gi, ' ').replace(/\b(ARN|KAUFUMSATZ|DEBITK\w*|VISA|MASTERCARD|GIROCARD|KARTENZAHLUNG|BASISLASTSCHRIFT|LASTSCHRIFT|FOLGENR|VERFALLD)\b[.:]?\S*/gi, ' ').replace(/\d{4}-\d\d-\d\d\S*/g, ' ').replace(/\d\d\.\d\d\.(\d{4}|\d\d)?/g, ' ').replace(/\d\d[:.]\d\d(\s*Uhr)?/gi, ' ')
    .replace(/,?\s*(Ihr\s+)?Einkauf\s+bei\b.*$/i, ' ').replace(/(?<!(rechnung|nummer|nr|rg|kunden\w*|vertrag\w*)[\s.:-]*)\b[\dA-Z]*\d{7,}[\dA-Z]*\b/gi, ' ').replace(/\s+/g, ' ').replace(/^[\s·.,;:/+-]+|[\s·,;:/+-]+$/g, '');
  const rest = tokens(s).filter(w => /[a-z]{3}/.test(w) && !DULL.has(w) && !tokens(who + ' ' + r.who).includes(w));
  return rest.length || /(rechnung|rg|kunden|vertrag)\w*[\s.:-]*(nr|nummer)?[\s.:-]*\w*\d/i.test(s) ? s.slice(0, 80) : '';
}
// "Für Alex" oder "Auslage Alex" im Text: Die Person muss es schon geben und darf nicht selbst der Empfänger sein.
export const lentTo = (db, r) => { const s = ' ' + plainText([r.note, r.more].filter(Boolean).join(' ')) + ' '; return db.persons.find(p => { const n = plainText(p.name); return n.length > 2 && !(' ' + plainText(r.who) + ' ').includes(` ${n} `) && (s.includes(` fuer ${n} `) || (/ (auslagen?|ausgelegt|vorgestreckt) /.test(s) && s.includes(` ${n} `))); })?.name ?? ''; };

const DEPOT = /wertpapier|sparplan|\bisin\b|depot/i, ATM = /bargeld|geldautomat|auszahlung|\bgaa?\b/i;

const OWN = /umbuchung|(ü|ue)bertrag|eigenes konto|tagesgeld|extra-?konto|sparkonto|sparbuch/i, INTEREST = /zins|abschluss/i;

// Unter diesem Schlüssel merkt sich die App einen selbst vergebenen Namen. Ohne erkannten Laden gibt es bei Zahlungsdiensten keinen.
export const rawKey = x => x.via ? (x.shop ? `${x.via}|${plainText(x.shop)}` : '') : plainText(x.r.who).replace(/\d+/g, ' ').replace(/ +/g, ' ').trim();
// Alle Dateien gemeinsam zuordnen. Ergebnis je Zeile: known = schon importiert, match = vorhandener Eintrag,
// pair = Umbuchung zwischen eigenen Konten, sonst neuer Eintrag t. check = bitte ansehen.
export function planAll(db, records, list) {
  const kindOf = id => db.places.find(p => p.id === id)?.kind, find = k => db.places.find(p => p.kind === k)?.id ?? '', count = {}, out = [], ids = new Set();
  for (const t of db.tx) if (t.who) count[t.who] = (count[t.who] ?? 0) + 1;
  const renamed = {}; for (const t of db.tx) if (t.kind !== 'move' && t.who) for (const b of Object.values(t.bank ?? {})) if (b.raw) renamed[b.raw] ??= t.who;
  const names = [...new Set([...db.persons.map(p => p.name), ...Object.keys(count)])], owners = list.map(l => tokens(l.file.owner)).filter(o => o.length > 1);
  const isOwn = who => { const w = tokens(who); return owners.some(o => o.every(x => w.includes(x))); };
  const ibans = {}; for (const p of db.places) if (p.iban) ibans[p.iban] = p.id; for (const l of list) if (l.file.iban) ibans[l.file.iban] = l.place;
  for (const { file, place } of list) {
    const used = new Set(db.tx.map(t => t.bank?.[place]?.id).filter(Boolean));
    for (const r of file.rows) {
      const id = 'b' + hash(place + '|' + r.key); if (ids.has(id)) continue; ids.add(id); r.date = dayOf(r); /* auch für einen früher angefangenen Import */ // überlappende Dateien desselben Kontos
      out.push({ r, id, place, ...merchant(r.who, fullNote(r), names), known: used.has(id) || (!!records[id] && !records[id].undone), skip: !!records['skip:' + id] && !records['skip:' + id].deleted });
    }
  }
  for (const x of out) x.named = (x.via ? '' : db.alias(x.r.who)) || (renamed[rawKey(x)] ?? '');
  const open = out.filter(x => !x.known), taken = new Set();
  // Ein selbst aufgeteilter Eintrag steht bei der Bank als eine Buchung, deshalb zählt hier die Summe.
  const cands = []; for (const t of db.tx) if (!t.split) cands.push(t); else if (t.id === t.split.id || !db.map.has(t.split.id)) {
    const parts = partsOf(db, t); if (t.id === parts[0].id) cands.push(parts.length > 1 ? { ...t, cents: parts.reduce((s, p) => s + p.cents, 0), parts } : t);
  }
  const match = test => {
    const pairs = [];
    for (const x of open) if (!x.match && !x.pair) for (const t of cands) {
      if (t.cents !== x.r.cents || t.bank?.[x.place]) continue;
      const move = t.kind === 'move' && (x.r.kind === 'exp' ? t.place : t.to) === x.place;
      if (move !== test || (!move && (t.kind !== x.r.kind || (t.place && t.place !== x.place)))) continue;
      const d = days(t.date, x.r.booked), a = new Set([...tokens(x.r.who + ' ' + fullNote(x.r)), ...tokens(x.shop), ...tokens(x.named)]), has = s => tokens(s).some(w => !DULL.has(w) && a.has(w));
      if (d < -3 || d > 10) continue;
      const related = move || has(t.who) || (Math.abs(d) <= 5 && has(t.note ?? ''));
      // Zwei Läden, die du beide gut kennst, sind trotz gleichen Betrags verschiedene Buchungen.
      const name = x.named || x.shop || shopName(x.r.who, '', names); if (!related && !agentOf(t.who) && name !== t.who && count[name] >= 3 && count[t.who] >= 3) continue;
      if (!related && Math.abs(d) > 5) continue;
      pairs.push({ x, t, score: Math.min(Math.abs(d), Math.abs(days(t.date, x.r.date))) + (related ? 0 : 20), related, key: move ? t.id + '|' + x.place : t.id });
    }
    for (const p of pairs.sort((a, b) => a.score - b.score)) if (!p.x.match && !taken.has(p.key)) { p.x.match = p.t; p.x.sure = p.related; taken.add(p.key); }
  };
  // Dieselbe Umbuchung steht auf zwei Konten. Früher importierte Gegenbuchungen zählen mit.
  const old = db.tx.filter(t => t.source === 'bank' && t.kind !== 'move' && !t.splits && !t.split && t.place && db.rest.get(t.id) === t.cents)
    .map(t => ({ old: t, place: t.place, r: { kind: t.kind, cents: t.cents, booked: t.bank?.[t.place]?.date ?? t.date, who: t.who, note: t.note, type: '', iban: '' } }));
  const twins = strong => {
    const pairs = [], side = k => [...open.filter(x => !x.match && !x.pair && x.r.kind === k), ...(strong ? old.filter(o => !o.pair && o.r.kind === k) : [])], byCents = new Map();
    for (const b of side('inc')) byCents.set(b.r.cents, [...(byCents.get(b.r.cents) ?? []), b]);
    for (const a of side('exp')) for (const b of byCents.get(a.r.cents) ?? []) {
      if (a.place === b.place || (a.old && b.old)) continue;
      const d = Math.abs(days(a.r.booked, b.r.booked)); if (d > (strong ? 4 : 2)) continue;
      const to = [a.r.iban && (ibans[a.r.iban] ?? '?'), b.r.iban && (ibans[b.r.iban] ?? '?')];
      if ((to[0] && to[0] !== '?' && to[0] !== b.place) || (to[1] && to[1] !== '?' && to[1] !== a.place)) continue;
      const hit = to[0] === b.place || to[1] === a.place, w = tokens(a.r.who), same = w.length > 1 && w.join() === tokens(b.r.who).join();
      const save = [a, b].some(x => kindOf(x.place) === 'savings' && !INTEREST.test(x.r.type + ' ' + x.r.note));
      const evidence = hit || save || same || isOwn(a.r.who) || isOwn(b.r.who) || OWN.test([a.r.type, a.r.note, b.r.type, b.r.note].join(' '));
      if (evidence === strong) pairs.push({ a, b, score: d + (hit ? 0 : 10) });
    }
    for (const { a, b } of pairs.sort((x, y) => x.score - y.score)) if (!a.pair && !b.pair && !a.maybe && !b.maybe) { if (strong) { a.pair = b; b.pair = a; } else { a.maybe = b; b.maybe = a; } }
  };
  match(true); twins(true); match(false); twins(false);
  for (const x of open) {
    const r = x.r, place = x.place, text = `${r.type} ${r.who} ${r.note}`, base = { id: x.id, type: 'tx', cents: r.cents, date: r.date, created: 0, source: 'bank', bank: { [place]: { id: x.id, date: r.booked } } };
    const p = r.kind === 'exp' ? db.plans.find(p => p.from === place && p.monthly === r.cents && DEPOT.test(text)) : null;
    const known = ibans[r.iban] && ibans[r.iban] !== place ? ibans[r.iban] : '', saver = kindOf(place) === 'savings';
    let other = p ? p.to : known || (DEPOT.test(text) ? find('depot') : ATM.test(r.type + ' ' + r.who) ? find('cash') : '');
    const term = !other && TERM.test(text) && !INTEREST.test(text) && db.places.find(p => p.id !== place && TERM.test(p.name)); if (term) { other = term.id; x.own = true; }
    if (!other && (isOwn(r.who) || (saver && !INTEREST.test(text)))) { // eigenes Konto, Gegenseite nur vermutet
      const bank = id => /\bing\b/i.test(db.places.find(p => p.id === id)?.name) ? 'ing' : 'vr', near = k => db.places.filter(p => p.kind === k && p.id !== place && !TERM.test(p.name)).sort((a, b) => (bank(b.id) === bank(place)) - (bank(a.id) === bank(place)))[0]?.id ?? '';
      other = saver ? near('giro') : /tagesgeld|extra|spar/i.test(text) ? near('savings') : near('giro'); x.own = true;
    }
    if (other && other !== place) x.t = { ...base, kind: 'move', month: r.date.slice(0, 7), who: '', note: (p?.name ?? fullNote(r)).slice(0, 300), cat: '', proj: '', forWho: '', place: r.kind === 'exp' ? place : other, to: r.kind === 'exp' ? other : place, ...(p ? { plan: p.id } : {}) };
    else {
      const who = x.named || x.shop || x.via || shopName(r.who, r.note, names), s = suggest(db, { kind: r.kind, who: x.via && !x.shop ? '' : who, note: fullNote(r) }); x.why = s.why; x.alt = s.alt;
      if (!s.cat) { s.cat = similar(db, { kind: r.kind, who, note: fullNote(r) }); if (s.cat) x.why = 'like'; }
      x.t = { ...base, kind: r.kind, who, note: ((x.shop ? `über ${x.via} · ` : '') + fullNote(r)).slice(0, 300), cat: s.cat ?? '', proj: s.proj ?? '', forWho: r.kind === 'exp' ? lentTo(db, r) : '', place, month: s.cat === 'Lohn' ? monthOfWage(r.date, r.note) : r.date.slice(0, 7) };
      if (!x.t.cat && INTEREST.test(text) && saver) x.t.cat = 'Sonstiges';
    }
    x.check = x.own || (x.t.kind !== 'move' && (!x.t.cat || !!x.alt || x.why === 'like'));
  }
  return out;
}
export const plan = (db, records, file, place) => planAll(db, records, [{ file, place }]);
// ---------- Buchung aufteilen ----------
// Jeder Teil ist ein eigener Eintrag auf demselben Konto. split merkt sich Herkunft, Gesamtbetrag, Konto und Richtung.
export function anchorOf(t) {
  if (t.kind !== 'move') return t.split && (t.split.place !== (t.place ?? '') || t.split.dir !== t.kind) ? null : { place: t.place ?? '', dir: t.kind };
  if (t.split) return (t.split.dir === 'exp' ? t.place : t.to) === t.split.place ? { place: t.split.place, dir: t.split.dir } : null;
  const tags = Object.keys(t.bank ?? {}).filter(p => p === t.place || p === t.to);
  return tags.length === 1 ? { place: tags[0], dir: tags[0] === t.place ? 'exp' : 'inc' } : null;
}
// Beträge prüfen. Ganz leere Zeilen zählen nicht mit.
export function readParts(parts, total) {
  const list = parts.filter(p => p.amount?.trim() || p.target || p.note?.trim() || p.forWho || p.proj).map(p => ({ ...p, cents: parseAmount(p.amount) })), rest = total - list.reduce((s, p) => s + (p.cents ?? 0), 0);
  const error = list.some(p => !p.cents) ? 'Bitte gib bei jedem Teil einen Betrag ein.' : rest <= 0 && list.length ? 'Die Teile sind zusammen so groß wie die ganze Buchung oder größer. Für den ersten Teil muss etwas übrig bleiben.' : list.some(p => p.target === 'new' && !p.fresh?.trim()) ? 'Bitte gib der neuen Kategorie einen Namen.' : '';
  return { list, rest, error };
}
// list aus readParts, target ist hier schon 'c:Kategorie', 'm:Konto' oder leer.
export function splitTx(t, anchor, list, ids) {
  if (!list.length) return [t];
  const split = t.split ?? { id: t.id, total: t.cents, place: anchor.place, dir: anchor.dir }, base = { type: 'tx', date: t.date, created: t.created, ...(t.source ? { source: t.source } : {}), ...(t.bank ? { bank: t.bank } : {}), split };
  return [{ ...t, cents: t.cents - list.reduce((s, p) => s + p.cents, 0), split }, ...list.map((p, i) => {
    const id = p.target.slice(2), note = p.note?.trim() || t.note || '', month = t.date.slice(0, 7);
    if (p.target[0] === 'm') return { ...base, id: ids[i], kind: 'move', cents: p.cents, month, who: '', note, cat: '', proj: '', forWho: '', place: anchor.dir === 'exp' ? anchor.place : id, to: anchor.dir === 'exp' ? id : anchor.place };
    return { ...base, id: ids[i], kind: anchor.dir, cents: p.cents, month: id === 'Lohn' ? monthOfWage(t.date, note) : month, who: p.who?.trim() || t.who || '', note, cat: id, proj: p.proj ?? '', forWho: anchor.dir === 'exp' ? p.forWho ?? '' : '', place: anchor.place };
  })];
}
export const partsOf = (db, t) => t.split ? db.tx.filter(x => x.split?.id === t.split.id).sort((a, b) => (b.id === t.split.id) - (a.id === t.split.id)) : [t];
// Aus den Teilen wird wieder ein Eintrag mit den Angaben des ersten Teils. Belege aller Teile bleiben erhalten.
export function joinSplit(parts) {
  const { split, ...first } = parts[0], files = parts.flatMap(p => p.files ?? []);
  return [{ ...first, cents: parts.reduce((s, p) => s + p.cents, 0), ...(files.length ? { files } : {}) }, ...parts.slice(1).map(p => ({ id: p.id, type: 'tx', deleted: true }))];
}
// Import zurücknehmen: Neues verschwindet, Vorhandenes bekommt seinen alten Stand. Hast du es danach bearbeitet, bleibt deine Fassung ohne die Bankdaten.
export function undo(records, entry) {
  const out = [];
  // Später abgetrennte Teile gehören zum ursprünglichen Eintrag und gehen denselben Weg.
  const kids = id => Object.values(records).filter(r => r.split?.id === id && r.id !== id && !r.deleted && !entry.changes[r.id]);
  for (const [id, { before, at }] of Object.entries(entry.changes)) {
    const now = records[id]; if (!now) continue;
    if (!before || before.deleted) { if (!now.deleted) out.push({ id, type: now.type, deleted: true, undone: true }); for (const k of kids(id)) out.push({ id: k.id, type: k.type, deleted: true, undone: true }); }
    else if (now.updatedAt === at) out.push(before);
    else if (!now.deleted) for (const r of [now, ...kids(id)]) { const n = { ...r }; for (const k of ['bank', 'iban']) if (before[k] === undefined) delete n[k]; else n[k] = before[k]; out.push(n); }
  }
  return out;
}
// Aus zwei Buchungen wird eine Umlegung. Sie merkt sich beide Banknummern, damit kein Import sie erneut anbietet.
export function transfer(x) {
  const [a, b] = x.r.kind === 'exp' ? [x, x.pair ?? x.maybe] : [x.pair ?? x.maybe, x], old = a.old ?? b.old, main = old ?? a.t;
  const { splits, flag, forWho, ...rest } = main, tag = s => s.old ? s.old.bank : { [s.place]: { id: s.id, date: s.r.booked } };
  return { ...rest, id: old?.id ?? a.id, kind: 'move', who: '', cat: '', proj: '', forWho: '', month: main.date.slice(0, 7), place: a.place, to: b.place, bank: { ...tag(a), ...tag(b) } };
}
// Vorhandenen Eintrag um die Bankbuchung ergänzen, eigene Angaben bleiben unverändert.
export function enrich(t, x, place) {
  const n = { ...t, bank: { ...t.bank, [place]: { id: x.id, date: x.r.booked } } };
  if (t.kind !== 'move' && !t.place) n.place = place;
  if (t.kind !== 'move' && !t.who && x.t.who) { n.who = x.t.who; if (/^Ohne (Empfänger|Absender)$/.test(t.flag ?? '')) delete n.flag; }
  return n;
}
