// Rechenkern: reine Funktionen, Beträge immer in Cent.
export const LIQUID = ['giro', 'cash'];

export function parseAmount(text) {
  let s = String(text ?? '').replace(/[€\s]/g, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const sep = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  let whole = s, frac = '';
  if (sep >= 0 && s.length - sep - 1 <= 2) { whole = s.slice(0, sep); frac = s.slice(sep + 1); }
  whole = whole.replace(/[.,]/g, '') || '0';
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}
export const euro = c => (c / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
export const plain = c => (c / 100).toFixed(2).replace('.', ',');

const pad = n => String(n).padStart(2, '0');
export const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function addMonth(m, n) {
  const [y, mo] = m.split('-').map(Number), t = y * 12 + mo - 1 + n;
  return `${Math.floor(t / 12)}-${pad(t % 12 + 1)}`;
}
const NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const monthName = m => `${NAMES[+m.slice(5) - 1]} ${m.slice(0, 4)}`;
export const monthShort = m => NAMES[+m.slice(5) - 1].slice(0, 3);
export const dateDe = d => d.split('-').reverse().join('.');
export const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

// Der neuere Stand jedes Datensatzes gewinnt, bei Gleichstand entscheidet der Inhalt (auf allen Geräten gleich).
export function merge(a, b) {
  const out = { ...a };
  for (const [id, r] of Object.entries(b)) {
    const o = out[id];
    if (!o || r.updatedAt > o.updatedAt || (r.updatedAt === o.updatedAt && JSON.stringify(r) > JSON.stringify(o))) out[id] = r;
  }
  return out;
}

// Weitere Namen einer Person (aka), zum Beispiel wie sie bei der Bank heißt. Die Einträge selbst bleiben unverändert,
// deshalb ist alles wieder wie vorher, sobald ein Name entfernt wird.
export const nameKey = s => String(s ?? '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^\p{L}\d]+/gu, ' ').trim().split(' ').sort().join(' ');
export function aliases(persons) {
  const list = persons.flatMap(p => (p.aka ?? []).map(a => ({ name: p.name, key: nameKey(a) }))).filter(a => a.key), seen = new Map();
  if (!list.length) return () => '';
  const own = new Set(persons.map(p => nameKey(p.name)));
  const find = who => {
    const key = nameKey(who); if (!key) return ''; const same = list.find(a => a.key === key); if (same) return same.name; if (own.has(key)) return '';
    // Bei Vor- und Nachname dürfen bis zu zwei Wörter dazukommen, etwa ein zweiter Vorname. Passt es auf zwei Personen, bleibt der Name stehen.
    const w = key.split(' '), hit = new Set(list.filter(a => { const k = a.key.split(' '); return k.length > 1 && w.length <= k.length + 2 && k.every(x => w.includes(x)); }).map(a => a.name));
    return hit.size === 1 ? [...hit][0] : '';
  };
  return who => { if (!who) return ''; if (!seen.has(who)) seen.set(who, find(who)); return seen.get(who); };
}

export function build(records) {
  const by = {};
  for (const r of Object.values(records)) if (!r.deleted) (by[r.type] ??= []).push(r);
  const alias = aliases(by.person ?? []);
  const named = r => { const who = alias(r.who), forWho = alias(r.forWho); return who || forWho ? { ...r, ...(who ? { who } : {}), ...(forWho ? { forWho } : {}) } : r; };
  if (by.tx) by.tx = by.tx.map(named); if (by.contract) by.contract = by.contract.map(named);
  const tx = (by.tx ?? []).sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
  const map = new Map(tx.map(t => [t.id, t]));
  const rest = new Map(tx.map(t => [t.id, t.cents]));
  const links = [], rejected = new Set();
  for (const l of (by.link ?? []).sort((a, b) => a.id < b.id ? -1 : 1)) {
    if (l.status === 'nein') { rejected.add(l.exp + '|' + l.inc); continue; }
    if (map.get(l.exp)?.kind !== 'exp' || map.get(l.inc)?.kind !== 'inc') continue;
    const cents = Math.min(l.cents, rest.get(l.exp), rest.get(l.inc));
    if (cents <= 0) continue;
    rest.set(l.exp, rest.get(l.exp) - cents); rest.set(l.inc, rest.get(l.inc) - cents);
    links.push({ ...l, cents });
  }
  const sort = k => (by[k] ?? []).sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.name.localeCompare(b.name, 'de'));
  return { alias, tx, map, rest, links, rejected, counts: by.count ?? [], places: sort('place'), plans: sort('plan'), contracts: sort('contract'), norec: new Set((by.norec ?? []).map(r => r.id)), cats: sort('cat'), projects: sort('project'), persons: sort('person') };
}

// Zerlegt einen Eintrag in Anteile je Monat und Projekt, nach Abzug von Erstattungen.
export function lines(db, t) {
  if (t.kind === 'move') return [];
  let left = db.rest.get(t.id);
  const out = [];
  for (const s of t.splits ?? []) {
    const c = Math.min(s.cents, left); left -= c;
    if (c > 0) out.push({ t, cents: c, month: s.month || t.month, proj: s.proj || t.proj || '', cat: t.cat, label: s.label });
  }
  if (left > 0) out.push({ t, cents: left, month: t.month, proj: t.proj || '', cat: t.cat });
  return out;
}
// Für jemanden ausgelegt und noch nicht als erledigt markiert. Offen ist davon nur, was nicht verrechnet ist.
export const isLent = t => t.kind === 'exp' && !!t.forWho && !t.settled;
// own: offene Auslagen zählen nicht als eigene Ausgabe, sondern getrennt als "lent".
export function stats(db, test, own = false) {
  const r = { inc: 0, exp: 0, lent: 0, cats: {}, wage: false };
  for (const t of db.tx) for (const l of lines(db, t)) if (test(l)) {
    if (t.kind === 'inc') { r.inc += l.cents; if (t.cat === 'Lohn') r.wage = true; }
    else if (own && isLent(t)) r.lent += l.cents;
    else { r.exp += l.cents; r.cats[t.cat] = (r.cats[t.cat] ?? 0) + l.cents; }
  }
  r.cats = Object.entries(r.cats).sort((a, b) => b[1] - a[1]);
  return r;
}

// Kontostand: letzter gezählter Stand plus alles, was danach passiert ist.
export function balance(db, place) {
  const last = db.counts.filter(c => c.place === place).sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created)[0];
  if (!last) return null;
  let sum = last.cents;
  for (const t of db.tx) {
    const booked = t.bank?.[place]?.date, date = booked ?? t.date;
    // Stand aus der Bankdatei: selbst Eingetragenes ohne Buchung ist dort noch nicht enthalten.
    const waiting = last.bank && !booked && t.source !== 'excel' && days(t.date, last.date) >= 0 && days(t.date, last.date) <= 14;
    if (!waiting && (date < last.date || (date === last.date && (booked || t.created <= last.created)))) continue;
    if (t.place === place) sum += t.kind === 'inc' ? t.cents : -t.cents;
    if (t.kind === 'move' && t.to === place) sum += t.cents;
  }
  return sum;
}
export function available(db, month) {
  // keep = was auf dem Konto bleiben soll. Beim Tagesgeld zählt auf Wunsch (surplus) nur, was darüber liegt.
  let known = false, money = 0, keep = 0, extra = 0;
  for (const p of db.places) {
    const liquid = LIQUID.includes(p.kind); if (!liquid && !(p.kind === 'savings' && p.surplus)) continue;
    const b = balance(db, p.id); if (b === null) continue;
    if (liquid) { known = true; money += b; keep += p.keep ?? 0; } else extra += Math.max(0, b - (p.keep ?? 0));
  }
  const pending = db.plans.filter(p => !p.paused && (p.start ?? '') <= month && !planBooked(db, p, month));
  const reserved = pending.reduce((s, p) => s + p.monthly, 0);
  return { known, money, keep, extra, reserved, free: money + extra - keep - reserved };
}
export const wageMonth = d => +d.slice(8) <= 15 ? addMonth(d.slice(0, 7), -1) : d.slice(0, 7);
// Monat aus dem Zweck ("Lohn Oktober", "Gehalt 10/2026"), sonst nach Zahltag geschätzt.
export function monthOfWage(date, note) {
  const y = +date.slice(0, 4), mo = +date.slice(5, 7), m = /\b(0?[1-9]|1[0-2])[./](20\d\d)\b/.exec(note), t = note.toLowerCase();
  if (m) return `${m[2]}-${pad(+m[1])}`;
  const i = NAMES.findIndex(n => t.includes(n.toLowerCase()));
  return i < 0 ? wageMonth(date) : `${i + 1 > mo ? y - 1 : y}-${pad(i + 1)}`;
}
export const planBooked = (db, p, month) => db.tx.some(t => t.plan === p.id && t.kind === 'move' && t.month === month);
export const planSaved = (db, p) => db.tx.filter(t => t.plan === p.id && t.kind === 'move').reduce((s, t) => s + t.cents, p.saved ?? 0);

const STOP = new Set('auslage auslagen gutschrift erstattung erstattet lohn gehalt sonstiges sonstige zubehör verschiedenes geld rückgabe für und von mit der die das über gmbh bank europe paypal klarna sumup landesbank einkauf kauf kaufumsatz visa lastschrift kartenzahlung überweisung rechnung deutschland germany online shop markt'.split(' '));
const words = s => new Set(String(s ?? '').toLowerCase().split(/[^a-zäöüß0-9]+/).filter(w => w.length >= 4 && !STOP.has(w)));
function related(inc, exp) {
  if (exp.forWho && exp.forWho === inc.who) return true;
  const a = words(inc.who + ' ' + inc.note), b = words(exp.who + ' ' + exp.note);
  for (const w of a) if (b.has(w)) return true;
  return false;
}
// Verteilt einen Betrag der Reihe nach auf die gewählten Zahlungen. Die letzte bekommt, was übrig ist.
export const allot = (amount, list) => list.map(x => { const cents = Math.min(x.cents, amount); amount -= cents; return { id: x.id, cents }; });
// Sucht zu einer Einnahme passende Auslagen. auto = eindeutig, sonst nur ein Vorschlag.
export function findMatch(db, inc) {
  const amount = db.rest.get(inc.id);
  if (inc.kind !== 'inc' || inc.cat === 'Lohn' || amount !== inc.cents) return null;
  const near = db.tx.filter(e => e.kind === 'exp' && db.rest.get(e.id) > 0 && !db.rejected.has(e.id + '|' + inc.id) && days(e.date, inc.date) >= -7 && days(e.date, inc.date) <= 90);
  const rest = e => db.rest.get(e.id), rel = near.filter(e => related(inc, e));
  const hit = (auto, list) => ({ auto, inc, parts: list.map(e => ({ exp: e, cents: Math.min(rest(e), amount) })) });
  const exact = rel.filter(e => rest(e) === amount);
  if (exact.length) return hit(exact.length === 1, [exact[0]]);
  const c = rel.slice(0, 14), sums = [];
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) {
    if (rest(c[i]) + rest(c[j]) === amount) sums.push([c[i], c[j]]);
    for (let k = j + 1; k < c.length; k++) if (rest(c[i]) + rest(c[j]) + rest(c[k]) === amount) sums.push([c[i], c[j], c[k]]);
  }
  if (sums.length) return hit(sums.length === 1, sums[0]);
  const same = near.find(e => rest(e) === amount);
  if (same) return hit(false, [same]);
  const close = rel.filter(e => Math.abs(rest(e) - amount) <= Math.max(200, amount * 0.1)).sort((x, y) => Math.abs(days(x.date, inc.date)) - Math.abs(days(y.date, inc.date)))[0];
  if (close) return hit(false, [close]);
  if (/gutschrift|erstatt|auslage|rück/i.test(inc.note)) {
    const big = rel.find(e => rest(e) > amount);
    if (big) return hit(false, [big]);
  }
  return null;
}

const HINTS = [
  ['3D-Druck', /bambu|filament|3d-?druck|\.stl|inserts/], ['FPV', /\bfpv|drohne|lipo|banggood/], ['Friseur', /friseur|haare/],
  ['Auto', /caddy|autodoc|kfz|tanken|tankstelle|sprit|parken|\bjet\b|\baral\b|\bshell\b|\besso\b|totalenergies|parkhaus|raststätte|inspektion|(?:\b|winter|sommer|ganzjahres)reifen|hauptuntersuchung/], ['Kleidung', /kleidung|strauss|schuhe|jacke|hose|\bonly\b|olymp|cloppenburg/],
  ['Spenden', /spende|open ?door/], ['Geschenke', /geschenk/], ['Abos & Versicherung', /versicherung|envivas|\bwow\b|streaming|\babo\b|netflix|spotify|disney|icloud|google one|telekom|vodafone/],
  ['Gesundheit', /zahnarzt|apotheke|\bpzr\b|\barzt|arztpraxis|zahnreinigung|physio|optiker|medikament/], ['Schule', /schul(?![zdt])|buchner|europa verlag|exkursion/], ['Freizeit', /cineplex|kino|bowling|(?<!bei)spiel|abiball/],
  ['Essen', /penny|netto|rewe|edeka|lidl|aldi|wasgau|görtz|wilhelmis|döner|pizza|burger|mcdonald|mittag|(?<![hmr])essen|snack|restaurant|café|cafe|bäcker|baecker|kaufland|\bnorma\b|\beis\b|\bmetro\b|lebensmittel/],
  ['Werkstatt', /bauhaus|\bobi\b|festool|tanos|werkzeug|contorion|werkstatt/], ['Technik', /kabel|handy|tallylight|powerbank/],
];
const MONTH = new Set(NAMES.map(n => n.toLowerCase())), wordsOf = new WeakMap();
// Wörter und Nummern, an denen man einen Beleg wiedererkennt. Jahreszahlen, kurze Zahlen und Monatsnamen zählen nicht.
const marksIn = s => new Set((s.toLowerCase().match(/[\p{L}\d][\p{L}\d-]{3,}/gu) ?? []).filter(w => !MONTH.has(w) && !/^\d{4}(-\d\d){0,2}$/.test(w)));
// Gleicher Laden, verschiedene Kategorien: Steht im Text dieselbe Kundennummer oder dasselbe Wort wie früher, gilt die Kategorie von damals.
function fromPast(past, note) {
  const cats = new Set();
  for (const w of marksIn(note)) {
    const hit = past.filter(t => { if (!wordsOf.has(t)) wordsOf.set(t, marksIn(t.note ?? '')); return wordsOf.get(t).has(w); });
    if (!hit.length || hit.length === past.length || (hit.length < 2 && (w.match(/\d/g) ?? []).length < 5)) continue;
    if (hit.every(t => t.cat === hit[0].cat)) cats.add(hit[0].cat);
  }
  return cats.size === 1 ? [...cats][0] : undefined;
}
// Letzter Versuch: Wörter, die in anderen Einträgen mindestens zweimal und immer bei derselben Kategorie standen.
const allWords = new WeakMap();
export function similar(db, { kind, who = '', note = '' }) {
  const cats = new Set();
  for (const w of marksIn(who + ' ' + note)) {
    if (STOP.has(w) || /\d/.test(w)) continue;
    const hit = db.tx.filter(t => { if (t.kind !== kind || !t.cat) return false; if (!allWords.has(t)) allWords.set(t, marksIn(t.who + ' ' + (t.note ?? ''))); return allWords.get(t).has(w); });
    if (hit.length > 1 && hit[0].cat !== 'Sonstiges' && hit.every(t => t.cat === hit[0].cat)) cats.add(hit[0].cat);
  }
  const c = [...cats][0]; return cats.size === 1 && db.cats.some(x => x.name === c && x.kind === kind) ? c : '';
}
// why = 'note', wenn der Text der Buchung entschieden hat. alt = der Text spricht für eine andere Kategorie als gewohnt.
// Schlägt aus früheren Einträgen, Stichwörtern und genannten Namen eine Zuordnung vor.
export function suggest(db, { kind, who = '', note = '' }) {
  const text = (who + ' ' + note).toLowerCase(), out = {}, count = {};
  const key = who.trim().toLowerCase();
  const past = key ? db.tx.filter(t => t.kind === kind && t.who.trim().toLowerCase() === key) : [];
  for (const t of past) count[t.cat] = (count[t.cat] ?? 0) + 1;
  const total = Object.values(count).reduce((a, b) => a + b, 0), best = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  const has = c => db.cats.some(x => x.name === c && x.kind === kind);
  const lower = note.toLowerCase(), usual = !!best && best[1] / total >= 0.75, seen = fromPast(past, note);
  const named = db.cats.find(c => c.kind === kind && c.name.length > 3 && c.name !== 'Sonstiges' && ` ${lower.replace(/[^\p{L}\d]+/gu, ' ')} `.includes(` ${c.name.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ')} `))?.name;
  const told = (kind === 'exp' ? HINTS.find(([c, re]) => has(c) && re.test(lower))?.[0] : undefined) ?? named;
  if (seen && has(seen)) { out.cat = seen; out.why = 'note'; }
  else if (kind === 'inc') {
    if (/lohn|gehalt/.test(text)) out.cat = 'Lohn';
    else if (/erstatt|gutschrift|auslage/.test(text)) out.cat = 'Erstattung';
    else if (/geschenk|geburtstag|taschengeld|weihnacht/.test(text)) out.cat = 'Geschenk';
    if (out.cat && !has(out.cat)) delete out.cat;
    if (!out.cat && !usual && told) { out.cat = told; out.why = 'note'; }
  } else if (!usual) { if (told) { out.cat = told; out.why = 'note'; } else out.cat = HINTS.find(([c, re]) => has(c) && re.test(text))?.[0]; }
  out.cat ??= best?.[0];
  if (out.cat && !has(out.cat)) delete out.cat;
  if (told && out.cat && out.why !== 'note' && told !== out.cat && out.cat !== 'Lohn') out.alt = told;
  out.proj = db.projects.find(p => p.name.toLowerCase().split(/\s+/).some(w => w.length > 3 && w !== 'montage' && text.includes(w)))?.name;
  if (kind === 'exp') out.forWho = db.persons.find(p => /auslage|ausgelegt|für|zurück/.test(note.toLowerCase()) && note.toLowerCase().includes(p.name.toLowerCase()))?.name;
  return out;
}

// Läden der letzten vier Monate, bei denen du mindestens zweimal bezahlt hast, die häufigsten zuerst. Es zählt der neueste Eintrag.
export function frequent(db, day, max = 6) {
  const g = new Map();
  for (const t of db.tx) if (t.kind === 'exp' && t.who && t.date <= day && days(t.date, day) <= 120) { const o = g.get(t.who); if (!o) g.set(t.who, { n: 1, t }); else { o.n++; if (t.date > o.t.date) o.t = t; } }
  return [...g.values()].filter(o => o.n > 1).sort((a, b) => b.n - a.n || b.t.date.localeCompare(a.t.date)).slice(0, max).map(({ t }) => ({ who: t.who, cat: t.cat, place: t.place }));
}
// Bis zu welchem Buchungstag je Konto Bankumsätze übernommen sind.
export function bankUntil(db) {
  return db.places.map(p => [p.name, db.tx.map(t => t.bank?.[p.id]?.date ?? '').sort().at(-1)]).filter(([, d]) => d);
}

// ---------- Verträge und Abos ----------
export const EVERY = [[1, 'Monat', 'jeden Monat'], [3, 'Quartal', 'jedes Quartal'], [6, 'Halbjahr', 'jedes Halbjahr'], [12, 'Jahr', 'jedes Jahr']];
const utc = d => new Date(d + 'T00:00:00Z');
export const addDays = (d, n) => new Date(utc(d).getTime() + n * 864e5).toISOString().slice(0, 10);
// Immer vom ersten Termin aus rechnen, sonst rutscht der 31. dauerhaft auf den 28.
export function addMonths(d, n) {
  const m = addMonth(d.slice(0, 7), n), last = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate();
  return `${m}-${pad(Math.min(+d.slice(8), last))}`;
}
// Bis wann der Vertrag sicher läuft: gekündigt oder ohne Verlängerung.
export const stopOf = c => c.end && (c.cancelled || !c.renew) ? c.end : null;
export const running = (c, day) => !stopOf(c) || stopOf(c) >= day;
export function dues(c, from, to) {
  const out = [], stop = stopOf(c);
  for (let k = 0; k < 2400; k++) { const d = addMonths(c.first, k * c.every); if (d > to || (stop && d > stop)) break; if (d >= from) out.push(d); }
  return out;
}
const plainName = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
function sameName(a, b) {
  const x = plainName(a), y = plainName(b); if (!x || !y) return false;
  return x === y || (Math.min(x.length, y.length) >= 4 && (` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `)));
}
const nearly = (a, b) => Math.abs(a - b) <= Math.max(200, b * 0.35);
// Ordnet Abbuchungen den Verträgen zu, jede höchstens einem: gleicher Name, ähnlicher Betrag, der nächste gewinnt.
const paidCache = new WeakMap();
export function payments(db) {
  if (paidCache.has(db)) return paidCache.get(db);
  const out = new Map(db.contracts.map(c => [c.id, []]));
  if (db.contracts.length) for (const t of db.tx) {
    if (t.kind !== 'exp') continue;
    const c = db.contracts.filter(c => nearly(t.cents, c.cents) && (sameName(t.who, c.who || c.name) || sameName(t.who, c.name))).sort((a, b) => Math.abs(t.cents - a.cents) - Math.abs(t.cents - b.cents) || (a.id < b.id ? -1 : 1))[0];
    if (c) out.get(c.id).push(t);
  }
  paidCache.set(db, out); return out;
}
export const isPaid = (db, c, due) => payments(db).get(c.id).some(t => { const n = days(due, t.date); return n >= -7 && n <= 10; });
export const nextDue = (db, c, day) => dues(c, day, addMonths(day, c.every * 2 + 1)).find(d => !isPaid(db, c, d)) ?? null;
// Was laut Verträgen in diesem Monat ab heute noch abgebucht wird.
export function stillDue(db, day) {
  const end = addDays(addMonths(day.slice(0, 7) + '-01', 1), -1);
  return db.contracts.flatMap(c => dues(c, day, end).filter(d => !isPaid(db, c, d)).map(date => ({ c, date }))).sort((a, b) => a.date.localeCompare(b.date));
}
export const fixedCosts = (db, day) => Math.round(db.contracts.filter(c => running(c, day)).reduce((s, c) => s + c.cents / c.every, 0));
// Nächster Termin, bis zu dem gekündigt sein muss. notice: "1m", "2w" oder leer.
export function cancelBy(c, day) {
  if (!c.end || c.cancelled || !c.renew) return null;
  const n = parseInt(c.notice) || 0;
  for (let k = 0; k < 2400; k++) {
    const end = addMonths(c.end, k * c.renew), by = !n ? end : c.notice.endsWith('w') ? addDays(end, -7 * n) : addMonths(end, -n);
    if (by >= day) return { by, end };
  }
  return null;
}
// Beträge, die sich gegenüber der letzten Abbuchung geändert haben.
export function newPrice(db, c, day) {
  const t = payments(db).get(c.id)[0];
  return t && t.cents !== c.cents && t.date >= c.first && days(t.date, day) <= c.every * 31 + 15 ? t : null;
}
// Sucht regelmäßige Abbuchungen: gleicher Name, fast gleicher Betrag, gleichmäßiger Abstand.
export function findRecurring(db, day) {
  const groups = new Map(), out = [], taken = new Set([...payments(db).values()].flat().map(t => t.id));
  for (const t of db.tx) if (t.kind === 'exp' && t.who && !t.forWho && !taken.has(t.id)) { const k = plainName(t.who); groups.has(k) ? groups.get(k).push(t) : groups.set(k, [t]); }
  for (const [key, list] of groups) {
    const left = [...list];
    while (left.length > 1) {
      const last = left[0], set = left.filter(t => Math.abs(t.cents - last.cents) <= Math.max(50, last.cents * 0.1)); for (const t of set) left.splice(left.indexOf(t), 1);
      const gaps = set.slice(1).map((t, i) => days(t.date, set[i].date)), fits = (a, b) => gaps.every(g => g >= a && g <= b);
      const every = set.length > 2 && fits(24, 38) ? 1 : set.length > 2 && fits(80, 102) ? 3 : set.length > 2 && fits(170, 195) ? 6 : set.length > 1 && fits(350, 380) ? 12 : 0;
      if (!every || days(last.date, day) > every * 31 + 15) continue;
      // Läden, bei denen auch sonst oft eingekauft wird, nur bei genau gleichem Betrag.
      if (set.length < list.length * 0.6 && set.some(t => t.cents !== last.cents)) continue;
      const id = `norec:${key}:${every}:${Math.round(last.cents / 100)}`; if (db.norec.has(id)) continue;
      let k = 1; while (addMonths(last.date, k * every) < day) k++;
      out.push({ id, name: last.who, who: last.who, cents: last.cents, every, first: addMonths(last.date, k * every), cat: last.cat, place: last.place, n: set.length });
    }
  }
  return out.sort((a, b) => b.cents / b.every - a.cents / a.every);
}

// ---------- Budgets: Betrag im Monat je Kategorie ----------
export function budgets(db, month) {
  const spent = Object.fromEntries(stats(db, l => l.month === month, true).cats);
  return db.cats.filter(c => c.kind === 'exp' && c.budget > 0).map(c => { const s = spent[c.name] ?? 0; return { cat: c.name, budget: c.budget, spent: s, pct: Math.round(s / c.budget * 100), left: c.budget - s }; });
}
// Durchschnitt der letzten drei vollen Monate als Hilfe beim Festlegen.
export function usualSpend(db, month) {
  const from = addMonth(month, -3), s = stats(db, l => l.month >= from && l.month < month, true).cats;
  return Object.fromEntries(s.map(([n, v]) => [n, Math.round(v / 3)]));
}
