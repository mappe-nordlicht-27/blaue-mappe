import * as M from './model.js';
import * as S from './store.js';
import * as C from './crypto.js';
import { TOPICS, findHelp, helpFor } from './help.js';
import * as B from './bank.js';
import * as O from './github.js';

const { euro } = M, $ = s => document.querySelector(s);
const view = $('#view'), nav = $('#nav'), dlg = $('#dlg'), helpDlg = $('#help');
const today = () => M.isoDate(new Date());
const uid = () => crypto.randomUUID();
const VERSION = 49; // immer gleich der Zahl in sw.js
let recs = {}, db = M.build({}), page = 'start', month = today().slice(0, 7), detail = null, showHome = false, unlocked = false, hiddenAt = 0;
let filter = { q: '', cat: '', month: '' }, limit = 60;
const wide = matchMedia('(min-width:1000px)');
const openCards = new Set(wide.matches ? ['cats', 'hist', 'plans', 'pcats'] : ['cats']);

// ---------- Darstellung: alle eingesetzten Werte werden maskiert ----------
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = v => v instanceof Raw ? v.s : Array.isArray(v) ? v.map(esc).join('') : v === false || v == null ? '' : String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const html = (s, ...v) => new Raw(s.reduce((o, p, i) => o + p + (i < v.length ? esc(v[i]) : ''), ''));
const ICON = { help: 'M12 21a9 9 0 100-18 9 9 0 000 18M9.5 9.5a2.5 2.5 0 115 0c0 1.7-2.5 2-2.5 3.7M12 17h.01', start: 'M3 11l9-8 9 8M5 10v10h14V10', list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01', plus: 'M12 5v14M5 12h14', projects: 'M3 6h6l2 2h10v11H3z', persons: 'M9 11a4 4 0 100-8 4 4 0 000 8M2 21a7 7 0 0114 0M16 3.5a4 4 0 010 7M18 14a7 7 0 014 7', close: 'M6 6l12 12M18 6L6 18', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', gear: 'M12 15a3 3 0 100-6 3 3 0 000 6M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12M12 15a3 3 0 100-6 3 3 0 000 6', eyeoff: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12M12 15a3 3 0 100-6 3 3 0 000 6M4 20L20 4', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', plan: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 15l3 3 5-5' };
const icon = n => html`<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;
const signed = c => (c < 0 ? '−' : '+') + euro(Math.abs(c));
const bal = c => c === null ? '–' : (c < 0 ? '−' : '') + euro(Math.abs(c));
const toast = t => { $('#toast').textContent = t; clearTimeout(toast.t); toast.t = setTimeout(() => $('#toast').textContent = '', 4500); };

let track = null, imports = []; // imports: die letzten Bankimporte, nur auf diesem Gerät
async function save(...list) {
  const now = Date.now(), ch = {};
  for (const r of list) ch[r.id] = { ...r, updatedAt: Math.max(now, (recs[r.id]?.updatedAt ?? 0) + 1) };
  if (track) for (const id of Object.keys(ch)) track[id] ??= { before: recs[id] ?? null };
  recs = await S.saveRecords(ch); db = M.build(recs);
  channel?.postMessage('neu'); syncSoon();
}
const remove = r => save({ id: r.id, type: r.type, deleted: true });
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('finanzen') : null;
if (channel) channel.onmessage = async () => { recs = await S.loadRecords(); db = M.build(recs); await applyPin(); if (!dlg.open) { useImp(await S.getMeta('import')); if (unlocked) render(); } };

// ---------- Bausteine ----------
const card = (key, title, body) => html`<details class="card" data-card="${key}" ${openCards.has(key) ? new Raw('open') : ''}><summary>${title}</summary>${body}</details>`;
// Offen = für jemanden ausgelegt, noch nicht ganz zurückbekommen und nicht als erledigt markiert.
const openRest = t => M.isLent(t) ? db.rest.get(t.id) : 0;
const openSum = list => list.reduce((s, t) => s + openRest(t), 0);
const openTag = c => c > 0 ? html`<span class="tag o">offen ${euro(c)}</span>` : '';
function txRow(t) {
  const rest = db.rest.get(t.id), move = t.kind === 'move', op = openRest(t), net = !move && rest !== t.cents && !op;
  const name = move ? `${place(t.place)} → ${place(t.to)}` : t.who || 'Ohne Namen';
  if (wide.matches) return html`<button class="row t ${op ? 'open' : ''}" data-act="tx" data-id="${t.id}"><span class="s">${M.dateDe(t.date)}</span><span>${name}</span><span class="s" title="${t.note}">${t.files?.length ? 'Beleg · ' : ''}${t.flag ? 'prüfen · ' : ''}${t.note}</span><span>${move ? 'Umgelegt' : t.cat}</span><span class="s x">${t.proj}</span><span class="s x">${move ? '' : place(t.place)}</span><span class="num">${move ? euro(t.cents) : signed(t.kind === 'inc' ? t.cents : -t.cents)}${net ? html`<br><span class="s">bleibt ${euro(rest)}</span>` : op ? html`<br>${openTag(op)}` : ''}</span></button>`;
  return html`<button class="row ${op ? 'open' : ''}" data-act="tx" data-id="${t.id}"><span>${name}<br><span class="s">${M.dateDe(t.date)}${t.note ? ' · ' + (t.note.length > 100 ? t.note.slice(0, 100) + ' …' : t.note) : ''}</span><br>${move ? html`<span class="tag w">Umgelegt</span>` : html`<span class="tag">${t.cat}</span>`}${t.proj && html`<span class="tag w">${t.proj}</span>`}${t.files?.length ? html`<span class="tag w">Beleg</span>` : ''}${t.flag && html`<span class="tag w">prüfen</span>`}</span>
  <span class="num" style="text-align:right">${move ? euro(t.cents) : signed(t.kind === 'inc' ? t.cents : -t.cents)}${net ? html`<br><span class="s">bleibt ${euro(rest)}</span>` : op ? html`<br>${openTag(op)}` : ''}</span></button>`;
}
const table = list => html`${wide.matches && list.length ? html`<div class="thead t"><span>Datum</span><span>Name</span><span>Zweck</span><span>Kategorie</span><span class="x">Projekt</span><span class="x">Konto</span><span class="num">Betrag</span></div>` : ''}${list.map(txRow)}`;
const openFirst = list => { const o = list.filter(openRest); return o.length ? html`<h2 class="osum">Noch offen (${o.length}) ${openTag(openSum(o))}</h2>${table(o)}${o.length < list.length ? html`<h2 style="margin-top:24px">Alle weiteren</h2>${table(list.filter(t => !openRest(t)))}` : ''}` : table(list); };
const place = id => db.places.find(p => p.id === id)?.name ?? '';
const options = (list, sel, empty) => html`${empty !== undefined ? html`<option value="">${empty}</option>` : ''}${list.map(x => { const [v, n] = Array.isArray(x) ? x : [x, x]; return html`<option value="${v}" ${v === sel ? new Raw('selected') : ''}>${n}</option>`; })}`;
const monthPick = () => html`<div class="r"><button class="ghost" data-act="month" data-n="-1" aria-label="Voriger Monat">${icon('left')}</button><h2>${M.monthName(month)}</h2><button class="ghost" data-act="month" data-n="1" aria-label="Nächster Monat">${icon('right')}</button></div>`;

function chart() {
  const list = [...Array(6)].map((_, i) => { const m = M.addMonth(month, i - 5); return { m, ...M.stats(db, l => l.month === m, true) }; });
  const max = Math.max(1, ...list.flatMap(x => [x.inc, x.exp])), h = v => Math.round(v / max * 120);
  const bar = (x, v, c) => v ? html`<path fill="${c}" d="M${x} 140v${-Math.max(h(v) - 4, 0)}q0-${Math.min(4, h(v))} 4-${Math.min(4, h(v))}h12q4 0 4 ${Math.min(4, h(v))}v${Math.max(h(v) - 4, 0)}z"/>` : '';
  return html`<div class="s"><span class="key" style="background:var(--inc)"></span>Einnahmen &nbsp; <span class="key" style="background:var(--exp)"></span>Ausgaben</div>
  <svg class="chart" viewBox="0 0 420 164" role="img" aria-label="Einnahmen und Ausgaben der letzten sechs Monate, Werte in der Tabelle darunter"><path d="M0 140.5h420" stroke="var(--l)"/>
  ${list.map((x, i) => html`<g><title>${M.monthName(x.m)}: Einnahmen ${euro(x.inc)}, Ausgaben ${euro(x.exp)}</title><rect x="${i * 70}" width="70" height="164" fill="transparent"/>${bar(i * 70 + 14, x.inc, 'var(--inc)')}${bar(i * 70 + 36, x.exp, 'var(--exp)')}<text x="${i * 70 + 35}" y="157" text-anchor="middle">${M.monthShort(x.m)}</text></g>`)}</svg>
  ${list.map(x => html`<div class="r s"><span>${M.monthName(x.m)}</span><span class="num">${euro(x.inc)} / ${euro(x.exp)}</span></div>`)}`;
}

// Aussehen gilt nur für dieses Gerät und liegt deshalb nicht bei den Finanzdaten.
const LOOK = { theme: 'Helligkeit', accent: 'Farbe', size: 'Schriftgröße' };

// Verdeckte Konten: gilt nur für dieses Gerät. "Bargeld zuhause" ist nach jedem Start wieder verdeckt.
const hiddenIds = () => { try { return new Set(JSON.parse(localStorage.hidden ?? '[]')); } catch { return new Set(); } };
const isHidden = p => p.kind === 'home' ? !showHome : hiddenIds().has(p.id);
const allHidden = list => list.length > 0 && list.every(isHidden);
const MASK = html`<span class="mask" role="img" aria-label="verdeckt">••••••</span>`;
const placeBal = p => isHidden(p) ? MASK : bal(M.balance(db, p.id));
const eye = (off, what, id) => html`<button class="ghost eye" data-act="${id ? 'hide' : 'hideall'}" ${id ? new Raw(html`data-id="${id}"`.s) : ''} aria-label="${what} ${off ? 'zeigen' : 'verdecken'}" title="${off ? 'Zeigen' : 'Verdecken'}">${icon(off ? 'eyeoff' : 'eye')}</button>`;
function setHidden(list, off) {
  const ids = hiddenIds();
  for (const p of list) if (p.kind === 'home') showHome = !off; else ids[off ? 'add' : 'delete'](p.id);
  localStorage.hidden = JSON.stringify([...ids]); render();
}

// ---------- Seiten ----------
function suggestions() {
  const from = M.isoDate(new Date(Date.now() - 90 * 864e5));
  return db.tx.filter(t => t.kind === 'inc' && t.date >= from).map(t => M.findMatch(db, t)).filter(Boolean);
}
const PAGES = {
  start() {
    const now = today().slice(0, 7), a = M.available(db, now), st = M.stats(db, l => l.month === month, true), home = db.places.filter(p => p.kind === 'home'), shut = allHidden(db.places.filter(p => M.LIQUID.includes(p.kind)));
    const sug = suggestions(), max = st.cats[0]?.[1] ?? 1, left = st.inc - st.exp;
    return html`${imp ? html`<div class="card r"><span>Angefangener Bankimport<br><span class="s">${[...imp.list, ...imp.depots].map(l => l.name).filter((n, i, a) => a.indexOf(n) === i).join(', ')} · noch nicht übernommen</span></span><span class="seg" style="margin:0">${impButtons()}</span></div>` : ''}<div class="cols"><div><div class="r"><span class="s">Zum Ausgeben</span><span class="r" style="gap:0">${db.places.length > 0 && eye(allHidden(db.places), 'Alle Kontostände')}<button class="mob gear" data-act="go" data-page="settings">${icon('gear')}Einstellungen</button></span></div>
    ${a.known ? html`<div class="big num ${a.free < 0 && !shut ? 'neg' : ''}">${shut ? MASK : bal(a.free)}</div>` : html`<p>Trag einmal ein, wie viel Geld du gerade hast.</p><button class="main" data-act="counts">Stand eintragen</button>`}
    ${a.known && html`<div style="margin-top:8px">${db.places.filter(p => M.LIQUID.includes(p.kind)).map(p => html`<div class="r s"><span>${p.name}${keepNote(p)}</span><span class="num">${placeBal(p)}</span></div>`)}${a.extra > 0 && html`<div class="r s"><span>Vom Ersparten über deinem Ziel</span><span class="num">${db.places.some(p => p.surplus && isHidden(p)) ? MASK : `+${euro(a.extra)}`}</span></div>`}${a.keep > 0 && html`<div class="r s"><span>Bleibt als Mindestbetrag liegen</span><span class="num">−${euro(a.keep)}</span></div>`}${a.reserved > 0 && html`<div class="r s"><span>Vorgemerkt für Sparpläne</span><span class="num">−${euro(a.reserved)}</span></div>`}<button data-act="keeps" style="margin-top:8px">Mindestbeträge und Sparziele</button></div>`}
    ${home.map(p => html`<div class="card r"><span>${p.name}</span><span class="r"><span class="num">${placeBal(p)}</span>${eye(isHidden(p), p.name, p.id)}</span></div>`)}
    ${sug[0] && html`<div class="card"><h2>Gehört das zusammen?</h2><p class="s">${sug[0].parts.map(p => `${p.exp.who} ${euro(p.exp.cents)} (${M.dateDe(p.exp.date)})`).join(' + ')} und ${euro(sug[0].inc.cents)} von ${sug[0].inc.who || 'unbekannt'} (${M.dateDe(sug[0].inc.date)}${sug[0].inc.note ? ', ' + sug[0].inc.note : ''})</p><div class="seg"><button data-act="linkyes">Ja, verrechnen</button><button data-act="linkno">Nein</button></div>${sug.length > 1 && html`<p class="s">${sug.length - 1} weitere danach</p>`}</div>`}${openSum(db.tx) > 0 && html`<button class="card row open" data-act="showopen"><span>Noch offen für dich<br><span class="s">${db.tx.filter(openRest).length} Auslagen</span></span>${openTag(openSum(db.tx))}</button>`}${planCard()}${syncHint()}${backupHint()}</div>
    <div><div class="card">${monthPick()}<div class="r"><span>Übrig</span><strong class="num ${left < 0 ? 'neg' : ''}">${signed(left)}</strong></div><div class="r s"><span>Einnahmen</span><span class="num">${euro(st.inc)}</span></div><div class="r s"><span>Ausgaben</span><span class="num">${euro(st.exp)}</span></div>${st.lent > 0 && html`<button class="cat s lent" data-act="lent"><span class="r"><span>Ausgelegt, noch offen</span><span class="num">${euro(st.lent)}</span></span></button>`}${month === now && !st.wage && html`<p class="s">Lohn noch offen. Er zählt hier, sobald er da ist.</p>`}</div>
    ${db.cats.some(c => c.kind === 'exp' && c.budget > 0) ? html`<div class="card"><h2>Budgets</h2>${budgetBars(month)}</div>` : ''}
    ${card('cats', 'Ausgaben nach Kategorie', st.cats.length ? st.cats.map(([n, v]) => html`<button class="cat" data-act="cat" data-cat="${n}"><span class="r"><span>${n}</span><span class="num">${euro(v)}</span></span><span class="bar" style="display:block"><i style="width:${Math.max(1, Math.round(v / max * 100))}%"></i></span></button>`) : html`<p class="s">In diesem Monat gibt es noch keine Ausgaben.</p>`)}
    </div><div>${card('hist', 'Verlauf', chart())}
    ${card('plans', 'Rücklagen und Sparpläne', plans(now))}</div></div>`;
  },
  list() {
    const q = filter.q.toLowerCase();
    const inMonth = t => !filter.month || (t.kind === 'move' ? t.month === filter.month : t.month === filter.month || (t.splits ?? []).some(s => s.month === filter.month));
    const allOpen = db.tx.filter(openRest), list = db.tx.filter(t => (!filter.open || openRest(t)) && (!filter.cat || t.cat === filter.cat) && inMonth(t) && (!q || [t.who, t.note, t.cat, t.proj, t.forWho, t.flag && 'prüfen', M.plain(t.cents)].join(' ').toLowerCase().includes(q)));
    return html`<div class="r"><h1>Einträge</h1>${impButtons()}<button data-act="bank">Bank-CSV laden</button></div>${imports.length ? html`<div class="seg">${undoButton()}</div>` : ''}<div class="filters"><label>Suchen<input id="q" type="search" value="${filter.q}" placeholder="Laden, Zweck, Betrag oder „prüfen“"></label>
    <div class="r"><label style="flex:1">Kategorie<select id="fcat">${options([...new Set(db.cats.map(c => c.name))], filter.cat, 'Alle')}</select></label><label style="flex:1">Monat<select id="fmonth">${options([...new Set(db.tx.map(t => t.month))].sort().reverse().map(m => [m, M.monthName(m)]), filter.month, 'Alle')}</select></label></div></div>
    ${allOpen.length || filter.open ? html`<div class="seg"><button data-act="onlyopen" aria-pressed="${!!filter.open}">Nur offene (${allOpen.length}) ${openTag(openSum(allOpen))}</button>${allOpen.length ? html`<button data-act="match">Offene zuordnen</button>` : ''}</div>` : ''}<p class="s">${list.length} Einträge</p><div>${table(list.slice(0, limit))}</div>${list.length > limit && html`<button data-act="more">Mehr anzeigen</button>`}${!list.length && html`<p>Nichts gefunden.</p>`}`;
  },
  projects() {
    if (detail) return projectPage(detail);
    return html`<div class="r"><h1>Projekte</h1><button data-act="edit" data-type="project">Neues Projekt</button></div><div class="tiles">${db.projects.map(p => { const s = M.stats(db, l => l.proj === p.name), o = openSum(db.tx.filter(t => t.proj === p.name)); return html`<button class="row ${o ? 'open' : ''}" data-act="detail" data-id="${p.name}"><span>${p.name}<br><span class="s">Ausgaben ${euro(s.exp)}${s.inc ? ` · Einnahmen ${euro(s.inc)}` : ''}</span></span><span class="num" style="text-align:right">${signed(s.inc - s.exp)}${o ? html`<br>${openTag(o)}` : ''}</span></button>`; })}</div>`;
  },
  persons() {
    if (detail) return personPage(detail);
    return html`<div class="r"><h1>Personen</h1><button data-act="edit" data-type="person">Neue Person</button></div><p class="s">Heißt jemand bei der Bank anders? Öffne die Person und trag unter „Bearbeiten“ den weiteren Namen ein.</p><div class="tiles">${db.persons.map(p => { const o = owed(p.name); return html`<button class="row ${o ? 'open' : ''}" data-act="detail" data-id="${p.name}"><span>${p.name}</span><span class="num">${openTag(o)}</span></button>`; })}</div>`;
  },
  plan: () => planPage(),
  settings() {
    const look = (k, std, list) => html`<div class="seg" role="group" aria-label="${LOOK[k]}">${list.map(([v, n]) => html`<button data-act="look" data-k="${k}" data-v="${v}" aria-pressed="${(localStorage[k] ?? std) === v}">${k === 'accent' && html`<span class="dot" data-accent="${v}"></span>`}${n}</button>`)}</div>`;
    return html`<div class="r">${wide.matches ? '' : html`<button class="x-close" data-act="go" data-page="start" aria-label="Zurück">${icon('left')}</button>`}<h1 style="flex:1">Einstellungen</h1><button data-act="help">Hilfe</button></div><div class="masonry">
    <div class="card"><div class="r"><h2>Konten und Bargeld</h2>${db.places.length > 0 && eye(allHidden(db.places), 'Alle Kontostände')}</div>${db.places.map(p => html`<div class="acct"><button class="row" data-act="edit" data-type="place" data-id="${p.id}"><span>${p.name}</span><span class="num">${placeBal(p)}</span></button>${eye(isHidden(p), p.name, p.id)}</div>`)}<div class="seg"><button data-act="counts">Stand eintragen</button><button data-act="edit" data-type="place">Neues Konto</button><button data-act="keeps">Mindestbeträge und Sparziele</button></div></div>
    <div class="card"><h2>Bankumsätze</h2><p class="s">Exportiere die Umsätze im Online-Banking als CSV und lade die Datei hier. Sie wird nur auf diesem Gerät gelesen.</p>${M.bankUntil(db).map(([p, d]) => html`<div class="r s"><span>${p}</span><span>Umsätze bis ${M.dateDe(d)}</span></div>`)}<div class="seg">${impButtons()}<button data-act="bank">Bank-CSV laden</button>${undoButton()}</div></div>
    <div class="card"><div class="r"><h2>Kategorien</h2><button class="add" data-act="edit" data-type="cat" aria-label="Neue Kategorie" title="Neue Kategorie">${icon('plus')}</button></div>${['exp', 'inc'].map(k => html`<p class="s">${k === 'exp' ? 'Ausgaben' : 'Einnahmen'}</p><div class="seg">${db.cats.filter(c => c.kind === k).map(c => html`<button data-act="edit" data-type="cat" data-id="${c.id}">${c.name}</button>`)}</div>`)}</div>
    <div class="card"><h2>Aussehen</h2><p class="s">Helligkeit</p>${look('theme', 'auto', [['auto', 'Wie das Gerät'], ['dark', 'Dunkel'], ['light', 'Hell']])}<p class="s">Farbe</p>${look('accent', 'blue', [['blue', 'Blau'], ['teal', 'Türkis'], ['green', 'Grün'], ['violet', 'Violett'], ['pink', 'Pink']])}<p class="s">Schriftgröße</p>${look('size', 'm', [['s', 'Klein'], ['m', 'Normal'], ['l', 'Groß']])}</div>
    <div class="card"><h2>PIN</h2><p class="s">Sperrt die App beim Öffnen und nach fünf Minuten im Hintergrund.${cloud.on && ' Sie gilt auf allen verbundenen Geräten.'}</p><div class="seg"><button data-act="pin">${pinSet ? 'PIN ändern' : 'PIN festlegen'}</button>${pinSet && html`<button data-act="pinoff">PIN entfernen</button>`}</div>${pinSet && fingerOk && html`<p class="s">${finger ? 'Auf diesem Gerät öffnest du die App mit dem Fingerabdruck oder der PIN.' : 'Auf diesem Gerät kannst du die App auch mit dem Fingerabdruck öffnen.'}</p><div class="seg"><button data-act="${finger ? 'fingeroff' : 'fingeron'}">${finger ? 'Fingerabdruck ausschalten' : 'Fingerabdruck einschalten'}</button></div>`}</div>
    <div class="card"><h2>App-Version</h2><p class="s">Version ${VERSION}. Neue Versionen lädt die App beim Öffnen von allein.</p><div class="seg"><button data-act="reload">Jetzt neu laden</button></div></div>
    <div class="card"><h2>Sicherung</h2><p class="s">Speichert alle Einträge und Belege verschlüsselt in einer Datei.</p><div class="seg"><button data-act="backup">Sicherung speichern</button><button data-act="restore">Datei laden</button></div></div>
    <div class="card"><h2>Abgleich mit dem Handy</h2>${syncCard()}</div></div>`;
  },
};
// Mindestbetrag auf Girokonto und im Geldbeutel, Notgroschen oder Sparziel auf dem Ersparten.
const KEEPS = ['giro', 'cash', 'savings', 'depot'];
function keepNote(p) {
  const b = p.keep > 0 && !isHidden(p) ? M.balance(db, p.id) : null;
  return b !== null && b < p.keep ? html` <span class="neg">· ${euro(p.keep - b)} unter dem Mindestbetrag</span>` : '';
}
function goalBar(p) {
  if (!(p.keep > 0)) return ''; if (isHidden(p)) return html`<div class="s">Ziel ${euro(p.keep)}</div>`;
  const b = M.balance(db, p.id) ?? 0, left = p.keep - b;
  return html`<span class="bar" style="display:block"><i style="width:${Math.max(0, Math.min(100, Math.round(b / p.keep * 100)))}%"></i></span><div class="s">Ziel ${euro(p.keep)} · ${left > 0 ? `noch ${euro(left)}` : left < 0 ? `erreicht, ${euro(-left)} darüber` : 'erreicht'}</div>`;
}
function keepForm() {
  const part = (title, text, kinds, hint) => { const l = db.places.filter(p => kinds.includes(p.kind)); return l.length ? html`<div class="card"><h2>${title}</h2><p class="s">${text}</p>${l.map(p => html`<label>${p.name}<input name="k_${p.id}" inputmode="decimal" autocomplete="off" placeholder="${hint}" value="${p.keep > 0 ? M.plain(p.keep) : ''}"></label>${p.kind === 'savings' ? html`<label class="r"><span>Was darüber liegt, darf ich ausgeben</span><input type="checkbox" name="s_${p.id}" ${p.surplus ? new Raw('checked') : ''}></label>` : ''}`)}</div>` : ''; };
  show(html`<form data-form="keeps">${head('Mindestbeträge und Sparziele')}${part('Mindestbetrag', 'So viel soll immer auf dem Konto bleiben. Der Betrag wird von „Zum Ausgeben“ abgezogen.', ['giro', 'cash'], 'kein Mindestbetrag')}${part('Notgroschen oder Sparziel', 'Auf der Startseite siehst du unter „Rücklagen und Sparpläne“, wie weit du bist.', ['savings', 'depot'], 'kein Ziel')}<div class="foot"><div class="err" id="err" role="alert"></div><button class="main" style="width:100%">Speichern</button></div></form>`);
}
async function submitKeeps() {
  const out = [];
  for (const p of db.places.filter(p => KEEPS.includes(p.kind))) {
    const text = val('k_' + p.id), keep = text && !/^[0,.]+$/.test(text) ? M.parseAmount(text) : 0, surplus = !!dlg.querySelector(`[name="s_${p.id}"]`)?.checked;
    if (keep === null) return fail(`Der Betrag bei ${p.name} ist nicht gültig, zum Beispiel 500 oder 500,00.`);
    if (keep !== (p.keep ?? 0) || surplus !== !!p.surplus) out.push({ ...p, keep, surplus });
  }
  if (out.length) await save(...out); dlg.close(); render(); toast('Gespeichert');
}
function plans(now) {
  return html`${db.places.filter(p => ['savings', 'depot'].includes(p.kind)).map(p => html`<div style="margin-bottom:12px"><div class="r"><span>${p.name}</span><span class="num">${placeBal(p)}</span></div>${goalBar(p)}</div>`)}${db.plans.map(p => { const shut = db.places.some(x => x.id === p.to && isHidden(x)), saved = M.planSaved(db, p), done = M.planBooked(db, p, now); return html`<div style="margin-bottom:14px"><button class="cat" data-act="edit" data-type="plan" data-id="${p.id}"><span class="r"><span>${p.name}</span><span class="num">${shut ? MASK : euro(saved)}${p.goal ? ` von ${euro(p.goal)}` : ''}</span></span>${p.goal > 0 && !shut && html`<span class="bar" style="display:block"><i style="width:${Math.min(100, Math.round(saved / p.goal * 100))}%"></i></span>`}</button><div class="r s"><span>${euro(p.monthly)} im Monat, ${place(p.from)} → ${place(p.to)}${p.paused ? ', pausiert' : ''}</span>${p.paused ? '' : (p.start ?? '') > now ? html`<span>ab ${M.monthName(p.start)}</span>` : done ? html`<span>ausgeführt</span>` : html`<button data-act="planrun" data-id="${p.id}">Ausgeführt</button>`}</div></div>`; })}${!db.plans.length && html`<p class="s">Hier legst du deine monatlichen Sparpläne an. Sie werden vom verfügbaren Geld abgezogen.</p>`}<button data-act="edit" data-type="plan">Neuer Sparplan</button>`;
}
const owedTx = n => db.tx.filter(t => t.kind === 'exp' && t.forWho === n && !t.settled && db.rest.get(t.id) > 0);
const owed = n => owedTx(n).reduce((s, t) => s + db.rest.get(t.id), 0);
const back = () => html`<button class="x-close" data-act="back" aria-label="Zurück">${icon('left')}</button>`;
function projectPage(n) {
  const s = M.stats(db, l => l.proj === n), list = db.tx.filter(t => t.proj === n || (t.splits ?? []).some(x => x.proj === n)), spesen = db.tx.flatMap(t => (t.splits ?? []).filter(x => x.proj === n)).reduce((a, x) => a + x.cents, 0);
  return html`<div class="r">${back()}<h1 style="flex:1">${n}</h1><button data-act="edit" data-type="project" data-id="${db.projects.find(p => p.name === n)?.id}">Bearbeiten</button></div>
  <div class="side"><div><div class="card"><div class="r"><span>${s.inc >= s.exp ? 'Übrig' : 'Selbst bezahlt'}</span><strong class="num">${euro(Math.abs(s.inc - s.exp))}</strong></div><div class="r s"><span>Ausgaben</span><span class="num">${euro(s.exp)}</span></div><div class="r s"><span>Einnahmen</span><span class="num">${euro(s.inc)}</span></div>${spesen > 0 && html`<div class="r s"><span>davon Spesen</span><span class="num">${euro(spesen)}</span></div>`}${openSum(list) > 0 && html`<div class="r" style="margin-top:6px"><span>Noch offen</span>${openTag(openSum(list))}</div>`}</div>
  <div class="seg"><button data-act="report" data-by="proj" data-id="${n}">Abrechnung als PDF</button></div>
  ${card('pcats', 'Nach Kategorie', s.cats.map(([c, v]) => html`<div class="r"><span>${c}</span><span class="num">${euro(v)}</span></div>`))}</div><div>${openFirst(list)}</div></div>`;
}
function personPage(n) {
  const list = db.tx.filter(t => t.who === n || t.forWho === n), ids = new Set(list.map(t => t.id)), o = owed(n);
  const got = list.filter(t => t.kind === 'inc' && t.who === n).reduce((s, t) => s + t.cents, 0);
  const spent = db.links.filter(l => ids.has(l.inc)).reduce((s, l) => s + l.cents, 0);
  return html`<div class="r">${back()}<h1 style="flex:1">${n}</h1><button data-act="edit" data-type="person" data-id="${db.persons.find(p => p.name === n)?.id}">Bearbeiten</button></div>${db.persons.find(p => p.name === n)?.aka?.length ? html`<p class="s">Auch: ${db.persons.find(p => p.name === n).aka.join(', ')}</p>` : ''}
  <div class="side"><div><div class="card"><div class="r"><span>Von ${n} bekommen</span><span class="num">${euro(got)}</span></div><div class="r s"><span>davon mit Ausgaben verrechnet</span><span class="num">${euro(spent)}</span></div><div class="r s"><span>übrig als Einnahme</span><span class="num">${euro(got - spent)}</span></div><div class="r"><span>Noch offen für dich</span>${o ? openTag(o) : html`<span class="num">${euro(0)}</span>`}</div></div>
  <div class="seg">${o ? html`<button class="main" data-act="match" data-person="${n}">Offene zuordnen</button>` : ''}<button data-act="report" data-by="forWho" data-id="${n}">Offene Auslagen als PDF</button></div></div><div>${openFirst(list)}</div></div>`;
}
// ---------- Verträge, Abos und Budgets ----------
const every = n => M.EVERY.find(([m]) => m === n)?.[1] ?? `${n} Monate`;
const RENEW = [['0', 'gar nicht, endet dann'], ['1', '1 Monat'], ['3', '3 Monate'], ['6', '6 Monate'], ['12', '12 Monate'], ['24', '24 Monate']];
const NOTICE = [['', 'keine'], ['2w', '2 Wochen'], ['4w', '4 Wochen'], ['1m', '1 Monat'], ['2m', '2 Monate'], ['3m', '3 Monate'], ['6m', '6 Monate']];
// Termine, an die man bald denken muss. Verträge, die sich nur monatlich verlängern, stören hier nicht.
const soonCancel = () => db.contracts.map(c => ({ c, k: M.cancelBy(c, today()) })).filter(({ c, k }) => k && (c.renew >= 3 || k.end === c.end) && M.days(today(), k.by) <= 42).sort((a, b) => a.k.by.localeCompare(b.k.by));
function budgetBars(m) {
  return M.budgets(db, m).sort((a, b) => b.pct - a.pct).map(b => html`<button class="cat" data-act="budcat" data-cat="${b.cat}" data-month="${m}"><span class="r"><span>${b.cat}</span><span class="num">${euro(b.spent)} von ${euro(b.budget)}</span></span><span class="bar" style="display:block"><i class="${b.left < 0 ? 'over' : ''}" style="width:${b.spent > 0 ? Math.min(100, Math.max(1, b.pct)) : 0}%"></i></span><span class="s ${b.left < 0 ? 'neg' : ''}">${b.left < 0 ? `${euro(-b.left)} über dem Budget` : b.pct >= 80 ? `Wird knapp, noch ${euro(b.left)}` : `noch ${euro(b.left)}`}</span></button>`);
}
function planCard() {
  const c = db.contracts.filter(x => M.running(x, today())), due = M.stillDue(db, today()), soon = soonCancel(), sum = due.reduce((s, d) => s + d.c.cents, 0);
  return html`<button class="card row" data-act="go" data-page="plan"><span>Verträge und Budgets<br><span class="s">${c.length ? `${c.length} ${c.length === 1 ? 'Vertrag' : 'Verträge'}, ${euro(M.fixedCosts(db, today()))} im Monat` : 'Abos, Versicherungen und Limits im Blick behalten'}</span>${sum > 0 && html`<br><span class="s">Bis Monatsende noch erwartet: <span class="num">${euro(sum)}</span></span>`}${soon.map(({ c, k }) => html`<br><span class="tag o">${c.name}: kündbar bis ${M.dateDe(k.by)}</span>`)}</span>${icon('right')}</button>`;
}
function contractRow(c) {
  const now = today(), on = M.running(c, now), next = on ? M.nextDue(db, c, now) : null, k = M.cancelBy(c, now), stop = M.stopOf(c), price = on && M.newPrice(db, c, now);
  return html`<div class="ctr"><button class="row" data-act="edit" data-type="contract" data-id="${c.id}"><span>${c.name}<br><span class="s">${!on ? `Beendet am ${M.dateDe(stop)}` : next ? `Nächste Abbuchung ${M.dateDe(next)}` : 'Keine weitere Abbuchung'}</span>${on && stop ? html`<br><span class="tag w">${c.cancelled ? 'Gekündigt, läuft' : 'Läuft'} bis ${M.dateDe(stop)}</span>` : ''}${k ? html`<br><span class="tag ${M.days(now, k.by) <= 42 && (c.renew >= 3 || k.end === c.end) ? 'o' : 'w'}">Kündbar bis ${M.dateDe(k.by)} zum ${M.dateDe(k.end)}</span>` : ''}</span><span class="num" style="text-align:right">${euro(c.cents)}<br><span class="s">pro ${every(c.every)}</span></span></button>${price ? html`<div class="r s"><span>Zuletzt ${euro(price.cents)} abgebucht (${M.dateDe(price.date)})</span><button data-act="newprice" data-id="${c.id}" data-cents="${price.cents}">Übernehmen</button></div>` : ''}</div>`;
}
function planPage() {
  const now = today(), on = db.contracts.filter(c => M.running(c, now)), off = db.contracts.filter(c => !M.running(c, now)), key = c => M.nextDue(db, c, now) ?? '9999', per = M.fixedCosts(db, now), due = M.stillDue(db, now), rec = M.findRecurring(db, now), bud = budgetBars(now.slice(0, 7));
  return html`<div class="r">${wide.matches ? '' : html`<button class="x-close" data-act="go" data-page="start" aria-label="Zurück">${icon('left')}</button>`}<h1 style="flex:1">Verträge und Budgets</h1></div><div class="duo"><div>
  <div class="card"><div class="r"><h2>Verträge und Abos</h2><button class="add" data-act="edit" data-type="contract" aria-label="Neuer Vertrag" title="Neuer Vertrag">${icon('plus')}</button></div>
  ${on.length ? html`<div class="r"><span>Im Monat</span><strong class="num">${euro(per)}</strong></div><div class="r s"><span>Im Jahr</span><span class="num">${euro(per * 12)}</span></div>${due.length ? html`<div class="r s"><span>Bis Monatsende noch erwartet</span><span class="num">${euro(due.reduce((s, d) => s + d.c.cents, 0))}</span></div>` : ''}` : html`<p class="s">Trag hier Handyvertrag, Versicherungen oder Streaming ein. Die App zeigt dir die Kosten, die nächste Abbuchung und bis wann du kündigen kannst.</p><button data-act="edit" data-type="contract">Neuer Vertrag</button>`}
  ${on.sort((a, b) => key(a).localeCompare(key(b))).map(contractRow)}</div>
  ${off.length ? card('oldctr', `Beendet (${off.length})`, off.map(contractRow)) : ''}</div><div>
  ${rec.length ? html`<div class="card"><h2>Sieht nach Vertrag oder Abo aus</h2><p class="s">Regelmäßig abgebucht. Gefunden nur in deinen Einträgen auf diesem Gerät.</p>${rec.slice(0, 6).map(r => html`<div class="ctr"><div class="r"><span>${r.name}<br><span class="s">${r.n} Abbuchungen, etwa ${M.EVERY.find(([m]) => m === r.every)[2]}</span></span><span class="num">${euro(r.cents)}</span></div><div class="seg"><button data-act="recadd" data-id="${r.id}">Als Vertrag anlegen</button><button data-act="recno" data-id="${r.id}">Nein</button></div></div>`)}${rec.length > 6 && html`<p class="s">${rec.length - 6} weitere danach</p>`}</div>` : ''}
  <div class="card"><div class="r"><h2>Budgets im ${M.monthName(now.slice(0, 7))}</h2></div>${bud.length ? bud : html`<p class="s">Leg fest, wie viel du im Monat höchstens für eine Kategorie ausgeben möchtest. Ab 80 % sagt dir die App, dass es knapp wird.</p>`}<div class="seg"><button data-act="budgets">Budgets ${bud.length ? 'ändern' : 'festlegen'}</button></div></div></div></div>`;
}
function budgetForm() {
  const usual = M.usualSpend(db, today().slice(0, 7)), cats = db.cats.filter(c => c.kind === 'exp');
  show(html`<form data-form="budgets">${head('Budgets im Monat')}<p class="s">Trag nur dort etwas ein, wo du ein Limit möchtest. Ein leeres Feld heißt: kein Budget.</p>${cats.map(c => html`<label>${c.name}${usual[c.name] > 0 && ` (zuletzt im Schnitt ${euro(usual[c.name])})`}<input name="b_${c.id}" inputmode="decimal" autocomplete="off" placeholder="kein Budget" value="${c.budget > 0 ? M.plain(c.budget) : ''}"></label>`)}<div class="err" id="err" role="alert"></div><button class="main" style="width:100%">Speichern</button></form>`);
}
async function submitBudgets() {
  const out = [];
  for (const c of db.cats.filter(c => c.kind === 'exp')) {
    const text = val('b_' + c.id), n = text ? M.parseAmount(text) : 0;
    if (n === null) return fail(`Das Budget bei ${c.name} ist kein gültiger Betrag.`);
    if (n !== (c.budget ?? 0)) out.push({ ...c, budget: n });
  }
  if (out.length) await save(...out); dlg.close(); render(); toast('Budgets gespeichert');
}
// ---------- Verlauf: Vor und Zurück im Browser und am Handy ----------
const snap = () => ({ page, detail, filter: { ...filter }, month, limit });
const same = (a, b) => JSON.stringify({ ...a, y: 0 }) === JSON.stringify({ ...b, y: 0 });
// Neue Seite als Schritt merken, die Scrollposition der alten bleibt erhalten.
function visit(change) {
  history.replaceState({ ...history.state, y: scrollY }, '');
  const before = snap(); change();
  if (!same(before, snap())) history.pushState(snap(), '');
  render(); scrollTo(0, 0);
}
function restore(s) {
  if (!s || !PAGES[s.page]) return;
  ({ page, detail, month, limit } = s); filter = { ...s.filter };
  const list = page === 'projects' ? db.projects : page === 'persons' ? db.persons : [];
  if (detail && !list.some(x => x.name === detail)) detail = null;
}
let selfBack = false;
addEventListener('popstate', e => {
  if (askDlg.open && !selfBack) { answered(false); history.pushState({ ...snap(), ...(dlg.open ? { dlg: true } : {}) }, ''); return; }
  // Zurück schließt zuerst nur die Hilfe, ein Import darunter bleibt offen.
  if (helpDlg.open && !selfBack) { helpDlg.close(); history.pushState({ ...snap(), ...(dlg.open ? { dlg: true } : {}) }, ''); return; }
  if (selfBack) { // Dialog wurde in der App geschlossen, die Seite darunter ist schon aktuell
    selfBack = false; history.replaceState({ ...snap(), y: scrollY }, '');
    if (dlg.open) history.pushState({ ...snap(), dlg: true }, '');
    return;
  }
  if (dlg.open) dlg.close();
  restore(e.state); history.replaceState({ ...snap(), y: e.state?.y ?? 0 }, '');
  render(); scrollTo(0, e.state?.y ?? 0);
});
history.scrollRestoration = 'manual';

function render() {
  if (!unlocked) return;
  if (!history.state?.dlg) history.replaceState({ ...snap(), y: history.state?.y ?? 0 }, '');
  view.innerHTML = PAGES[page]();
  nav.hidden = false;
  nav.innerHTML = html`${[['start', 'Start'], ['list', 'Einträge'], ['plus'], ['projects', 'Projekte'], ['persons', 'Personen'], ...(wide.matches ? [['plan', 'Verträge'], ['help', 'Hilfe'], ['settings', 'Einstellungen']] : [])].map(([k, n]) => k === 'help' ? html`<button class="set" data-act="help">${icon('help')}${n}</button>` : k === 'plus' ? html`<button class="plus" data-act="new" aria-label="Neuer Eintrag">${icon('plus')}</button>` : html`<button class="${k === 'settings' ? 'set' : ''}" data-act="go" data-page="${k}" ${page === k ? new Raw('aria-current="page"') : ''}>${icon(k === 'settings' ? 'gear' : k)}${n}</button>`)}`;
}

// ---------- Dialoge ----------
// Rückfrage im Aussehen der App. Der erste Absatz ist die Überschrift. Schließen, Zurück und Escape heißen nein.
const askDlg = document.body.appendChild(Object.assign(document.createElement('dialog'), { id: 'ask' }));
askDlg.setAttribute('aria-labelledby', 'askt');
let answer = null;
function ask(text, yes, danger = false) {
  if (askDlg.open) return Promise.resolve(false);
  const [title, ...rest] = text.split('\n\n');
  askDlg.innerHTML = html`<h2 id="askt">${title}</h2>${rest.map(p => html`<p>${p}</p>`)}<div class="askb"><button type="button" data-ask="no" ${danger ? new Raw('autofocus') : ''}>Abbrechen</button><button type="button" class="main ${danger ? 'danger' : ''}" data-ask="yes" ${danger ? '' : new Raw('autofocus')}>${yes}</button></div>`;
  return new Promise(done => { answer = done; askDlg.showModal(); });
}
function answered(ok) { const done = answer; answer = null; if (askDlg.open) askDlg.close(); done?.(ok); }
askDlg.addEventListener('click', e => { const b = e.target.closest('[data-ask]'); if (b) answered(b.dataset.ask === 'yes'); });
askDlg.addEventListener('close', () => { if (!askDlg.open) answered(false); });
function show(body, big = false) { dlg.innerHTML = body; dlg.classList.toggle('wide', big); if (dlg.open) return; dlg.showModal(); if (!history.state?.dlg && !selfBack) history.pushState({ ...snap(), dlg: true }, ''); }
const codeBox = c => html`<div class="code r"><span>${c}</span><button type="button" class="x-close" data-act="copycode">${icon('copy')}Kopieren</button></div>`;
const head = (t, help) => html`<div class="r head"><h2>${t}</h2>${help ? html`<button type="button" class="x-close" data-act="help" style="margin-left:auto">${icon('help')}Hilfe</button>` : ''}<button type="button" class="x-close" data-act="close">${icon('close')}Schließen</button></div>`;
const val = n => dlg.querySelector(`[name="${n}"]`)?.value.trim() ?? '';
// Gibt es in der Hilfe eine Lösung zur Meldung, steht der Weg dorthin gleich dabei.
const helpLink = t => helpFor(t) ? html` <button type="button" class="fix" data-act="helpfor" data-msg="${t}">So behebst du das</button>` : '';
const fail = t => { $('#err').innerHTML = html`${t}${t ? helpLink(t) : ''}`; };
const problem = (title, list) => show(html`${head(title, true)}${list.map(e => html`<div class="card"><strong>${e.name}</strong><p>${e.text}</p>${helpLink(e.text)}</div>`)}`);
// Eigene Meldungen sind schon verständlich, alles andere wird übersetzt.
const errorText = e => e?.constructor === Error ? e.message : ['NotReadableError', 'NotFoundError', 'SecurityError'].includes(e?.name) ? 'Die Datei lässt sich gerade nicht öffnen.' : 'Beim Lesen der Datei ist ein unerwarteter Fehler aufgetreten.';
const pressed = g => dlg.querySelector(`[data-group="${g}"] [aria-pressed=true]`)?.dataset.v;
const seg = (g, list, sel) => html`<div class="seg" data-group="${g}">${list.map(([v, n]) => html`<button type="button" data-act="seg" data-v="${v}" aria-pressed="${v === sel}">${n}</button>`)}</div>`;

let form = null;
function txForm(t, isNew = !t) {
  const last = localStorage.lastPlace;
  t ??= { id: uid(), type: 'tx', kind: 'exp', cents: 0, date: today(), who: '', note: '', cat: '', place: db.places.some(p => p.id === last) ? last : db.places.find(p => M.LIQUID.includes(p.kind))?.id ?? '', proj: '', forWho: '' };
  form = { t, isNew, files: [...(t.files ?? [])], added: [], touched: new Set(isNew ? [] : ['cat', 'proj', 'forWho']) };
  show(html`<form data-form="tx">${head(isNew ? 'Neuer Eintrag' : 'Eintrag bearbeiten')}${seg('kind', [['exp', 'Ausgabe'], ['inc', 'Einnahme'], ['move', 'Umlegen']], t.kind)}
  <input class="amount" name="cents" inputmode="decimal" aria-label="Betrag in Euro" placeholder="0,00" autocomplete="off" value="${t.cents ? M.plain(t.cents) : ''}"><div id="fields"></div>
  <div class="err" id="err" role="alert"></div><button class="main" style="width:100%">Speichern</button>${!isNew && html`<button type="button" class="ghost bad" data-act="deltx" data-id="${t.id}" style="width:100%">Eintrag löschen</button>`}</form>`);
  fields(t); if (isNew) dlg.querySelector('.amount').focus();
}
function keep() {
  const t = { ...form.t, kind: pressed('kind') };
  for (const k of ['date', 'who', 'note', 'cat', 'proj', 'forWho', 'to']) if (dlg.querySelector(`[name=${k}]`)) t[k] = val(k);
  t.place = pressed('place') ?? (dlg.querySelector('[name=place]') ? val('place') : t.place);
  return t;
}
function fields(t) {
  const pay = db.places.filter(p => p.kind !== 'depot' && p.kind !== 'savings').map(p => [p.id, p.name]), all = db.places.map(p => [p.id, p.name]);
  const split = (t.splits ?? []).find(s => s.proj && !s.month), wage = t.cat === 'Lohn';
  const names = [...new Set([...db.persons.map(p => p.name), ...db.tx.slice(0, 400).map(x => x.who)])].filter(Boolean);
  const often = form.isNew && t.kind === 'exp' && !t.who ? M.frequent(db, today()) : [];
  $('#fields').innerHTML = t.kind === 'move' ? html`<label>Von<select name="place">${options(all, t.place, 'Bitte wählen')}</select></label><label>Nach<select name="to">${options(all, t.to, 'Bitte wählen')}</select></label><label>Datum<input type="date" name="date" value="${t.date}"></label><label>Notiz<input name="note" value="${t.note}"></label>`
    : html`${often.length ? html`<span class="s">Häufig</span><div class="seg" style="margin-bottom:12px">${often.map(o => html`<button type="button" data-act="quick" data-who="${o.who}" data-cat="${o.cat}" data-place="${o.place}">${o.who}</button>`)}</div>` : ''}<span class="s">${t.kind === 'exp' ? 'Bezahlt aus' : 'Eingegangen auf'}</span>${seg('place', pay, t.place)}
    <label>${t.kind === 'exp' ? 'Laden oder Person' : 'Von wem'}<input name="who" list="names" value="${t.who}" autocomplete="off"></label><datalist id="names">${names.map(n => html`<option value="${n}">`)}</datalist>
    <label>Zweck und Kontext<textarea name="note" rows="2">${t.note}</textarea></label>
    <label>${t.kind === 'exp' ? 'Gekauft am' : 'Bekommen am'}<input type="date" name="date" value="${t.date}"></label>
    <label>Kategorie<select name="cat">${options(db.cats.filter(c => c.kind === t.kind).map(c => c.name), t.cat, 'Bitte wählen')}</select></label>
    <div id="wage" ${wage ? '' : new Raw('hidden')}><label>Lohn für Monat<input type="month" name="month" value="${wage && t.month ? t.month : wageMonth(t.date)}"></label><div class="r"><label style="flex:1">Davon Spesen<input name="spesen" inputmode="decimal" value="${split ? M.plain(split.cents) : ''}" placeholder="0,00"></label><label style="flex:1">Für Projekt<select name="sproj">${options(db.projects.map(p => p.name), split?.proj, 'keins')}</select></label></div></div>
    <label>Projekt<select name="proj">${options(db.projects.map(p => p.name), t.proj, 'keins')}</select></label>
    ${t.kind === 'exp' && html`<label>Ausgelegt für<select name="forWho">${options(db.persons.map(p => p.name), t.forWho, 'niemanden')}</select></label>`}
    <div class="seg"><button type="button" data-act="file" data-cam="1">Bon fotografieren</button><button type="button" data-act="file">Datei anhängen</button></div><div id="files"></div>`;
  drawFiles();
}
const { wageMonth } = M;
const drawFiles = () => { const f = $('#files'); if (f) f.innerHTML = html`${form.files.map(x => html`<div class="r s"><span>${x.name}</span><button type="button" class="ghost" data-act="unfile" data-id="${x.id}">Entfernen</button></div>`)}`; };
function autofill() {
  const s = M.suggest(db, { kind: pressed('kind'), who: val('who'), note: val('note') });
  for (const k of ['cat', 'proj', 'forWho']) { const el = dlg.querySelector(`[name=${k}]`); if (el && !form.touched.has(k)) el.value = s[k] ?? ''; }
  $('#wage')?.toggleAttribute('hidden', val('cat') !== 'Lohn');
}
function pickFile(cam, cb, accept = 'image/*,application/pdf', many = false) {
  const i = Object.assign(document.createElement('input'), { type: 'file', accept: cam ? 'image/*' : accept, multiple: many });
  if (cam) i.capture = 'environment';
  i.onchange = () => i.files[0] && cb(many ? [...i.files] : i.files[0]); i.click();
}
async function shrink(file) {
  if (!file.type.startsWith('image/')) return file;
  try {
    const b = await createImageBitmap(file), k = Math.min(1, 1800 / Math.max(b.width, b.height)), c = document.createElement('canvas');
    c.width = b.width * k; c.height = b.height * k; c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(x => r(x ?? file), 'image/jpeg', 0.82));
  } catch { return file; }
}
async function addFile(file) {
  if (!/^image\/|^application\/pdf$/.test(file.type)) return fail('Bitte ein Bild oder eine PDF-Datei wählen.');
  const f = { id: uid(), name: file.name, type: file.type.startsWith('image/') ? 'image/jpeg' : file.type };
  const blob = await shrink(file); f.type = blob.type || f.type;
  await S.putFile(f.id, blob); form.files.push(f); form.added.push(f.id); drawFiles();
}
async function submitTx() {
  const t = keep(), cents = M.parseAmount(val('cents'));
  if (!cents) return fail('Bitte einen Betrag eingeben, zum Beispiel 12,50.');
  if (!/^\d{4}-\d\d-\d\d$/.test(t.date)) return fail('Bitte ein Datum wählen.');
  t.cents = cents; t.created = form.isNew ? Date.now() : t.created;
  const old = form.t;
  if (t.kind === 'move') {
    if (!t.place || !t.to || t.place === t.to) return fail('Bitte zwei verschiedene Orte wählen.');
    Object.assign(t, { month: t.date.slice(0, 7), cat: '', proj: '', forWho: '', who: '' }); delete t.splits;
  } else {
    if (!t.cat) return fail('Bitte eine Kategorie wählen.');
    delete t.to; delete t.plan;
    let splits = (old.splits ?? []).filter(s => s.month);
    if (t.kind === 'inc' && t.cat === 'Lohn') {
      t.month = val('month') || t.date.slice(0, 7);
      const text = val('spesen'), sp = M.parseAmount(text);
      if (text && sp === null) return fail('Die Spesen sind kein gültiger Betrag.');
      if (sp > cents) return fail('Die Spesen können nicht höher als der Lohn sein.');
      if (sp && !val('sproj')) return fail('Bitte wählen, zu welchem Projekt die Spesen gehören.');
      if (sp) splits.push({ cents: sp, proj: val('sproj'), label: 'Verpflegungszuschuss' });
    } else { splits = []; t.month = old.month && old.date === t.date ? old.month : t.date.slice(0, 7); }
    if (splits.length) t.splits = splits; else delete t.splits;
    if (t.kind === 'inc') t.forWho = '';
  }
  t.files = form.files; delete t.flag;
  if (t.place) localStorage.lastPlace = t.place;
  await save(t);
  for (const f of old.files ?? []) if (!form.files.some(x => x.id === f.id)) await S.delFile(f.id);
  for (const id of form.added) if (!form.files.some(x => x.id === id)) await S.delFile(id);
  form = null; dlg.close();
  const m = t.kind === 'inc' ? M.findMatch(db, db.map.get(t.id)) : null;
  if (m?.auto) { await link(m); toast(`Verrechnet mit ${m.parts.map(p => p.exp.who).join(' und ')}`); } else toast('Gespeichert');
  render();
}
const link = (m, status = 'ok') => save(...m.parts.map(p => ({ id: `l:${p.exp.id}:${m.inc.id}`, type: 'link', exp: p.exp.id, inc: m.inc.id, cents: p.cents, status, auto: m.auto })));

// ---------- Hilfe (feste Texte, keine KI). Eigenes Fenster, damit ein offener Import darunter stehen bleibt ----------
const topic = (t, open) => html`<details class="card" ${open ? new Raw('open') : ''}><summary>${t.q}</summary>${t.a.length > 1 ? html`<ol>${t.a.map(s => html`<li>${s}</li>`)}</ol>` : html`<p>${t.a[0]}</p>`}${t.n ? html`<p class="s">${t.n}</p>` : ''}</details>`;
function helpList(q, first) {
  const hits = first ? [first] : findHelp(q), groups = [...new Set(TOPICS.map(t => t.g))];
  $('#helplist').innerHTML = html`${hits.map((t, i) => topic(t, !i))}${q.trim() && !hits.length ? html`<p>Dazu habe ich noch keine Antwort. Versuch es mit einem einzelnen Stichwort oder schau in die Themen.</p>` : ''}${first ? html`<button data-act="helpall" style="margin-top:12px">Alle Themen zeigen</button>` : ''}${hits.length ? '' : groups.map(g => html`<h3>${g}</h3>${TOPICS.filter(t => t.g === g).map(t => topic(t))}`)}`;
}
function helpView(first) {
  helpDlg.innerHTML = html`<div class="r head"><h2>Hilfe</h2><button type="button" class="x-close" data-act="helpclose">${icon('close')}Schließen</button></div><label>Was möchtest du wissen?<input id="helpq" type="search" autocomplete="off" placeholder="Zum Beispiel: Wie verbuche ich einen Sparbrief?"></label><p class="s">Feste Antworten ohne KI. Die Hilfe liest weder deine Einträge noch deine Kontostände.</p><div id="helplist"></div>`;
  helpList('', first); if (!helpDlg.open) helpDlg.showModal(); if (!first) $('#helpq').focus();
}
function txDetail(id) {
  const t = db.map.get(id); if (!t) return;
  const ls = db.links.filter(l => l.exp === id || l.inc === id), rest = db.rest.get(id);
  const line = (a, b) => b ? html`<div class="r"><span class="s">${a}</span><span style="text-align:right">${b}</span></div>` : '';
  show(html`${head(t.kind === 'move' ? 'Umgelegt' : t.who || 'Ohne Namen')}<div class="big num">${euro(t.cents)}</div>${openRest(t) > 0 && html`<p class="tag o" style="font-size:.9375rem;padding:4px 10px">Noch offen von ${t.forWho}: ${euro(openRest(t))}</p>`}${t.flag && html`<p class="tag w">Bitte prüfen: ${t.flag}</p>`}
  <div class="card">${recs[id]?.who && recs[id].who !== t.who ? line('Name bei der Bank', recs[id].who) : ''}${line('Datum', M.dateDe(t.date))}${Object.entries(t.bank ?? {}).map(([p, b]) => line('Gebucht', `${M.dateDe(b.date)} · ${place(p)}`))}${line('Zweck', t.note)}${line('Kategorie', t.cat)}${t.kind !== 'move' && t.month !== t.date.slice(0, 7) ? line('Zählt zu', M.monthName(t.month)) : ''}${line(t.kind === 'inc' ? 'Auf' : 'Aus', place(t.place))}${line('Nach', place(t.to))}${line('Projekt', t.proj)}${line('Ausgelegt für', t.forWho)}${t.split ? line('Teil von', `${euro(t.split.total)} · ${B.partsOf(db, t).length} Teile`) : ''}${(t.splits ?? []).map(s => line(s.label, `${euro(s.cents)} · ${s.proj || M.monthName(s.month)}`))}</div>
  ${ls.length ? html`<div class="card"><h2>Verrechnet</h2>${ls.map(l => { const o = db.map.get(l.exp === id ? l.inc : l.exp); return html`<div class="r"><span>${o.who || 'Ohne Namen'}<br><span class="s">${M.dateDe(o.date)} · ${o.note}</span></span><span class="num">${euro(l.cents)}</span><button class="ghost" data-act="unlink" data-id="${l.id}" data-tx="${id}">Lösen</button></div>`; })}<div class="r"><strong>Bleibt</strong><strong class="num">${euro(rest)}</strong></div>${ls.length > 1 ? html`<button data-act="unlinkall" data-id="${id}" style="margin-top:8px">Alle lösen</button>` : ''}</div>` : ''}
  ${t.files?.length ? html`<div class="card"><h2>Belege</h2>${t.files.map(f => html`<button class="row" data-act="openfile" data-id="${f.id}" data-name="${f.name}">${f.name}</button>`)}</div>` : ''}
  ${t.kind !== 'move' && rest > 0 ? html`<div class="seg"><button data-act="match" data-id="${id}">${t.kind === 'inc' ? 'Zahlungen zuordnen' : 'Mit Geldeingang verrechnen'}</button></div>` : ''}
  <div class="seg"><button class="main" data-act="edittx" data-id="${id}">Bearbeiten</button><button data-act="again" data-id="${id}">Noch einmal eintragen</button>${canSplit(t) ? html`<button data-act="split" data-id="${id}">Aufteilen</button>` : ''}${t.split && canJoin(t) ? html`<button data-act="unsplit" data-id="${id}">Wieder zusammenführen</button>` : ''}${t.kind === 'exp' && t.forWho && rest > 0 ? html`<button data-act="settle" data-id="${id}">${t.settled ? 'Wieder offen' : 'Als erledigt markieren'}</button>` : ''}${t.kind === 'exp' && t.who && ![...M.payments(db).values()].flat().some(x => x.id === id) ? html`<button data-act="txcontract" data-id="${id}">Als Vertrag anlegen</button>` : ''}</div>`);
}

// ---------- Zahlungen zuordnen: ein Geldeingang gegen viele Ausgaben oder umgekehrt ----------
let pair = null;
const openOf = n => db.tx.filter(t => t.forWho === n && openRest(t) > 0);
const restOf = id => db.rest.get(id);
// base = der Eintrag, dem zugeordnet wird. Ohne base wählt man den Geldeingang oben aus, 'none' heißt nur erledigt.
function matchForm(base, person = '') {
  const t = db.map.get(base); pair = { base, person, fixed: !!t, want: t?.kind === 'exp' ? 'inc' : 'exp', q: '', picks: new Set() };
  const mine = x => person && x.who === person ? 0 : 1;
  const incs = db.tx.filter(x => x.kind === 'inc' && x.cat !== 'Lohn' && restOf(x.id) > 0).sort((a, b) => mine(a) - mine(b) || (a.date < b.date ? 1 : -1));
  show(html`<form data-form="match">${head(pair.want === 'inc' ? 'Mit Geldeingang verrechnen' : 'Zahlungen zuordnen')}
  ${t ? html`<div class="card"><div class="r"><span>${t.who || 'Ohne Namen'}<br><span class="s">${M.dateDe(t.date)}${t.note ? ' · ' + t.note.slice(0, 80) : ''}</span></span><strong class="num">${euro(restOf(base))}</strong></div></div>`
    : html`<label>Welches Geld hast du bekommen?<select name="mbase">${options([...incs.map(x => [x.id, `${euro(restOf(x.id))} · ${x.who || 'Ohne Namen'} · ${M.dateDe(x.date)}${x.note ? ' · ' + x.note.slice(0, 40) : ''}`]), ['none', 'Keins, nur als erledigt markieren']], '', 'Bitte wählen')}</select></label>`}
  <p class="s">${pair.want === 'inc' ? 'Hak an, mit welchem Geld das bezahlt wurde.' : 'Hak alle Zahlungen an, die damit bezahlt sind.'}</p><div class="seg" id="mall"></div>
  <label>Suchen<input id="mq" type="search" placeholder="Name, Zweck oder Betrag" autocomplete="off"></label><div class="mlist" id="mlist"></div>
  <div class="foot"><div class="err" id="err" role="alert"></div><p class="s" id="msum" aria-live="polite"></p><button class="main" id="mgo" style="width:100%">Verrechnen</button></div></form>`); drawMatch();
}
function drawMatch() {
  const { base, person, want, picks } = pair, t = db.map.get(base), q = pair.q.trim().toLowerCase(), none = base === 'none', at = t?.date ?? today();
  if (none) for (const id of picks) if (!openRest(db.map.get(id))) picks.delete(id);
  const who = person || (want === 'exp' ? t?.who : t?.forWho) || '', mine = x => who && (x.forWho === who || x.who === who) ? 0 : 1, far = x => Math.abs(M.days(x.date, at));
  const hit = x => !q || [x.who, x.note, x.cat, x.proj, x.forWho, M.plain(restOf(x.id)), M.plain(x.cents)].join(' ').toLowerCase().includes(q);
  const all = db.tx.filter(x => x.kind === want && x.cat !== 'Lohn' && restOf(x.id) > 0).sort((a, b) => mine(a) - mine(b) || far(a) - far(b));
  const first = want === 'exp' ? all.filter(x => openRest(x)) : all.filter(x => !mine(x)), top = new Set(first.map(x => x.id)), other = none ? [] : all.filter(x => !top.has(x.id));
  const row = x => html`<label class="r"><span><input type="checkbox" name="mt" value="${x.id}" ${picks.has(x.id) ? new Raw('checked') : ''}></span><span>${x.who || 'Ohne Namen'}<br><span class="s">${[M.dateDe(x.date), x.forWho && `für ${x.forWho}`, x.note.slice(0, 80)].filter(Boolean).join(' · ')}</span></span><span class="num">${euro(restOf(x.id))}</span></label>`;
  const a = first.filter(hit), b = other.filter(x => hit(x) || picks.has(x.id)), few = b.filter((x, i) => i < 30 || picks.has(x.id));
  $('#mlist').innerHTML = html`${a.length ? html`<h3>${want === 'exp' ? `Noch offen (${a.length})` : `Von ${who}`}</h3>${a.map(row)}` : ''}${few.length ? html`<h3>${want === 'exp' ? 'Andere Ausgaben' : 'Geldeingänge'}</h3>${few.map(row)}${few.length < b.length ? html`<p class="s">${b.length - few.length} weitere findest du über die Suche.</p>` : ''}` : ''}${!a.length && !few.length ? html`<p>Nichts gefunden.</p>` : ''}`;
  const names = want === 'exp' ? [...new Set(first.map(x => x.forWho))].filter(n => openOf(n).length > 1) : [];
  $('#mall').innerHTML = html`${names.map(n => { const l = openOf(n); return html`<button type="button" data-act="matchall" data-name="${n}" aria-pressed="${l.every(x => picks.has(x.id))}">Alle für ${n} (${l.length}) · ${euro(openSum(l))}</button>`; })}`;
  matchSum();
}
const matchParts = () => M.allot(pair.base === 'none' ? Infinity : restOf(pair.base) ?? 0, [...pair.picks].map(id => ({ id, cents: restOf(id) })));
function matchSum() {
  const none = pair.base === 'none', n = pair.picks.size, sum = [...pair.picks].reduce((s, id) => s + restOf(id), 0), have = restOf(pair.base), left = have - sum;
  $('#msum').textContent = !n ? 'Noch nichts angehakt.' : none ? `${n} ausgewählt, zusammen ${euro(sum)}. Sie zählen dann als deine eigenen Ausgaben.` : have === undefined ? `${n} ausgewählt, zusammen ${euro(sum)}.`
    : `${n} ausgewählt, ${euro(sum)} von ${euro(have)}. ${left === 0 ? 'Geht genau auf.' : left > 0 ? (pair.want === 'exp' ? `${euro(left)} bleiben als Einnahme übrig.` : `${euro(left)} bleiben noch unbezahlt.`) : pair.want === 'exp' ? `Es fehlen ${euro(-left)}, die bei der zuletzt angehakten Zahlung offen bleiben.` : `${euro(-left)} vom Geldeingang bleiben übrig.`}`;
  $('#mgo').textContent = none ? 'Als erledigt markieren' : 'Verrechnen'; fail('');
}
async function submitMatch() {
  const { base, want, fixed, picks } = pair, n = picks.size;
  if (!base) return fail('Bitte wähl oben zuerst das Geld aus, das du bekommen hast.');
  if (!n) return fail('Bitte hak mindestens eine Zahlung an.');
  if (base === 'none') { await save(...[...picks].map(id => ({ ...db.map.get(id), settled: true }))); dlg.close(); render(); return toast(n > 1 ? `${n} Zahlungen erledigt` : 'Zahlung erledigt'); }
  const parts = matchParts(), over = parts.find(p => !p.cents);
  if (over) return fail(`Für „${db.map.get(over.id).who || 'Ohne Namen'}“ ist nichts mehr übrig. Bitte nimm dort den Haken weg.`);
  await save(...parts.map(p => { const [exp, inc] = want === 'exp' ? [p.id, base] : [base, p.id], id = `l:${exp}:${inc}`; return { id, type: 'link', exp, inc, cents: p.cents + (db.links.find(l => l.id === id)?.cents ?? 0), status: 'ok', auto: false }; }));
  render(); if (fixed) txDetail(base); else dlg.close(); toast(n > 1 ? `${n} Zahlungen verrechnet` : 'Verrechnet');
}
document.addEventListener('change', e => {
  if (!pair || !e.target.closest('[data-form=match]')) return;
  if (e.target.name === 'mt') { pair.picks[e.target.checked ? 'add' : 'delete'](e.target.value); for (const b of dlg.querySelectorAll('[data-act=matchall]')) b.setAttribute('aria-pressed', openOf(b.dataset.name).every(x => pair.picks.has(x.id))); matchSum(); }
  if (e.target.name === 'mbase') { pair.base = e.target.value; drawMatch(); }
});
document.addEventListener('input', e => { if (e.target.id === 'mq') { pair.q = e.target.value; drawMatch(); } });

const KINDS = [['giro', 'Girokonto'], ['cash', 'Bargeld unterwegs'], ['home', 'Bargeld zuhause (verdeckt)'], ['savings', 'Tagesgeld oder Sparbuch'], ['depot', 'Depot']];
const TITLE = { cat: 'Kategorie', project: 'Projekt', person: 'Person', place: 'Konto', plan: 'Sparplan', contract: 'Vertrag' };
// Beim Bearbeiten steht der nächste Termin im Feld. Bleibt er unverändert, bleibt auch der erste Termin, damit der 31. nicht verloren geht.
const shownDue = c => c?.first ? (c.id && M.running(c, today()) ? M.dues(c, today(), '9999')[0] : null) ?? c.first : '';
function contractFields(c) {
  const list = (o, sel) => options(o.map(([v, n]) => [String(v), n]), String(sel ?? ''));
  const paid = c?.id && recs[c.id] ? (M.payments(db).get(c.id) ?? []).slice(0, 4) : [];
  return html`<label>Betrag<input name="cents" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${c?.cents ? M.plain(c.cents) : ''}"></label><label>Wird abgebucht<select name="every">${list(M.EVERY.map(([v, , n]) => [v, n]), c?.every ?? 1)}</select></label><label>Nächste Abbuchung<input type="date" name="first" value="${shownDue(c)}"></label>
  <label>Kategorie<select name="cat">${options(db.cats.filter(x => x.kind === 'exp').map(x => x.name), c?.cat, 'Bitte wählen')}</select></label><label>Bezahlt aus<select name="place">${options(db.places.filter(p => !['depot', 'savings', 'home'].includes(p.kind)).map(p => [p.id, p.name]), c?.place ?? db.places.find(p => p.kind === 'giro')?.id, 'weiß ich nicht')}</select></label>
  <details class="card" ${c?.end ? new Raw('open') : ''}><summary>Laufzeit und Kündigung</summary><label>Läuft bis<input type="date" name="end" value="${c?.end ?? ''}"></label><label>Verlängert sich danach um<select name="renew">${list(RENEW, c?.renew ?? 1)}</select></label><label>Kündigungsfrist<select name="notice">${list(NOTICE, c?.notice ?? '1m')}</select></label><label class="r">Schon gekündigt<input type="checkbox" name="cancelled" ${c?.cancelled ? new Raw('checked') : ''}></label><p class="s">Ohne Datum bei „Läuft bis“ erinnert die App nicht an die Kündigung.</p></details>
  <details class="card"><summary>Name bei der Bank</summary><label>So heißt der Empfänger in deinen Einträgen<input name="who" list="payees" autocomplete="off" value="${c?.who ?? ''}"></label><datalist id="payees">${[...new Set(db.tx.filter(t => t.kind === 'exp').slice(0, 400).map(t => t.who))].filter(Boolean).map(n => html`<option value="${n}">`)}</datalist><p class="s">Nur nötig, wenn er anders heißt als der Vertrag. Daran erkennt die App, ob schon abgebucht wurde.</p></details>
  ${paid.length ? html`<div class="card"><h2>Letzte Abbuchungen</h2>${paid.map(t => html`<div class="r s"><span>${M.dateDe(t.date)} · ${t.who}</span><span class="num">${euro(t.cents)}</span></div>`)}</div>` : ''}`;
}
let editing = null;
function editForm(type, id, pre = null) {
  const r = recs[id] && !recs[id].deleted ? recs[id] : null; editing = { type, r };
  const pl = db.places.map(p => [p.id, p.name]);
  show(html`<form data-form="edit">${head(`${TITLE[type]} ${r ? 'bearbeiten' : 'anlegen'}`)}<label>Name<input name="name" value="${r?.name ?? pre?.name}" autocomplete="off"></label>
  ${type === 'cat' && !r && seg('ckind', [['exp', 'Ausgabe'], ['inc', 'Einnahme']], 'exp')}${type === 'place' && html`<label>Art<select name="kind">${options(KINDS, r?.kind ?? 'giro')}</select></label>${!r && html`<label>Stand heute, wenn du ihn weißt<input name="count" inputmode="decimal" placeholder="0,00" autocomplete="off"></label>`}`}
  ${type === 'plan' && html`<label>Betrag pro Monat<input name="monthly" inputmode="decimal" value="${r ? M.plain(r.monthly) : ''}" placeholder="50,00"></label><label>Ziel, falls es eins gibt<input name="goal" inputmode="decimal" value="${r?.goal ? M.plain(r.goal) : ''}"></label><label>Schon gespart<input name="saved" inputmode="decimal" value="${r?.saved ? M.plain(r.saved) : ''}"></label><label>Von<select name="from">${options(pl, r?.from ?? (db.places.find(p => p.id === 'place:ing') ?? db.places.find(p => p.kind === 'giro'))?.id)}</select></label><label>Nach<select name="to">${options(pl, r?.to ?? db.places.find(p => p.kind === 'depot')?.id)}</select></label>${!r && html`<label class="r">Diesen Monat schon abgebucht<input type="checkbox" name="already"></label>`}<label class="r">Pausiert<input type="checkbox" name="paused" ${r?.paused ? new Raw('checked') : ''}></label>`}
  ${type === 'cat' && (r?.kind ?? 'exp') === 'exp' && r ? html`<label>Budget im Monat, falls du eins möchtest<input name="budget" inputmode="decimal" autocomplete="off" value="${r.budget > 0 ? M.plain(r.budget) : ''}"></label>` : ''}${type === 'contract' && contractFields(r ?? pre)}
  ${type === 'person' ? html`<label>Weitere Namen, zum Beispiel bei der Bank (einer pro Zeile)<textarea name="aka" rows="3" autocomplete="off" placeholder="Simone Muster">${(r?.aka ?? []).join('\n')}</textarea></label>
  <label>Aus deinen Einträgen dazunehmen<select id="akapick">${options(knownNames(r), '', 'Name auswählen')}</select></label><p class="s">Alles mit diesen Namen zählt dann zu dieser Person, auch in künftigen Importen. Nimmst du einen Namen wieder heraus, ist alles wie vorher.</p>` : ''}
  <div class="err" id="err" role="alert"></div><button class="main" style="width:100%">Speichern</button>${r && html`<button type="button" class="ghost bad" data-act="deledit" style="width:100%">Löschen</button>`}</form>`);
}
// Namen, die man zu einer Person dazunehmen kann: andere Personen zuerst, dann alles aus Einträgen und offenem Import.
function knownNames(r) {
  const persons = db.persons.filter(p => p.id !== r?.id).map(p => p.name), has = new Set([...db.persons.map(p => p.name), ...(r?.aka ?? [])].map(M.nameKey));
  const rows = (imp?.list ?? []).flatMap(l => l.file.rows.map(x => x.who)), all = [...db.tx.map(t => t.who), ...rows].filter(n => n && !db.alias(n) && !B.agentOf(n));
  const seen = new Map(); for (const n of all) { const k = M.nameKey(n); if (k && !has.has(k) && !seen.has(k)) seen.set(k, n); }
  return [...persons.map(n => [n, `${n} (Person)`]), ...[...seen.values()].sort((a, b) => a.localeCompare(b, 'de'))];
}
document.addEventListener('change', e => {
  if (e.target.id !== 'akapick' || !e.target.value) return;
  const a = dlg.querySelector('[name=aka]'), l = a.value.split('\n').map(s => s.trim()).filter(Boolean); if (!l.includes(e.target.value)) a.value = [...l, e.target.value].join('\n'); e.target.value = '';
});
async function submitEdit() {
  const { type, r } = editing, name = val('name');
  if (!name) return fail('Bitte einen Namen eingeben.');
  const kind = type === 'cat' ? r?.kind ?? pressed('ckind') : type === 'place' ? val('kind') : undefined;
  if (Object.values(recs).some(x => !x.deleted && x.type === type && x.id !== r?.id && x.name === name && (type !== 'cat' || x.kind === kind))) return fail('Diesen Namen gibt es schon.');
  const n = { ...(r ?? { id: uid(), type }), name }; if (kind) n.kind = kind;
  if (type === 'plan') {
    n.monthly = M.parseAmount(val('monthly')); n.goal = val('goal') ? M.parseAmount(val('goal')) : 0; n.saved = val('saved') ? M.parseAmount(val('saved')) : 0;
    if (!n.monthly || n.goal === null || n.saved === null) return fail('Bitte gültige Beträge eingeben.');
    n.from = val('from'); n.to = val('to'); n.paused = dlg.querySelector('[name=paused]').checked; n.start ??= M.addMonth(today().slice(0, 7), dlg.querySelector('[name=already]')?.checked ? 1 : 0);
    if (!n.from || !n.to || n.from === n.to) return fail('Bitte zwei verschiedene Konten wählen.');
  }
  if (type === 'cat' && dlg.querySelector('[name=budget]')) { n.budget = val('budget') ? M.parseAmount(val('budget')) : 0; if (n.budget === null) return fail('Das Budget ist kein gültiger Betrag.'); }
  if (type === 'contract') {
    const first = val('first'), end = val('end');
    n.cents = M.parseAmount(val('cents')); if (!n.cents) return fail('Bitte einen Betrag eingeben, zum Beispiel 12,50.');
    if (!/^\d{4}-\d\d-\d\d$/.test(first)) return fail('Bitte wählen, wann das nächste Mal abgebucht wird.');
    if (!val('cat')) return fail('Bitte eine Kategorie wählen.');
    n.every = +val('every'); if (!r || first !== shownDue(r)) n.first = first;
    Object.assign(n, { cat: val('cat'), place: val('place'), who: val('who'), end, renew: +val('renew'), notice: val('notice'), cancelled: dlg.querySelector('[name=cancelled]').checked });
    if (n.cancelled && !end) return fail('Bitte unter „Läuft bis“ eintragen, wann der Vertrag endet.');
  }
  const gone = [];
  if (type === 'person') {
    const others = db.persons.filter(p => p.id !== r?.id), taken = others.find(p => (p.aka ?? []).some(a => M.nameKey(a) === M.nameKey(name)));
    if (taken) return fail(`„${name}“ ist schon ein weiterer Name von ${taken.name}.`);
    const keys = new Set([M.nameKey(name)]), aka = []; for (const a of val('aka').split('\n').map(s => s.trim()).filter(Boolean)) if (M.nameKey(a) && !keys.has(M.nameKey(a))) { keys.add(M.nameKey(a)); aka.push(a); }
    for (const a of aka) { const o = others.find(p => (p.aka ?? []).some(x => M.nameKey(x) === M.nameKey(a)) && !aka.some(x => M.nameKey(x) === M.nameKey(p.name))); if (o) return fail(`„${a}“ gehört schon zu ${o.name}. Nimm den Namen dort zuerst heraus.`); }
    const join = others.filter(p => aka.some(a => M.nameKey(a) === M.nameKey(p.name)));
    if (join.length && !await ask(`${join.map(p => `„${p.name}“`).join(' und ')} mit „${name}“ zusammenfassen?\n\nAlle Einträge stehen danach bei „${name}“.`, 'Zusammenfassen')) return;
    for (const p of join) { gone.push({ id: p.id, type: 'person', deleted: true }); for (const a of p.aka ?? []) if (!keys.has(M.nameKey(a))) { keys.add(M.nameKey(a)); aka.push(a); } }
    n.aka = aka;
  }
  const out = [n, ...gone], count = type === 'place' && !r ? val('count') : '';
  if (count) {
    const c = M.parseAmount(count.replace(/^[-−]/, ''));
    if (c === null) return fail('Der Stand ist kein gültiger Betrag.');
    out.push({ id: uid(), type: 'count', place: n.id, cents: /^[-−]/.test(count) ? -c : c, date: today(), created: Date.now() });
  }
  // Umbenennen gilt auch für alle vorhandenen Einträge.
  if (r && r.name !== name) for (const t of db.tx) {
    const c = { ...t };
    if (type === 'cat' && t.kind === r.kind && t.cat === r.name) c.cat = name;
    if (type === 'project') { if (t.proj === r.name) c.proj = name; if (t.splits) c.splits = t.splits.map(s => s.proj === r.name ? { ...s, proj: name } : s); }
    if (type === 'person') { if (t.who === r.name) c.who = name; if (t.forWho === r.name) c.forWho = name; }
    if (JSON.stringify(c) !== JSON.stringify(t)) out.push(c);
  }
  if (r && r.name !== name && type === 'cat' && r.kind === 'exp') out.push(...db.contracts.filter(c => c.cat === r.name).map(c => ({ ...c, cat: name })));
  if (detail && detail === r?.name) detail = name;
  await save(...out); dlg.close(); render(); toast('Gespeichert');
}
async function deleteEdit() {
  const { type, r } = editing;
  const used = db.tx.some(t => type === 'cat' ? t.kind === r.kind && t.cat === r.name : type === 'project' ? t.proj === r.name || (t.splits ?? []).some(s => s.proj === r.name) : type === 'place' ? t.place === r.id || t.to === r.id : false) || (type === 'place' && db.plans.some(p => p.from === r.id || p.to === r.id)) || db.contracts.some(c => type === 'place' ? c.place === r.id : type === 'cat' && r.kind === 'exp' && c.cat === r.name);
  if (used) return fail('Wird noch in Einträgen oder Verträgen verwendet und kann deshalb nicht gelöscht werden.');
  if (type === 'cat' && r.name === 'Lohn') return fail('„Lohn“ braucht die App für die Monatszuordnung.');
  if (!await ask(`„${r.name}“ löschen?`, 'Löschen', true)) return;
  await remove(r); detail = null; dlg.close(); render();
}
function countForm() {
  show(html`<form data-form="count">${head('Stand eintragen')}<p class="s">Trag ein, was gerade wirklich da ist. Leere Felder bleiben unverändert. Beim Geldbeutel kannst du so auch nachzählen.</p>
  ${db.places.map(p => { const b = M.balance(db, p.id); return html`<label>${p.name}${b !== null && !isHidden(p) ? ` (laut App ${bal(b)})` : ''}<input name="c_${p.id}" inputmode="decimal" placeholder="0,00" autocomplete="off"></label>`; })}
  <label class="r">Fehlendes Bargeld als „Bar, unbekannt“ buchen<input type="checkbox" name="book" checked></label><div class="err" id="err" role="alert"></div><button class="main" style="width:100%">Speichern</button></form>`);
}
async function submitCount() {
  const out = [], now = Date.now();
  for (const p of db.places) {
    const text = val('c_' + p.id); if (!text) continue;
    const neg = /^[-−]/.test(text), c = M.parseAmount(text.replace(/^[-−]/, ''));
    if (c === null) return fail(`Der Betrag bei ${p.name} ist ungültig.`);
    const b = M.balance(db, p.id), diff = b === null ? 0 : b - c;
    if (p.kind === 'cash' && diff > 0 && dlg.querySelector('[name=book]').checked) out.push({ id: uid(), type: 'tx', kind: 'exp', cents: diff, date: today(), month: today().slice(0, 7), who: 'Bar, unbekannt', note: 'Beim Nachzählen gefehlt', cat: db.cats.find(x => x.kind === 'exp' && x.name === 'Sonstiges')?.name ?? db.cats.find(x => x.kind === 'exp').name, place: p.id, proj: '', created: now });
    out.push({ id: uid(), type: 'count', place: p.id, cents: neg ? -c : c, date: today(), created: now + 1 });
  }
  if (!out.length) return fail('Bitte mindestens einen Stand eintragen.');
  await save(...out); dlg.close(); render(); toast('Stand gespeichert');
}

// ---------- Abgleich über GitHub ----------
let cloud = { on: false, state: '', text: '' }, syncTimer, misses = 0, draftPick = '';
const syncHint = () => cloud.on && cloud.conflict ? html`<div class="card"><h2>Import auf zwei Geräten bearbeitet</h2><p class="s">Auf dem anderen Gerät wurde zuletzt am ${new Date(cloud.conflict).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })} Uhr daran gearbeitet. Womit möchtest du weitermachen? Die Angaben vom anderen Stand gehen dabei verloren.</p><div class="seg"><button data-act="draftpick" data-v="mine">Mit diesem Gerät</button><button data-act="draftpick" data-v="theirs">Mit dem anderen Gerät</button></div></div>` : cloud.on && ['login', 'code', 'fehler'].includes(cloud.state) ? html`<div class="card"><h2>${cloud.state === 'login' ? 'GitHub neu verbinden' : cloud.state === 'code' ? 'Code eingeben' : 'Noch nicht abgeglichen'}</h2><p class="s">${cloud.text}</p><div class="seg"><button data-act="${cloud.state === 'login' ? 'ghin' : cloud.state === 'code' ? 'codein' : 'syncnow'}">${cloud.state === 'login' ? 'Schlüssel eingeben' : cloud.state === 'code' ? 'Code eingeben' : 'Erneut versuchen'}</button></div></div>` : '';
function syncCard() {
  if (!cloud.on) return html`<p class="s">Gleicht Einträge, Belege und einen angefangenen Bankimport verschlüsselt zwischen deinen Geräten ab.</p><div class="seg"><button data-act="ghin">Mit GitHub verbinden</button></div>`;
  return html`<p class="s">${cloud.text || 'Verbunden'}</p><div class="seg"><button data-act="syncnow">Jetzt abgleichen</button><button data-act="showcode">Code anzeigen</button><button data-act="msout">Trennen</button></div>`;
}
const syncSoon = (ms = 2500) => { if (!cloud.on) return; clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, ms); };
async function syncNow() {
  if (!cloud.on || !unlocked) return;
  if (!navigator.onLine) { cloud.state = 'offline'; cloud.text = 'Offline. Der Abgleich folgt, sobald du Internet hast.'; return; }
  const before = cloud.state, said = cloud.text;
  try {
    const r = await O.sync(); recs = await S.loadRecords(); db = M.build(recs);
    if (!recs.pin && pinSet) await sharePin(); else await applyPin();
    draftDue = false; const had = !!imp, d = await O.syncImport(adoptImp, draftPick); draftPick = ''; draftDue ||= !!d.later; cloud.conflict = d.conflict;
    if (d.taken?.gone === 'done' && had) toast('Der Import wurde auf dem anderen Gerät übernommen.');
    misses = 0; cloud.state = 'ok'; cloud.text = `Abgeglichen um ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr`;
    if (r.first && !dlg.open) codeInfo(r.code);
    if (nav.hidden && db.cats.length) return enter();
    if (!dlg.open && (r.changed || d.taken || d.conflict || before !== 'ok' || page === 'settings')) refresh();
  } catch (e) {
    cloud.state = e instanceof O.NeedLogin ? 'login' : e instanceof O.NeedCode ? 'code' : 'fehler';
    cloud.text = e.message || 'Keine Verbindung zu GitHub.';
    // Von allein erneut versuchen: nach 20 Sekunden, dann immer seltener, höchstens alle 5 Minuten.
    if (cloud.state === 'fehler') { syncSoon(Math.min(20000 * 2 ** misses++, 3e5)); if (before === 'fehler' && said === cloud.text) return; }
    if (cloud.state === 'code' && !dlg.open) return codeForm(cloud.text);
    if (nav.hidden) return toast(cloud.text);
    if (!dlg.open) refresh();
  }
}
// Neu zeichnen, ohne die Eingabe im Suchfeld zu unterbrechen.
const refresh = () => { if (document.activeElement?.id !== 'q') render(); };
const codeInfo = c => show(html`${head('Dein Code für weitere Geräte')}<p>Diesen Code gibst du am Handy einmal ein. Bewahre ihn sicher auf, zum Beispiel im Passwortmanager. Ohne ihn sind die Daten bei GitHub nicht lesbar.</p>${codeBox(c)}`);
const codeForm = t => show(html`<form data-form="code">${head('Code eingeben')}<p>${t}</p><p class="s">Du findest ihn am PC unter Einstellungen → Abgleich mit dem Handy → Code anzeigen.</p><label>Code<input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false"></label><div class="err" id="err" role="alert"></div><button class="main" style="width:100%">Weiter</button></form>`);
const keyForm = () => show(html`<form data-form="ghkey">${head('Mit GitHub verbinden')}<p>Jedes Gerät bekommt einen eigenen Zugangsschlüssel. Er gilt nur für dein privates Projekt „${O.REPO}“.</p><ol class="steps"><li><a href="${O.KEY_URL}" target="_blank" rel="noopener noreferrer">Schlüssel bei GitHub erstellen</a></li><li>Dort „Only select repositories“ und dann <b>${O.REPO}</b> wählen.</li><li>„Generate token“ klicken, kopieren und hier einfügen.</li></ol><label>Zugangsschlüssel<input name="ghkey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false"></label><div class="err" id="err" role="alert"></div><button class="main" style="width:100%">Verbinden</button></form>`);
async function submitKey() {
  fail(''); try { await O.connect(val('ghkey')); } catch (e) { return fail(e.message); }
  cloud = { on: true, state: '', text: 'Wird abgeglichen …' }; dlg.close(); if (!nav.hidden) render(); await syncNow();
}
async function submitCode() {
  if (!O.validCode(val('code'))) return fail('Der Code hat 24 Zeichen, zum Beispiel ABCD-2345-…');
  await S.setMeta('code', C.clean(val('code')).match(/.{4}/g).join('-')); dlg.close(); await syncNow();
}
async function billFile(f) { return await S.getFile(f.id) ?? (cloud.on && navigator.onLine ? await O.fetchFile(f).catch(() => null) : null); }

// ---------- Aus anderen Apps geteilte Dateien ----------
async function takeShared() {
  const c = await caches.open('geteilt'), r = await c.match('./geteilt-datei'); if (!r) return;
  await c.delete('./geteilt-datei');
  const file = new File([await r.blob()], decodeURIComponent(r.headers.get('x-name') ?? 'Datei'), { type: r.headers.get('content-type') ?? '' });
  if (/\.(csv|txt)$/i.test(file.name) || /csv|text\//.test(file.type)) return loadBank(file);
  txForm(); await addFile(file);
}

// ---------- Bankimport ----------
let imp = null;
// Der offene Import bleibt gespeichert, bis er übernommen oder verworfen ist. Mit Abgleich wandert er verschlüsselt mit.
const KEEP = ['list', 'depots', 'errors', 'edits', 'ticks', 'solo', 'joined', 'joins', 'before', 'fresh', 'ok'];
let impId = '', impSeen = '', draftDue = false;
const impPrint = () => JSON.stringify(KEEP.map(k => imp[k]), (k, v) => v instanceof Map || v instanceof Set ? [...v] : v);
// gone: 'done' = übernommen, 'drop' = verworfen. Nur echte Änderungen bekommen eine neue Zeit.
function keepImp(gone) {
  const print = imp ? impPrint() : ''; if (imp && impId && print === impSeen) return Promise.resolve();
  impId ||= uid(); impSeen = print; draftDue = true;
  const p = S.setMeta('import', { id: impId, at: Date.now(), ...(imp ? { v: 1, ...Object.fromEntries(KEEP.map(k => [k, imp[k]])) } : { v: 0, gone }) }).catch(e => console.error(e));
  if (!imp) impId = ''; if (cloud.on) syncSoon(imp ? 15000 : 1500); return p;
}
function useImp(d) {
  if (d?.v !== 1) { imp = null; impId = impSeen = ''; return; }
  const { v, id, at, gone, ...rest } = d; imp = { ...rest, joining: '', ok: d.ok ?? new Set(), folds: new Set(), secs: new Map() }; impId = id ?? ''; impSeen = id ? impPrint() : '';
}
// Stand vom anderen Gerät übernehmen, aber nie während hier etwas offen ist oder sich gerade etwas geändert hat.
async function adoptImp(d, at) {
  if (dlg.open || (await S.getMeta('import'))?.at !== at || dlg.open) return false;
  await S.setMeta('import', d); useImp(d); channel?.postMessage('neu'); return true;
}
const impButtons = () => imp ? html`<button class="main" data-act="bankmore">Import fortsetzen</button> <button data-act="bankdrop">Verwerfen</button> ` : '';
async function dropImp() { if (!await ask('Angefangenen Import verwerfen?\n\nDeine Auswahl geht verloren, deine Einträge bleiben unverändert.', 'Verwerfen', true)) return; imp = null; await keepImp('drop'); render(); }
const loadBank = file => loadBanks([file]);
async function loadBanks(files) {
  const list = [], errors = [], depots = [], own = db.places.filter(p => p.kind === 'depot');
  for (const f of files) try {
    const data = await f.arrayBuffer(); B.checkFile(data);
    const text = B.decode(data), depot = B.readDepot(text);
    if (depot) {
      if (!own.length) throw new Error('Leg zuerst unter Einstellungen ein Depot an.');
      // Ohne Datum in der Datei zählt der Tag, an dem du sie gespeichert hast.
      const d = new Date(f.lastModified), saved = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10), date = depot.date || saved;
      depots.push({ name: f.name, ...depot, date: date > today() ? today() : date, place: own.length === 1 ? own[0].id : '' }); continue;
    }
    for (const file of B.readBanks(text)) list.push({ name: f.name, file });
  } catch (e) { if (e?.constructor !== Error) console.warn(e); errors.push({ name: f.name, text: errorText(e) }); }
  if (!list.length && !depots.length) return errors.length ? problem(errors.length > 1 ? 'Dateien nicht geladen' : 'Datei nicht geladen', errors) : toast('Keine Datei gewählt.');
  B.guessPlaces(db, list.map(x => x.file)).forEach((g, i) => Object.assign(list[i], g));
  if (imp && !await ask('Mit den neuen Dateien weitermachen?\n\nDu hast noch einen angefangenen Import. Deine Angaben bleiben bei denselben Buchungen erhalten. Angezeigt werden nur noch die neu gewählten Dateien.', 'Weitermachen')) { if (unlocked) bankView(); return; }
  // Die Nummer einer Buchung hängt am Konto und am Inhalt, deshalb passen die Angaben wieder dazu.
  if (imp) for (const l of list) { const o = imp.list.find(o => o.place && o.file.iban === l.file.iban && (o.file.iban || o.name === l.name)); if (o) Object.assign(l, { place: o.place, sure: o.sure }); }
  const old = imp ?? {};
  imp = { list, depots, errors, edits: old.edits ?? new Map(), ticks: old.ticks ?? new Map(), solo: old.solo ?? new Set(), joined: old.joined ?? new Map(), joins: old.joins ?? new Map(), joining: '', before: old.before ?? new Map(), fresh: old.fresh ?? { cat: { exp: [], inc: [] }, project: [], person: [] }, ok: old.ok ?? new Set(), folds: new Set(), secs: new Map() }; bankView();
}
// Gleichartige Buchungen stehen zusammen, damit du eine Kategorie nur einmal wählst.
const hasParts = x => !!imp.edits.get(x.id)?.parts?.length;
const baseKey = x => [x.r.kind, x.place, x.t.who || x.r.who, x.via && !x.shop ? x.r.note.replace(/\d+/g, '') : '', x.t.kind === 'move' ? x.t.place + x.t.to : x.t.cat, x.check, x.t.proj, x.t.forWho].join('|');
function bankGroups(rows) {
  const g = new Map();
  // Verschieden bearbeitete Buchungen bleiben getrennt, auch wenn die App sie inzwischen gleich einschätzt.
  for (const x of rows) { const j = imp.joined.get(x.id), k = j ? ['j', j, x.r.kind, x.place].join('|') : baseKey(x) + '|' + JSON.stringify(imp.edits.get(x.id) ?? '') + '|' + (imp.solo.has(x.id) || hasParts(x) ? x.id : ''); if (!g.has(k)) g.set(k, []); g.get(k).push(x); }
  return [...g.values()].sort((a, b) => b.length - a.length);
}
// Eigene Angaben liegen je Buchung in imp.edits, damit sie ein Neuzeichnen überstehen.
const editOf = g => g.map(x => imp.edits.get(x.id)).find(Boolean) ?? {};
// Mehrere Karten werden eine. Die Angaben der angeklickten Karte gelten, Lücken füllen die anderen, Bemerkungen bleiben alle erhalten.
function shareEdits(cards) {
  const es = cards.map(editOf), xs = cards.map(g => g[0]), e = {};
  const own = es.find(o => o.bwho?.trim()); if (own) e.bwho = own.bwho;
  const notes = [...new Set(es.map(o => o.bnote?.trim()).filter(Boolean))]; if (notes.length) e.bnote = notes.join(' · ');
  for (const k of ['target', 'proj', 'forWho']) {
    const i = es.findIndex(o => o[k]); if (i >= 0 && (i === 0 || !(k === 'target' && autoTarget(xs[0])))) { for (const n of [k, 'auto' + k, 'new_' + k]) if (es[i][n] !== undefined) e[n] = es[i][n]; continue; }
    const v = xs.map(x => k === 'target' ? autoTarget(x) : x.t[k]).find(Boolean); if (v) e[k] = v;
  }
  for (const x of cards.flat()) imp.edits.set(x.id, { ...e });
}
const cardOf = id => imp.groups.find(g => g.some(x => x.id === id));
const siblings = g => g.length === 1 && imp.solo.has(g[0].id) && !imp.joined.has(g[0].id) && !hasParts(g[0]) ? imp.groups.filter(o => o !== g && !imp.joined.has(o[0].id) && !hasParts(o[0]) && baseKey(o[0]) === baseKey(g[0])) : [];
const joinable = g => hasParts(g[0]) ? [] : imp.groups.filter(o => o !== g && !hasParts(o[0]) && o[0].r.kind === g[0].r.kind && o[0].place === g[0].place);
// Nach dem Umsortieren steht die Karte oft woanders, deshalb dorthin blättern.
function bankShow(id) {
  bankView(); const g = cardOf(id), el = g && dlg.querySelector(`[data-row="${g[0].id}"]`); if (!el) return;
  for (let d = el.parentElement.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
  fold(el, true); el.scrollIntoView({ block: 'nearest' });
}
// Eine Karte klappt immer als Ganzes auf und zu: oben die Zahlungsdetails, unten die Angaben.
function fold(el, open) {
  for (const d of el.querySelectorAll(':scope > details')) d.open = open;
  imp.folds[open ? 'add' : 'delete'](el.dataset.row); if (!open) el.querySelector('[data-info]').textContent = infoText(bankCard(el).e);
}
const infoText = e => { const t = [e.bwho?.trim(), e.bnote?.trim(), e.proj !== 'new' && e.proj, e.forWho && e.forWho !== 'new' && `für ${e.forWho}`, e.parts?.some(p => p.amount.trim()) && `in ${e.parts.filter(p => p.amount.trim()).length + 1} Teile aufgeteilt`].filter(Boolean).join(' · '); return t ? `Angaben: ${t}` : 'Angaben ergänzen'; };
// Geprüft ist eine Karte, sobald du die Kategorie wählst oder sie bestätigst.
const isOk = g => g.every(x => imp.ok.has(x.id));
function setOk(el, on) {
  const { g } = bankCard(el); for (const x of g) imp.ok[on ? 'add' : 'delete'](x.id);
  el.classList.toggle('ok', isOk(g)); const b = el.querySelector('[data-act=bankok]'); if (b) b.hidden = isOk(g) || !el.querySelector('[name=target]').value; const u = el.querySelector('[data-act=bankunok]'); if (u) u.hidden = !isOk(g); leftText();
}
const leftCount = () => new Set([...imp.groups.flat().filter(x => imp.groups.some(g => g.includes(x) && g.some(y => y.check)) && !imp.ok.has(x.id)), ...imp.maybe]).size;
function leftText() { const n = leftCount(); for (const s of dlg.querySelectorAll('[data-left]')) s.textContent = s.dataset.left === 'head' ? (n ? `Noch zu prüfen (${n})` : 'Alles geprüft') : n ? `Noch ${n} zu prüfen, das geht auch nach dem Übernehmen.` : ''; }
function bankRejoin(id) { const g = cardOf(id), all = [g, ...siblings(g)]; for (const x of all.flat()) imp.before.set(x.id, imp.edits.get(x.id)); shareEdits(all); for (const x of all.flat()) imp.solo.delete(x.id); bankShow(id); }
function bankJoin(id) {
  const g = cardOf(id), on = new Set([...dlg.querySelectorAll('[name=join]:checked')].map(i => i.value)), more = joinable(g).filter(o => on.has(o[0].id));
  if (!more.length) return toast('Hak zuerst an, was dazugehört.');
  const all = [g, ...more], j = uid();
  // Vorherigen Zustand merken, damit "Zusammenfassung aufheben" genau dorthin zurückführt.
  imp.joins.set(j, all.flat().map(x => [x.id, imp.edits.get(x.id), imp.joined.get(x.id)]));
  shareEdits(all); for (const x of all.flat()) imp.joined.set(x.id, j);
  imp.joining = ''; dropJoinTicks(); bankShow(id);
}
function bankUnjoin(id) {
  const j = imp.joined.get(id);
  for (const [x, e, old] of imp.joins.get(j)) { if (e) imp.edits.set(x, e); else imp.edits.delete(x); if (old) imp.joined.set(x, old); else imp.joined.delete(x); }
  imp.joins.delete(j); bankShow(id);
}
const dropJoinTicks = () => { for (const k of [...imp.ticks.keys()]) if (k.startsWith('join|')) imp.ticks.delete(k); };
// ---------- Aufteilen: gemeinsame Bausteine für Import und vorhandene Einträge ----------
let splitting = null;
const newPart = () => ({ amount: '', target: '', note: '', proj: '', forWho: '', who: '', fresh: '' });
// Wo steht dieses Feld: auf einer Importkarte oder im Fenster "Eintrag aufteilen"?
function partCtx(el) {
  if (splitting && el.closest('[data-form=split]')) return { total: splitting.t.cents, parts: splitting.parts, set: p => { splitting.parts = p; }, draw: splitView };
  const { g, e } = bankCard(el.closest('[data-row]')), x = g[0];
  return { total: x.r.cents, parts: e.parts ?? [], set: parts => { const n = { ...editOf(g), parts }; if (!parts.length) delete n.parts; imp.edits.set(x.id, n); keepImp(); }, draw: () => bankShow(x.id), id: x.id };
}
const partRest = (parts, total) => { const { rest, error } = B.readParts(parts, total), some = parts.some(p => p.amount.trim()); return html`<span class="${some && error && rest <= 0 ? 'neg' : ''}">${rest > 0 ? html`Für den ersten Teil bleiben <strong class="num">${euro(rest)}</strong> von ${euro(total)}.` : `Die Teile sind zu groß, insgesamt gibt es nur ${euro(total)}.`}</span>`; };
function partsBox(parts, { total, dir, place: at, cats, projects, persons, askWho }) {
  return html`<div class="parts" data-parts>${parts.map((p, i) => html`<div class="part" data-part="${i}"><div class="r"><strong>Teil ${i + 2}</strong><button type="button" class="ghost" data-act="partdel">Entfernen</button></div>
    <div class="duo"><label>Betrag<input name="p_amount" inputmode="decimal" value="${p.amount}" placeholder="0,00" autocomplete="off"></label><div><label>Kategorie oder Ziel<select name="p_target">${options(cats.map(c => ['c:' + c, c]), p.target, 'Sonstiges, später prüfen')}<option value="new" ${p.target === 'new' ? new Raw('selected') : ''}>Neue Kategorie …</option>${at ? html`<optgroup label="${dir === 'exp' ? 'Umlegen nach' : 'Umlegen von'}">${options(db.places.filter(x => x.id !== at).map(x => ['m:' + x.id, x.name]), p.target)}</optgroup>` : ''}</select></label><input name="p_fresh" value="${p.fresh}" placeholder="Name der neuen Kategorie" aria-label="Name der neuen Kategorie" autocomplete="off" style="margin-top:8px" ${p.target === 'new' ? '' : new Raw('hidden')}></div></div>
    <div class="duo">${askWho ? html`<label>${dir === 'exp' ? 'Firma oder Person' : 'Von wem'}<input name="p_who" value="${p.who}" autocomplete="off"></label>` : ''}<label>Bemerkung<input name="p_note" value="${p.note}" placeholder="Wofür war das?" autocomplete="off"></label><label>Projekt<select name="p_proj">${options(projects, p.proj, 'keins')}</select></label>${dir === 'exp' ? html`<label>Ausgelegt für<select name="p_forWho">${options(persons, p.forWho, 'niemanden')}</select></label>` : ''}</div></div>`)}
    ${parts.length ? html`<p class="s" data-rest>${partRest(parts, total)}</p>` : ''}<div class="seg tools"><button type="button" data-act="partadd">${parts.length ? 'Weiterer Teil' : 'Betrag aufteilen'}</button></div></div>`;
}
function partInput(t) {
  const c = partCtx(t), i = +t.closest('[data-part]').dataset.part, k = t.name.slice(2), parts = c.parts.map((p, j) => j === i ? { ...p, [k]: t.value } : p);
  c.set(parts); t.closest('[data-parts]').querySelector('[data-rest]').innerHTML = partRest(parts, c.total);
  if (k === 'target') { const n = t.closest('[data-part]').querySelector('[name=p_fresh]'); n.hidden = t.value !== 'new'; if (!n.hidden) n.focus(); }
}
function partAdd(b) { const c = partCtx(b); c.set([...c.parts, newPart()]); c.draw(); const box = c.id ? dlg.querySelector(`[data-row="${cardOf(c.id)[0].id}"]`) : dlg; [...box.querySelectorAll('[name=p_amount]')].at(-1)?.focus(); }
function partDel(b) { const c = partCtx(b), i = +b.closest('[data-part]').dataset.part; c.set(c.parts.filter((p, j) => j !== i)); c.draw(); }
// Neue Kategorie auf eine vorhandene gleichen Namens abbilden, sonst anlegen lassen.
const freshCat = (p, have, add) => { if (p.target !== 'new') return p; const name = p.fresh.trim().replace(/\s+/g, ' '), hit = have().find(h => h.toLowerCase() === name.toLowerCase()); if (!hit) add(name); return { ...p, target: 'c:' + (hit ?? name) }; };
const orOther = t => t.kind !== 'move' && !t.cat ? { ...t, cat: 'Sonstiges', flag: 'Kategorie prüfen' } : t;

const canSplit = t => t.cents > 1 && !t.splits && !t.plan && !!B.anchorOf(t) && !db.links.some(l => l.exp === t.id || l.inc === t.id);
function splitForm(id) { const t = db.map.get(id); if (!t || !canSplit(t)) return; splitting = { t, parts: [newPart()] }; splitView(); dlg.querySelector('[name=p_amount]').focus(); }
function splitView() {
  const { t, parts } = splitting, a = B.anchorOf(t), what = t.kind === 'move' ? `${place(t.place)} → ${place(t.to)}` : [t.who || 'Ohne Namen', t.cat].filter(Boolean).join(' · ');
  show(html`<form data-form="split">${head('Eintrag aufteilen')}<div class="card"><div class="r"><span><strong>Teil 1</strong><br><span class="s">${what}</span></span><span class="num">${euro(t.cents)}</span></div><p class="s">Behält alle Angaben und bekommt, was übrig bleibt.</p></div>
  ${partsBox(parts, { total: t.cents, dir: a.dir, place: a.place, cats: db.cats.filter(c => c.kind === a.dir).map(c => c.name), projects: db.projects.map(p => p.name), persons: db.persons.map(p => p.name), askWho: true })}
  <div class="err" id="err" role="alert"></div><button class="main" style="width:100%;margin-top:12px">Aufteilen</button></form>`);
}
async function submitSplit() {
  const { t, parts } = splitting, a = B.anchorOf(t), now = db.map.get(t.id), { list, error } = B.readParts(parts, t.cents);
  if (!list.length) return fail('Bitte gib mindestens einen Teil ein.'); if (error) return fail(error);
  if (!now || now.updatedAt !== t.updatedAt) return fail('Der Eintrag wurde inzwischen geändert. Bitte öffne ihn noch einmal.');
  const made = [], ready = list.map(p => freshCat(p, () => [...db.cats.filter(c => c.kind === a.dir).map(c => c.name), ...made], n => made.push(n)));
  const [first, ...more] = B.splitTx(t, a, ready, list.map(uid));
  await save(...made.map(name => ({ id: uid(), type: 'cat', kind: a.dir, name })), first, ...more.map(orOther));
  splitting = null; dlg.close(); render(); toast(`In ${more.length + 1} Teile aufgeteilt`);
}
async function unsplit(id) {
  const parts = B.partsOf(db, db.map.get(id));
  if (!await ask(`${parts.length} Teile wieder zu einem Eintrag über ${euro(parts.reduce((s, p) => s + p.cents, 0))} zusammenführen?\n\nEs gelten Kategorie und Angaben von „${parts[0].kind === 'move' ? 'Umgelegt' : parts[0].cat} ${euro(parts[0].cents)}“.`, 'Zusammenführen')) return;
  await save(...B.joinSplit(parts)); dlg.close(); render(); toast('Wieder zusammengeführt');
}
const canJoin = t => { const p = B.partsOf(db, t), a = p.map(B.anchorOf); return p.length > 1 && a.every(Boolean) && !p.some(x => db.links.some(l => l.exp === x.id || l.inc === x.id)); };

const catNames = kind => [...db.cats.filter(c => c.kind === kind).map(c => c.name), ...imp.fresh.cat[kind]];
const listOf = type => [...db[type + 's'].map(p => p.name), ...imp.fresh[type]];
const moveOf = x => 'm:' + (x.r.kind === 'exp' ? x.t.to : x.t.place);
const autoTarget = x => x.t.kind === 'move' ? moveOf(x) : x.t.cat ? 'c:' + x.t.cat : '';
const NEW = { target: 'cat', proj: 'project', forWho: 'person' };
function bankCard(el) { const g = imp.groups.find(g => g[0].id === el.dataset.row), f = n => el.querySelector(`[name="${n}"]`); return { g, f, e: editOf(g), put: e => { for (const x of g) imp.edits.set(x.id, e); } }; }
function bankInput(t, done) {
  if (t.type === 'checkbox') return imp.ticks.set(t.name + '|' + t.value, t.checked);
  if (t.closest('[data-part]')) return partInput(t);
  const el = t.closest('[data-row]'); if (!el) return;
  const { g, f, e: old, put } = bankCard(el), x = g[0], e = { ...old }, n = t.name;
  if (n === 'bwho' || n === 'bnote') { e[n] = t.value; put(e); if (done) bankSuggest(el); return; }
  if (NEW[n]) { e[n] = t.value; e['auto' + n] = false; put(e); const i = f('new_' + n); i.hidden = t.value !== 'new'; if (!i.hidden) i.focus(); if (n === 'target') { bankHint(el); setOk(el, t.value !== '' && t.value !== 'new'); } return; }
  if (n?.startsWith('new_')) {
    const k = n.slice(4), type = NEW[k], name = t.value.trim().replace(/\s+/g, ' '); e[n] = t.value; put(e); if (!done || !name) return;
    const have = type === 'cat' ? catNames(x.r.kind) : listOf(type), hit = have.find(h => h.toLowerCase() === name.toLowerCase()) ?? name, v = type === 'cat' ? 'c:' + hit : hit;
    if (!have.includes(hit)) {
      (type === 'cat' ? imp.fresh.cat[x.r.kind] : imp.fresh[type]).push(hit);
      for (const s of dlg.querySelectorAll(`select[name=${k}]`)) if (type !== 'cat' || bankCard(s.closest('[data-row]')).g[0].r.kind === x.r.kind) s.querySelector('option[value=new]').before(new Option(hit, v));
    }
    f(k).value = v; t.value = ''; t.hidden = true; delete e[n]; e[k] = v; put(e); if (k === 'target') { bankHint(el); setOk(el, true); }
  }
}
// Firma und Bemerkung ergeben einen Vorschlag. Was du selbst gewählt hast, bleibt.
function bankSuggest(el) {
  const { g, f, e: old, put } = bankCard(el), x = g[0], e = { ...old }, who = (e.bwho ?? '').trim(), note = (e.bnote ?? '').trim(), kind = x.r.kind;
  const own = M.suggest(db, { kind, note }), all = who || note ? M.suggest(db, { kind, who: who || (x.via && !x.shop ? '' : x.t.who), note: `${note} ${B.fullNote(x.r)}` }) : {};
  const known = who ? M.suggest(db, { kind, who, note }) : {}, cat = own.cat ?? known.cat ?? all.cat, was = f('target').value;
  if (e.target === undefined || e.autotarget) {
    const v = cat && (who || note) && !was.startsWith('m:') ? 'c:' + cat : autoTarget(x);
    if (v !== was) { f('target').value = v; } if (v !== autoTarget(x)) { e.target = v; e.autotarget = true; } else { delete e.target; delete e.autotarget; }
  }
  for (const [k, v] of [['proj', own.proj ?? all.proj ?? x.t.proj], ['forWho', kind === 'exp' ? own.forWho ?? x.t.forWho : '']]) if (f(k) && (e[k] === undefined || e['auto' + k])) { f(k).value = v ?? ''; e[k] = v ?? ''; e['auto' + k] = true; }
  put(e); bankHint(el);
}
// Sagt dir, woher der Vorschlag kommt, oder dass der Text der Bank für etwas anderes spricht.
const hintText = (g, e, v) => [catHint(g, e, v), ...(v.startsWith('m:') ? [] : [e.proj === undefined && g[0].t.proj && `Projekt „${g[0].t.proj}“ erkannt.`, e.forWho === undefined && g[0].t.forWho && `Ausgelegt für ${g[0].t.forWho} erkannt.`])].filter(Boolean).join(' ');
const catHint = (g, e, v) => {
  if (e.autotarget && v.startsWith('c:')) return `Kategorie „${v.slice(2)}“ aus deinen Angaben erkannt.`;
  if (e.target !== undefined || v !== autoTarget(g[0]) || !v.startsWith('c:')) return '';
  if (g.some(x => x.why === 'like')) return `„${v.slice(2)}“ passt zu ähnlichen Einträgen. Bitte kurz prüfen.`;
  if (g.some(x => x.why)) return `Kategorie „${v.slice(2)}“ aus dem Text der Buchung erkannt.`;
  const alt = g.find(x => x.alt)?.alt; return alt ? `Der Text${g.length > 1 ? ' einer Buchung' : ''} klingt nach „${alt}“. Bitte kurz prüfen.` : '';
};
function bankHint(el) {
  const { g, f, e } = bankCard(el), v = f('target').value; f('proj').closest('.ctx').hidden = v.startsWith('m:');
  el.querySelector('[data-hint]').textContent = hintText(g, e, v); const b = el.querySelector('[data-act=bankok]'); if (b) b.hidden = isOk(g) || !v;
}
function bankView() {
  for (const l of [...imp.list, ...imp.depots]) if (l.place && !db.places.some(p => p.id === l.place)) l.place = '';
  const top = dlg.open ? dlg.scrollTop : 0, tick = (n, v, d) => (imp.ticks.get(n + '|' + v) ?? d) ? new Raw('checked') : '';
  const own = db.places.filter(p => ['giro', 'savings'].includes(p.kind)), ready = [...imp.list, ...imp.depots].every(l => l.place);
  imp.rows = ready ? B.planAll(db, recs, imp.list) : [];
  const open = imp.rows.filter(x => !x.known), pairs = open.filter(x => x.pair && (x.r.kind === 'exp' || x.pair.old)), maybe = open.filter(x => x.maybe && x.r.kind === 'exp');
  const found = open.filter(x => x.match), sure = found.filter(x => x.sure), unsure = found.filter(x => !x.sure);
  imp.groups = bankGroups(open.filter(x => !x.pair && !x.match)); const known = imp.rows.length - open.length;
  const fresh = imp.groups.flat().length, todo = imp.groups.filter(g => g.some(x => x.check)), done = imp.groups.filter(g => !g.some(x => x.check)), checks = new Set(todo.flat()); imp.maybe = maybe.filter(x => !checks.has(x.maybe));
  const sec = (k, std) => new Raw(`data-sec="${k}" ${imp.secs.get(k) ?? std ? 'open' : ''}`);
  // Bei PayPal und Co. steht der Laden vorn. Ist er unbekannt, hilft der Verwendungszweck.
  const named = x => x.named ? x.named + (x.via ? ` (über ${x.via})` : '') : x.shop ? `${x.shop} (über ${x.via})` : x.via ? `${x.via}: ${x.r.note.slice(0, 60)}` : x.t?.who || x.r.who || x.r.note.slice(0, 40);
  const amount = r => html`<span class="num">${signed(r.kind === 'inc' ? r.cents : -r.cents)}</span>`;
  const target = (x, v) => html`${options(catNames(x.r.kind).map(c => ['c:' + c, c]), v, x.t.kind === 'move' || x.t.cat ? undefined : 'Sonstiges, später prüfen')}<option value="new" ${v === 'new' ? new Raw('selected') : ''}>Neue Kategorie …</option><optgroup label="${x.r.kind === 'exp' ? 'Umlegen nach' : 'Umlegen von'}">${options(db.places.filter(p => p.id !== x.place).map(p => ['m:' + p.id, p.name]), v)}</optgroup>`;
  const fresh2 = (e, k, label) => html`<input name="new_${k}" value="${e['new_' + k] ?? ''}" placeholder="${label}" aria-label="${label}" autocomplete="off" style="margin-top:8px" ${e[k] === 'new' ? '' : new Raw('hidden')}>`;
  const pick = (e, k, list, v, empty) => html`<select name="${k}">${options(list, v, empty)}<option value="new" ${v === 'new' ? new Raw('selected') : ''}>Neu anlegen …</option></select>`;
  const extra = (g, e, v) => { const x = g[0]; return html`<details class="extra" ${imp.folds.has(x.id) ? new Raw('open') : ''}><summary data-info>${infoText(e)}</summary>${g.length > 1 ? html`<div class="r s"><span>Gilt für alle ${g.length} Buchungen auf dieser Karte.</span>${imp.joined.has(x.id) ? '' : html`<button type="button" data-act="banksolo" data-id="${x.id}">Einzeln zuordnen</button>`}</div>` : ''}
    <div class="duo"><label>${x.r.kind === 'exp' ? 'Firma oder Person' : 'Von wem'}<input name="bwho" list="bnames" value="${e.bwho ?? (new Set(g.map(y => y.t.who)).size === 1 ? x.t.who : '')}" placeholder="${x.t.who || x.r.who}" autocomplete="off"></label><label>Bemerkung<input name="bnote" value="${e.bnote ?? (g.length === 1 ? B.gist(x.r, x.t.who) : '')}" placeholder="Wofür war das?" autocomplete="off"></label></div>
    <div class="duo ctx" ${v.startsWith('m:') ? new Raw('hidden') : ''}><div><label>Projekt${pick(e, 'proj', listOf('project'), e.proj ?? x.t.proj, 'keins')}</label>${fresh2(e, 'proj', 'Name des neuen Projekts')}</div>${x.r.kind === 'exp' ? html`<div><label>Ausgelegt für${pick(e, 'forWho', listOf('person'), e.forWho ?? x.t.forWho, 'niemanden')}</label>${fresh2(e, 'forWho', 'Name der neuen Person')}</div>` : ''}</div>${g.length === 1 && x.r.cents > 1 ? partsBox(e.parts ?? [], { total: x.r.cents, dir: x.r.kind, place: x.place, cats: catNames(x.r.kind), projects: listOf('project'), persons: listOf('person') }) : ''}${tools(g)}<button type="button" class="done" data-act="bankdone">Fertig</button></details>`; };
  const total = g => signed(g.reduce((s, y) => s + (y.r.kind === 'inc' ? y.r.cents : -y.r.cents), 0)), title = g => { const n = [...new Set(g.map(named))].filter(Boolean); return n.slice(0, 3).join(' + ') + (n.length > 3 ? ` + ${n.length - 3} weitere` : '') || 'Ohne Namen'; };
  const line = g => html`<span>${title(g)}<br><span class="s">${g.length > 1 ? `${g.length} Buchungen` : M.dateDe(g[0].r.date)}${g[0].r.note ? ' · ' + g[0].r.note.slice(0, 80) : ''}</span></span><span class="num">${total(g)}</span>`;
  const near = g => { const w = title(g).toLowerCase(), far = o => (title(o).toLowerCase() === w ? 0 : 1e6) + Math.abs(M.days(o[0].r.date, g[0].r.date)); return joinable(g).sort((a, b) => far(a) - far(b)); };
  const tools = g => { const id = g[0].id, others = joinable(g); return html`<div class="seg tools">${imp.joined.has(id) ? html`<button type="button" data-act="bankunjoin" data-id="${id}">Zusammenfassung aufheben</button>` : ''}${siblings(g).length ? html`<button type="button" data-act="bankrejoin" data-id="${id}">Wieder zusammenfassen</button>` : ''}${others.length ? html`<button type="button" data-act="bankpick" data-id="${id}" aria-expanded="${imp.joining === id}">${imp.joining === id ? 'Abbrechen' : 'Mit anderen zusammenfassen'}</button>` : ''}</div>
    ${imp.joining === id && others.length ? html`<div class="joinbox"><p class="s">Hak an, was dazugehört. Kategorie und Angaben gelten dann für alle, die Buchungen selbst bleiben einzeln erhalten.</p><div class="joinlist">${near(g).map(o => html`<label class="r"><span><input type="checkbox" name="join" value="${o[0].id}" ${tick('join', o[0].id, false)}></span>${line(o)}</label>`)}</div><button type="button" class="main" data-act="bankjoin" data-id="${id}">Zusammenfassen</button></div>` : ''}`; };
  const row = y => html`<label class="r s" style="margin:6px 0"><span><input type="checkbox" name="on" value="${y.id}" ${tick('on', y.id, !y.skip)} style="vertical-align:middle"> ${M.dateDe(y.r.date)}${y.r.date !== y.r.booked ? ` (gebucht ${M.dateDe(y.r.booked)})` : ''}${B.fullNote(y.r) ? ' · ' + B.fullNote(y.r) : ''}</span>${amount(y.r)}</label>`;
  // Lange Karten zeigen erst fünf Buchungen. Der Rest bleibt eingeklappt im Formular und wird mit übernommen.
  const short = (g, id) => g.length < 7 ? g.map(row) : html`${g.slice(0, 5).map(row)}<details class="more" ${sec('mehr:' + id)}><summary><span>Weitere ${g.length - 5} Buchungen anzeigen</span><span>Weniger anzeigen</span></summary>${g.slice(5).map(row)}</details>`;
  const group = g => { const x = g[0], e = editOf(g), v = e.target ?? autoTarget(x), sum = g.reduce((s, y) => s + y.r.cents, 0); return html`<div class="card ${isOk(g) ? 'ok' : ''}" data-row="${x.id}"><details ${imp.folds.has(x.id) ? new Raw('open') : ''}><summary>${title(g)}<span class="s"> · ${g.length > 1 ? `${g.length} Buchungen` : M.dateDe(x.r.date)} · ${place(x.place)} · ${signed(x.r.kind === 'inc' ? sum : -sum)}</span></summary>${short(g, x.id)}</details><div><select name="target" aria-label="Kategorie oder Ziel" style="margin-top:8px">${target(x, v)}</select>${fresh2(e, 'target', 'Name der neuen Kategorie')}<p class="s" data-hint style="margin:0">${hintText(g, e, v)}</p>${g.some(y => y.check) ? html`<button type="button" class="okb" data-act="bankok" ${isOk(g) || !v ? new Raw('hidden') : ''}>Passt so</button><button type="button" class="okb un" data-act="bankunok" ${isOk(g) ? '' : new Raw('hidden')}>Doch noch nicht geprüft</button>` : ''}</div>${extra(g, e, v)}${g.some(y => y.own) ? html`<p class="s">Vermutlich eine Umbuchung zwischen deinen Konten. Stimmt das andere Konto?</p>` : ''}</div>`; };
  const same = x => html`<label class="r" style="margin:0;padding:8px 0;color:inherit"><span><input type="checkbox" name="same" value="${x.id}" ${tick('same', x.id, true)} style="vertical-align:middle"> ${named(x)}<br><span class="s">${M.dateDe(x.r.date)} · passt zu ${x.match.who || x.match.note || 'Umlegung'} vom ${M.dateDe(x.match.date)}${x.match.note && x.match.who ? ` (${x.match.note.slice(0, 60)})` : ''}${B.fullNote(x.r) ? html`<br>Verwendungszweck: ${B.fullNote(x.r)}` : ''}</span></span>${amount(x.r)}</label>`;
  const pair = (x, on) => { const o = x.pair ?? x.maybe, [a, b] = x.r.kind === 'exp' ? [x, o] : [o, x]; return html`<label class="r" style="margin:0;padding:8px 0;color:inherit"><span><input type="checkbox" name="pair" value="${x.id}" ${tick('pair', x.id, on)} style="vertical-align:middle"> ${place(a.place)} → ${place(b.place)}<br><span class="s">${M.dateDe(a.r.booked)}${on ? '' : ` · ${named(a)} / ${named(b)}`}</span></span><span class="num">${euro(x.r.cents)}</span></label>`; };
  // Je Konto zählt der neueste Stand aus den Dateien.
  const ends = {}; for (const l of imp.list) if (l.place && l.file.end && !(ends[l.place]?.date >= l.file.end.date)) ends[l.place] = l.file.end;
  for (const l of imp.depots) if (l.place && !(ends[l.place]?.date > l.date)) ends[l.place] = { cents: l.cents, date: l.date, depot: true };
  imp.ends = ends;
  const last = id => db.counts.filter(c => c.place === id).map(c => c.date).sort().at(-1) ?? '', bad = imp.list.flatMap(l => l.file.bad);
  const names = [...new Set([...db.persons.map(p => p.name), ...db.tx.map(t => t.who)])].filter(Boolean);
  show(html`<form data-form="bank">${head('Bankumsätze übernehmen', true)}<datalist id="bnames">${names.map(n => html`<option value="${n}">`)}</datalist>
  <details class="card" ${sec('konten', !ready || imp.list.some(l => !l.sure))}><summary>Konten (${new Set([...imp.list, ...imp.depots].map(l => l.place || l.name)).size})</summary>${imp.list.map((l, i) => html`<label>${l.name} · ${l.file.rows.length} Umsätze<select data-bplace="${i}">${options(own.map(p => [p.id, p.name]), l.place, 'Bitte wählen')}</select></label>${l.place && !l.sure ? html`<p class="s">Dieses Konto habe ich nur vermutet. Bitte kurz prüfen.${helpLink('Dieses Konto habe ich nur vermutet')}</p>` : ''}`)}${imp.depots.map((l, i) => html`<label>${l.name} · Depotübersicht mit ${l.count} ${l.count === 1 ? 'Wertpapier' : 'Wertpapieren'}<select data-dplace="${i}">${options(db.places.filter(p => p.kind === 'depot').map(p => [p.id, p.name]), l.place, 'Bitte wählen')}</select></label>`)}</details>
  ${imp.errors.length ? html`<div class="card"><h2>Nicht geladen (${imp.errors.length})</h2>${imp.errors.map(e => html`<p><strong>${e.name}</strong><br>${e.text}${helpLink(e.text)}</p>`)}</div>` : ''}${bad.length ? html`<p class="err">${bad.length} Zeilen konnte ich nicht lesen: ${bad.slice(0, 3).join(' | ')}${helpLink('Zeilen konnte ich nicht lesen')}</p>` : ''}
  ${!ready ? html`<p>Wähle bei jeder Datei das Konto aus, dann ordne ich alles zu.</p>` : html`${imp.list.length ? html`<p><strong>${fresh} neu</strong>, ${found.length} schon eingetragen, ${pairs.length} Umbuchungen erkannt${known ? `, ${known} bereits importiert` : ''}</p>` : ''}
  ${unsure.length ? html`<details class="card same" ${sec('gleich')}><summary>Gleicher Betrag, anderer Name (${unsure.length})<br><span class="s" style="font-weight:400">Wird mit deinen vorhandenen Einträgen verbunden. Aufklappen, um es zu prüfen.</span></summary><p class="s">Vermutlich hast du diese Buchungen schon eingetragen. Haken weg, wenn es zwei verschiedene sind.</p>${unsure.map(same)}</details>` : ''}
  ${todo.length || maybe.length ? html`<details class="todo" ${sec('pruefen', true)}><summary data-left="head"></summary><p class="s">Hier fehlt eine Kategorie, der Vorschlag ist unsicher, oder es könnte eine Umbuchung sein. Wähl die Kategorie oder klick auf „Passt so“, dann gilt die Karte als geprüft. Mit „Doch noch nicht geprüft“ nimmst du das zurück.</p>
  ${maybe.length ? html`<details class="card" ${sec('vielleicht', true)}><summary>Vielleicht eine Umbuchung (${maybe.length})</summary><p class="s">Setz den Haken, wenn du das Geld selbst verschoben hast.</p>${maybe.map(x => pair(x, false))}</details>` : ''}
  ${todo.map(group)}</details>` : ''}
  ${pairs.length ? html`<details class="card" ${sec('umbuchungen')}><summary>Umbuchungen zwischen deinen Konten (${pairs.length})</summary>${pairs.map(x => pair(x, true))}</details>` : ''}
  ${sure.length ? html`<details class="card" ${sec('schon')}><summary>Schon eingetragen (${sure.length})</summary>${sure.map(same)}</details>` : ''}
  ${done.length ? html`<details class="card" ${sec('auto')}><summary>Automatisch zugeordnet (${done.flat().length})</summary>${done.map(group)}</details>` : ''}
  ${Object.entries(ends).map(([id, e]) => html`<label class="r"><span>${place(id)}: Stand ${bal(e.cents)} vom ${M.dateDe(e.date)} übernehmen</span><input type="checkbox" name="saldo" value="${id}" ${tick('saldo', id, e.date >= last(id))}></label>`)}`}
  <div class="foot"><div class="err" id="err" role="alert"></div><p class="s" data-left="foot"></p><button class="main" style="width:100%">Übernehmen</button></div></form>`, true); if (ready) leftText();
  dlg.scrollTop = top; sessionStorage.importOpen = '1'; keepImp();
}
async function submitBank() {
  if (![...imp.list, ...imp.depots].every(l => l.place)) return fail('Bitte bei jeder Datei das Konto wählen.');
  const on = n => new Set([...dlg.querySelectorAll(`[name=${n}]:checked`)].map(e => e.value)), same = on('same'), pairOn = on('pair'), ticked = on('on'), saldo = on('saldo');
  // Eine angefangene Neuanlage ohne Namen oder ein Name ohne Bestätigung darf nicht still verschwinden.
  for (const i of dlg.querySelectorAll('[name^=new_]')) if (!i.hidden) { if (i.value.trim()) bankInput(i, true); else { for (let d = i.closest('details'); d; d = d.parentElement.closest('details')) d.open = true; i.focus(); return fail('Bitte gib den Namen ein oder wähle etwas anderes aus.'); } }
  const split = new Map();
  for (const x of imp.groups.flat()) if (hasParts(x) && ticked.has(x.id)) {
    const p = B.readParts(imp.edits.get(x.id).parts, x.r.cents);
    if (p.error) { bankShow(x.id); return fail(p.error); }
    split.set(x.id, p.list.map(q => freshCat(q, () => catNames(x.r.kind), name => imp.fresh.cat[x.r.kind].push(name))));
  }
  const out = new Map(), put = r => out.set(r.id, r), byId = new Map(imp.rows.map(x => [x.id, x])), done = new Set(); let n = 0, m = 0, u = 0;
  const loose = t => put(t.kind !== 'move' && !t.cat ? { ...t, cat: 'Sonstiges', flag: 'Kategorie nach Bankimport prüfen' } : t);
  const remark = (note, ...xs) => [...new Set(xs.map(x => imp.edits.get(x?.id)?.bnote?.trim()).filter(Boolean)), note].filter(Boolean).join(' · ');
  for (const id of pairOn) { const x = byId.get(id), o = x.pair ?? x.maybe, b = B.transfer(x); put({ ...b, note: remark(b.note, x, o) }); done.add(x.id); if (o.id) done.add(o.id); u++; }
  const target = new Map(); for (const g of imp.groups) { const v = dlg.querySelector(`[data-row="${g[0].id}"] [name=target]`).value; for (const x of g) target.set(x.id, v); }
  for (const x of imp.rows) {
    if (x.known || done.has(x.id)) continue;
    if (x.match && same.has(x.id)) { for (const t of x.match.parts ?? [x.match]) put(B.enrich(out.get(t.id) ?? t, x, x.place)); m++; continue; }
    if (!target.has(x.id)) { loose(x.t); n++; continue; }
    if (!ticked.has(x.id)) { if (!x.skip) put({ id: 'skip:' + x.id, type: 'skip' }); continue; }
    if (x.skip) put({ id: 'skip:' + x.id, type: 'skip', deleted: true });
    const v = target.get(x.id), id = v.slice(2), e = imp.edits.get(x.id) ?? {}, who = (e.bwho ?? '').trim(); let t = x.t;
    if (v[0] === 'm') { const other = x.r.kind === 'exp' ? t.to : t.place; if (t.kind !== 'move' || other !== id) { const { plan, ...o } = t; t = { ...o, month: t.date.slice(0, 7), kind: 'move', who: '', cat: '', proj: '', forWho: '', place: x.r.kind === 'exp' ? x.place : id, to: x.r.kind === 'exp' ? id : x.place }; } }
    else if (v && t.kind === 'move') { const { to, plan, ...o } = t; t = { ...o, kind: x.r.kind, who: x.shop || x.via || x.r.who, cat: id, place: x.place }; }
    else if (v && t.cat !== id) t = { ...t, cat: id, month: id === 'Lohn' ? M.monthOfWage(t.date, x.r.note) : t.date.slice(0, 7) };
    t = { ...t, note: remark(t.note, x) };
    if (t.kind !== 'move') {
      if (e.proj !== undefined) t.proj = e.proj; if (e.forWho !== undefined && t.kind === 'exp') t.forWho = e.forWho;
      const raw = B.rawKey(x), renamed = who && who !== x.t.who; if (who) t.who = who;
      if (raw && (renamed || x.named)) t.bank = { [x.place]: { ...t.bank[x.place], raw } };
    }
    const parts = split.get(x.id) ?? [], [first, ...more] = B.splitTx(t, { place: x.place, dir: x.r.kind }, parts.map(p => ({ ...p, who: p.who || t.who || x.shop || x.via || x.r.who, note: [p.note.trim(), x.t.note].filter(Boolean).join(' · ') })), parts.map((p, i) => `${x.id}:${i + 2}`));
    loose(first); more.forEach(loose); n++;
  }
  // Neu angelegte Namen bleiben auch nach "Import rückgängig" bestehen, denn andere Einträge können sie schon nutzen.
  const used = [...out.values()].filter(t => t.type === 'tx'), make = [];
  for (const kind of ['exp', 'inc']) for (const name of imp.fresh.cat[kind]) if (used.some(t => t.kind === kind && t.cat === name)) make.push({ id: uid(), type: 'cat', kind, name });
  for (const [type, k] of [['project', 'proj'], ['person', 'forWho']]) for (const name of imp.fresh[type]) if (!(type === 'person' && db.alias(name)) && used.some(t => t[k] === name)) make.push({ id: uid(), type, name });
  if (make.length) await save(...make);
  for (const id of saldo) { const e = imp.ends[id]; put({ id: `count:${id}:${e.date}`, type: 'count', place: id, cents: e.cents, date: e.date, created: Date.now(), ...(e.depot ? {} : { bank: true }) }); }
  // IBAN merken, damit die nächste Datei sofort zum richtigen Konto findet.
  for (const l of imp.list) { const p = db.places.find(p => p.id === l.place); if (l.file.iban && p.iban !== l.file.iban) put({ ...p, iban: l.file.iban }); }
  const fresh = new Set([...out.values()].filter(t => t.type === 'tx' && t.kind === 'inc' && t.source === 'bank').map(t => t.id));
  let l = 0; track = {};
  try {
    if (out.size) await save(...out.values());
    for (const id of fresh) { const x = M.findMatch(db, db.map.get(id)); if (x?.auto) { await link(x); l++; } }
  } finally {
    const changes = track; track = null; for (const [id, c] of Object.entries(changes)) c.at = recs[id]?.updatedAt;
    if (Object.keys(changes).length) { imports = [...imports, { time: Date.now(), n, m, u, changes }].slice(-10); await S.setMeta('imports', imports); }
  }
  imp = null; await keepImp('done'); dlg.close(); render(); toast(`${n} neu, ${m} verbunden, ${u} Umbuchungen${l ? `, ${l} verrechnet` : ''}`);
}

const undoButton = () => imports.length ? html`<button data-act="undoimport">Letzten Import rückgängig machen</button>` : '';
async function undoImport() {
  const e = imports.at(-1); if (!e) return;
  const added = Object.entries(e.changes).filter(([id, c]) => (!c.before || c.before.deleted) && recs[id]?.type === 'tx' && !recs[id].deleted), touched = added.filter(([id, c]) => recs[id].updatedAt !== c.at).length;
  const when = new Date(e.time).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  if (!await ask(`Import vom ${when} rückgängig machen?\n\n${added.length} importierte Buchungen werden entfernt, deine vorherigen Einträge bekommen ihren alten Stand.${touched ? `\n\nAchtung: ${touched} davon hast du danach bearbeitet. Diese Änderungen und angehängte Belege gehen verloren.` : ''}`, 'Rückgängig machen', true)) return;
  const files = added.flatMap(([id]) => recs[id].files ?? []), list = B.undo(recs, e);
  if (list.length) await save(...list);
  for (const f of files) await S.delFile(f.id);
  imports = imports.slice(0, -1); await S.setMeta('imports', imports); render(); toast(`${added.length} Buchungen entfernt`);
}

// ---------- Abrechnung ----------
async function report(by, name) {
  const list = by === 'proj' ? db.tx.filter(t => t.kind === 'exp' && t.proj === name) : owedTx(name);
  if (!list.length) return toast('Es gibt nichts abzurechnen.');
  list.sort((a, b) => a.date.localeCompare(b.date));
  const cost = t => by === 'proj' ? t.cents : db.rest.get(t.id), urls = [], pdfs = [];
  const figs = [];
  let nr = 0; const num = new Map();
  for (const t of list) for (const f of t.files ?? []) {
    nr++; num.set(t.id, [...(num.get(t.id) ?? []), nr]);
    const blob = await billFile(f); if (!blob) continue;
    if (blob.type.startsWith('image/')) { const u = URL.createObjectURL(blob); urls.push(u); figs.push(html`<figure><p>Beleg ${nr}: ${t.who}, ${M.dateDe(t.date)}, ${euro(t.cents)}</p><img src="${u}" alt=""></figure>`); } else pdfs.push(`Beleg ${nr}: ${f.name}`);
  }
  $('#print').innerHTML = html`<h1>Abrechnung ${name}</h1><p>Erstellt am ${M.dateDe(today())}</p><table><thead><tr><th>Datum</th><th>Laden</th><th>Zweck</th><th>Beleg</th><th class="num">Betrag</th></tr></thead><tbody>${list.map(t => html`<tr><td>${M.dateDe(t.date)}</td><td>${t.who}</td><td>${t.note}</td><td>${(num.get(t.id) ?? []).join(', ') || '–'}</td><td class="num">${euro(cost(t))}</td></tr>`)}<tr><th colspan="4">Summe</th><th class="num">${euro(list.reduce((s, t) => s + cost(t), 0))}</th></tr></tbody></table>${pdfs.length ? html`<p>Als eigene PDF-Datei beilegen: ${pdfs.join('; ')}</p>` : ''}${figs}`;
  await Promise.all([...$('#print').querySelectorAll('img')].map(i => i.decode().catch(() => {})));
  window.addEventListener('afterprint', () => { urls.forEach(u => URL.revokeObjectURL(u)); $('#print').innerHTML = ''; }, { once: true });
  window.print();
}

// ---------- Sicherung und PIN ----------
let lastBackup = 0;
function backupHint() {
  const day = 864e5, now = Date.now(); if (!db.tx.length || now - lastBackup < 30 * day || now - (+localStorage.backupLater || 0) < 7 * day) return '';
  return html`<div class="card"><h2>Zeit für eine Sicherung</h2><p class="s">${lastBackup ? `Die letzte ist ${Math.floor((now - lastBackup) / day)} Tage alt.` : 'Auf diesem Gerät ist noch keine Sicherung vermerkt.'} Geht das Gerät kaputt, holst du damit alles zurück.</p><div class="seg"><button data-act="backup">Sicherung speichern</button><button data-act="later">In einer Woche</button></div></div>`;
}
// Die PIN liegt als Prüfwert auch bei den Einträgen, damit sie auf allen verbundenen Geräten gleich ist.
const samePin = r => pinSet && r.hash === pinSet.hash;
async function applyPin() {
  const r = recs.pin; if (!r || await S.getMeta('pinForgot')) return;
  if (r.deleted) { if (pinSet) { pinSet = null; await S.setMeta('pin', null); await fingerOff(); toast('Die PIN wurde auf einem anderen Gerät entfernt.'); } return; }
  if (samePin(r)) return;
  pinSet = { salt: C.unb64(r.salt), hash: r.hash, len: r.len }; await S.setMeta('pin', pinSet); toast('Die PIN von deinem anderen Gerät gilt jetzt auch hier.');
}
const sharePin = () => save({ id: 'pin', type: 'pin', salt: C.b64(pinSet.salt), hash: pinSet.hash, len: pinSet.len });
let pinSet = null, restoreBox = null, code = '';
async function download(name, blob) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function backupForm() {
  // Ein Code für alle Sicherungen: schon beim ersten Anzeigen merken.
  code = await S.getMeta('code'); if (!code) { code = C.newCode(); await S.setMeta('code', code); }
  show(html`<form data-form="backup">${head('Sicherung speichern')}<p>Dein Code gilt für alle Sicherungen von diesem Gerät, du speicherst ihn also nur einmal. Bewahre ihn getrennt von der Datei auf. Ohne ihn lässt sie sich nicht öffnen.</p>${codeBox(code)}<div class="err" id="err" role="alert"></div><button class="main" style="width:100%">Code ist notiert, Datei speichern</button></form>`);
}
async function submitBackup() {
  const files = {};
  for (const t of db.tx) for (const f of t.files ?? []) { const b = await billFile(f); if (b) files[f.id] = { type: b.type, data: C.b64(new Uint8Array(await b.arrayBuffer())) }; }
  await download(`finanzen-${today()}.sicherung`, new Blob([await C.encrypt({ records: Object.fromEntries(Object.entries(recs).filter(([id]) => id !== 'pin')), files }, code)]));
  lastBackup = Date.now(); await S.setMeta('lastBackup', lastBackup); dlg.close(); render(); toast('Sicherung erstellt');
}
async function loadFile(file) {
  let box; try { box = JSON.parse(await file.text()); } catch { return problem('Datei nicht geladen', [{ name: file.name, text: 'Das ist keine Sicherung dieser App.' }]); }
  if (box.format === 'finanzen-start') return takeOver(box);
  if (box.format !== 'finanzen-sicherung') return problem('Datei nicht geladen', [{ name: file.name, text: 'Das ist keine Sicherung dieser App.' }]);
  restoreBox = box;
  show(html`<form data-form="restore">${head('Sicherung laden')}<label>Code<input name="code" autocomplete="off" autocapitalize="characters"></label><div class="err" id="err" role="alert"></div><button class="main" style="width:100%">Laden</button></form>`);
}
async function submitRestore() {
  let data; try { data = await C.decrypt(restoreBox, val('code')); } catch { return fail('Der Code passt nicht zu dieser Datei.'); }
  for (const [id, f] of Object.entries(data.files)) await S.putFile(id, new Blob([C.unb64(f.data)], { type: f.type }));
  // Auf einem neuen Gerät gilt der bisherige Code weiter.
  if (!await S.getMeta('code')) await S.setMeta('code', C.clean(val('code')).match(/.{4}/g).join('-'));
  dlg.close(); await takeOver(data);
}
async function takeOver(data) {
  recs = await S.saveRecords(data.records); db = M.build(recs); channel?.postMessage('neu');
  enter(); toast(`${db.tx.length} Einträge geladen`);
}
function pinForm() { show(html`<form data-form="pin">${head('PIN festlegen')}<label>PIN mit 4 bis 8 Ziffern<input name="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8"></label><label>PIN wiederholen<input name="pin2" type="password" inputmode="numeric" autocomplete="off" maxlength="8"></label><p class="s">Die PIN ist eine Bildschirmsperre. Vergisst du sie, musst du die App zurücksetzen und danach neu mit GitHub verbinden oder eine Sicherung laden.</p><div class="err" id="err" role="alert"></div><button class="main" style="width:100%">Speichern</button></form>`); }
async function submitPin() {
  const p = val('pin'); if (!/^\d{4,8}$/.test(p)) return fail('Bitte 4 bis 8 Ziffern eingeben.');
  if (p !== val('pin2')) return fail('Die beiden PINs sind verschieden.');
  pinSet = { ...await C.hashPin(p), len: p.length }; await S.setMeta('pin', pinSet); await S.setMeta('pinForgot', undefined); await sharePin(); dlg.close(); render(); toast('PIN gespeichert');
}
// Entsperren über das Handy selbst (Fingerabdruck oder dessen Bildschirmsperre). Der Schlüssel bleibt im Gerät, die App erfährt nur, ob es gepasst hat.
let finger = null, fingerOk = false, asking = null, askAgain = false;
const rnd = n => crypto.getRandomValues(new Uint8Array(n));
async function fingerOff() { asking?.abort(); finger = null; await S.setMeta('finger', undefined); }
const canFinger = async () => { try { return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; } };
async function fingerOn() {
  if (!window.PublicKeyCredential || !navigator.credentials) return problem('Fingerabdruck nicht eingerichtet', [{ name: 'Fingerabdruck', text: 'Dieser Browser kann das nicht. Installiere die App am besten über Chrome.' }]);
  let c; try {
    c = await navigator.credentials.create({ publicKey: { challenge: rnd(32), rp: { name: 'Finanzen' }, user: { id: rnd(16), name: 'Finanzen', displayName: 'Finanzen' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }, timeout: 60000 } });
  } catch (e) {
    console.error(e);
    return problem('Fingerabdruck nicht eingerichtet', [{ name: 'Fingerabdruck', text: `${e.name === 'NotAllowedError' ? 'Die Abfrage wurde abgebrochen oder vom Handy abgelehnt.' : 'Das Handy oder der Browser lässt es nicht zu.'} Deine PIN gilt weiter. Technischer Grund: ${e.name}, ${e.message} (Gerät meldet ${await canFinger() ? 'bereit' : 'nicht bereit'})` }]);
  }
  finger = new Uint8Array(c.rawId); await S.setMeta('finger', finger); render(); toast('Fingerabdruck eingeschaltet');
}
async function askFinger() {
  if (!finger || asking || unlocked) return;
  const a = asking = new AbortController(), t = performance.now(); askAgain = false;
  try {
    const c = await navigator.credentials.get({ signal: a.signal, publicKey: { challenge: rnd(32), allowCredentials: [{ type: 'public-key', id: finger, transports: ['internal'] }], userVerification: 'required', timeout: 60000 } });
    asking = null;
    // Bit 4: Das Gerät hat die Person wirklich geprüft.
    if (!unlocked && finger && new Uint8Array(c.response.authenticatorData)[32] & 4) { tries = 0; enter(); }
  } catch (e) {
    if (asking === a) asking = null;
    // Sofort abgelehnt heißt: Das Handy will erst ein Tippen.
    if (!a.signal.aborted) askAgain = performance.now() - t < 500;
  }
}
let resume = false, newer = false;
function useNewer() { if (newer && !asking && !dlg.open && !askDlg.open && !draftDue && !busy && (unlocked ? document.hidden : !view.querySelector('[name=unlock]')?.value)) location.reload(); }
// Zahlentastatur öffnen. Frisch gestartet erlauben Handys das erst nach einem Tippen, deshalb genügt eines irgendwo auf dem Sperrbildschirm.
function keyboard() { const i = view.querySelector('[name=unlock]'); if (!i || i.disabled) return; if (document.activeElement === i && navigator.userActivation?.isActive) i.blur(); i.focus(); try { navigator.virtualKeyboard?.show(); } catch { /* dann eben erst nach dem Tippen */ } }
addEventListener('click', e => { if (!unlocked && !e.target.closest('button,a,input,dialog') && view.querySelector('[name=unlock]')) { if (finger && askAgain) askFinger(); else keyboard(); } });
// Ist die Länge der PIN bekannt, öffnet die letzte Ziffer die App.
const autoUnlock = i => { if (i.value) $('#err').textContent = ''; if (pinSet?.len && i.value.length === pinSet.len) i.form.requestSubmit(); };
async function unlockDone(i) {
  tries = 0; if (pinSet && pinSet.len !== i.value.length) { pinSet = { ...pinSet, len: i.value.length }; await S.setMeta('pin', pinSet); }
  enter();
}
function lock() {
  if (newer) return location.reload();
  resume = !!imp && dlg.open && !!dlg.querySelector('[data-form=bank]');
  unlocked = false; showHome = false; answered(false); if (helpDlg.open) helpDlg.close(); if (dlg.open) dlg.close(); nav.hidden = true;
  view.innerHTML = html`<form class="lock" data-form="unlock"><h1>Finanzen</h1><input name="unlock" type="password" inputmode="numeric" autocomplete="off" maxlength="8" aria-label="PIN" placeholder="PIN" autofocus><div class="err" id="err" role="alert"></div><button class="main" style="width:100%">Öffnen</button>${finger && html`<button type="button" style="width:100%;margin-top:10px" data-act="finger">Mit Fingerabdruck öffnen</button>`}<button type="button" class="ghost" data-act="forgot">PIN vergessen</button></form>`;
  if (!finger) return keyboard();
  if (document.hasFocus()) askFinger(); else addEventListener('focus', () => askFinger(), { once: true });
}
async function forgot() {
  if (!await ask('Wirklich zurücksetzen?\n\nAlle Einträge und Belege auf diesem Gerät werden gelöscht. Ohne Sicherung sind sie verloren.', 'Alles löschen', true)) return;
  await S.wipe(); await S.setMeta('pinForgot', true); location.reload();
}
let tries = 0;
async function submitUnlock() {
  const i = view.querySelector('input'), ok = async () => (await C.hashPin(i.value, pinSet.salt)).hash === pinSet.hash;
  if (await ok()) return unlockDone(i);
  // Vielleicht wurde die PIN auf einem anderen Gerät geändert.
  if (cloud.on && navigator.onLine) {
    fail('Einen Moment …'); const old = pinSet;
    await Promise.race([O.sync(), new Promise(r => setTimeout(r, 8000))]).catch(() => {}); recs = await S.loadRecords(); db = M.build(recs); await applyPin();
    if (!pinSet) { tries = 0; return enter(); }
    if (pinSet !== old) { if (await ok()) return unlockDone(i); if (pinSet.len > i.value.length) return fail('Deine PIN ist jetzt länger. Gib die restlichen Ziffern ein.'); }
  }
  i.value = ''; fail('Die PIN stimmt nicht.');
  if (++tries >= 5) { i.disabled = true; fail('Zu viele Versuche. Warte 30 Sekunden.'); setTimeout(() => { i.disabled = false; fail(''); i.focus(); }, 30000); }
}
function enter() {
  unlocked = true; asking?.abort(); asking = null;
  if (!db.cats.length) { nav.hidden = true; view.innerHTML = html`<div class="lock"><h1>Finanzen</h1><p class="s">Lade deine Startdatei oder eine Sicherung.</p><div class="seg" style="justify-content:center"><button class="main" data-act="restore">Datei laden</button><button data-act="ghin">Mit GitHub verbinden</button><button data-act="empty">Leer starten</button></div></div>`; syncSoon(0); return; }
  render(); syncSoon(0); if (resume) { resume = false; if (imp) bankView(); } if (new URLSearchParams(location.search).has('neu')) { history.replaceState(history.state, '', './'); txForm(); }
  if (new URLSearchParams(location.search).has('geteilt')) { history.replaceState(history.state, '', './'); takeShared().catch(oops); }
}
async function startEmpty() {
  const mk = (type, kind, names) => names.map((name, i) => ({ id: `${type}:${kind}:${name}`, type, kind, name, order: i }));
  await save(...mk('cat', 'exp', ['Essen', 'Wohnen', 'Auto', 'Kleidung', 'Freizeit', 'Gesundheit', 'Geschenke', 'Sonstiges']), ...mk('cat', 'inc', ['Lohn', 'Erstattung', 'Geschenk', 'Sonstiges']), ...mk('place', 'giro', ['Konto']), ...mk('place', 'cash', ['Geldbeutel']), ...mk('place', 'home', ['Zuhause']));
  enter();
}

// ---------- Ereignisse ----------
const go = (p, f) => visit(() => { page = p; detail = null; limit = 60; if (f) filter = f; });
const ACT = {
  go: d => go(d.page, d.page === 'list' ? { q: '', cat: '', month: '' } : null), month: d => { month = M.addMonth(month, +d.n); render(); }, new: () => txForm(), tx: d => txDetail(d.id), edittx: d => txForm(db.map.get(d.id)),
  hide: d => { const p = db.places.find(x => x.id === d.id); setHidden([p], !isHidden(p)); [...view.querySelectorAll('[data-act=hide]')].find(b => b.dataset.id === d.id)?.focus(); }, hideall: () => { setHidden(db.places, !allHidden(db.places)); view.querySelector('[data-act=hideall]')?.focus(); }, cat: d => go('list', { q: '', cat: d.cat, month }), more: () => { limit += 100; render(); },
  detail: d => visit(() => { detail = d.id; }), back: () => visit(() => { detail = null; }), counts: countForm, forgot,
  copycode: async (d, el) => {
    const span = el.parentElement.querySelector('span');
    try { await navigator.clipboard.writeText(span.textContent); el.innerHTML = 'Kopiert'; setTimeout(() => el.innerHTML = html`${icon('copy')}Kopieren`, 2500); }
    catch { getSelection().selectAllChildren(span); el.innerHTML = 'Markiert, Strg+C'; }
  }, undoimport: undoImport,
  onlyopen: () => { filter.open = !filter.open; limit = 60; render(); }, lent: () => go('list', { q: '', cat: '', month, open: true }), showopen: () => go('list', { q: '', cat: '', month: '', open: true }),
  ghin: keyForm, draftpick: async d => { draftPick = d.v; await syncNow(); }, syncnow: async () => { misses = 0; toast('Abgleich läuft …'); await syncNow(); toast(cloud.state === 'ok' ? 'Abgeglichen' : cloud.state === 'offline' ? cloud.text : 'Der Abgleich hat nicht geklappt.'); }, showcode: async () => { const c = await S.getMeta('code'); c ? codeInfo(c) : codeForm('Auf diesem Gerät ist noch kein Code gespeichert.'); }, codein: () => codeForm(cloud.text),
  msout: async () => { if (!await ask('Verbindung auf diesem Gerät trennen?\n\nDie Daten bleiben hier und bei GitHub erhalten. Den Zugangsschlüssel löschst du bei Bedarf bei GitHub.', 'Trennen')) return; await O.disconnect(); cloud = { on: false, state: '', text: '' }; render(); }, bankmore: () => imp && bankView(), bankok: (d, b) => { const el = b.closest('[data-row]'); setOk(el, true); keepImp(); el.querySelector('[data-act=bankunok]').focus({ preventScroll: true }); },
  bankunok: (d, b) => { const el = b.closest('[data-row]'); setOk(el, false); keepImp(); el.querySelector('[data-act=bankok]:not([hidden]),[name=target]').focus({ preventScroll: true }); },
  bankdone: (d, b) => { const el = b.closest('[data-row]'); if (el.querySelector('[name=target]').value && el.querySelector('[name=target]').value !== 'new') setOk(el, true); fold(el, false); keepImp(); el.scrollIntoView({ block: 'nearest' }); el.querySelector('summary').focus({ preventScroll: true }); }, bankdrop: dropImp, banksolo: d => { for (const x of cardOf(d.id)) { imp.solo.add(x.id); if (imp.before.has(x.id)) { const e = imp.before.get(x.id); e ? imp.edits.set(x.id, e) : imp.edits.delete(x.id); imp.before.delete(x.id); } } bankShow(d.id); }, partadd: (d, b) => partAdd(b), partdel: (d, b) => partDel(b), split: d => splitForm(d.id), unsplit: d => unsplit(d.id), help: () => helpView(), helpfor: d => helpView(helpFor(d.msg)), helpall: () => helpList(''), helpclose: () => helpDlg.close(), bankrejoin: d => bankRejoin(d.id), bankjoin: d => bankJoin(d.id), bankunjoin: d => bankUnjoin(d.id), bankpick: d => { dropJoinTicks(); imp.joining = imp.joining === d.id ? '' : d.id; bankShow(d.id); }, bank: () => pickFile(false, loadBanks, '.csv,.txt,text/csv', true), edit: d => editForm(d.type, d.id), deledit: deleteEdit, close: () => dlg.close(),
  report: d => report(d.by, d.id), backup: backupForm, restore: () => pickFile(false, loadFile, '.json,.sicherung'), empty: startEmpty, pin: pinForm,
  reload: () => location.reload(), fingeron: fingerOn, fingeroff: async () => { await fingerOff(); render(); toast('Fingerabdruck ausgeschaltet'); }, finger: () => askFinger(),
  pinoff: async () => { if (!await ask(`PIN wirklich entfernen?\n\nDann kann jeder an ${cloud.on ? 'deinen verbundenen Geräten' : 'diesem Gerät'} deine Finanzen sehen.`, 'PIN entfernen', true)) return; pinSet = null; await S.setMeta('pin', null); await fingerOff(); await remove({ id: 'pin', type: 'pin' }); render(); },
  look: d => { localStorage[d.k] = d.v; theme(); render(); $(`[data-act=look][data-k=${d.k}][data-v=${d.v}]`)?.focus(); },
  linkyes: async () => { const m = suggestions()[0]; if (m) await link(m); render(); toast('Verrechnet'); }, linkno: async () => { const m = suggestions()[0]; if (m) await link(m, 'nein'); render(); },
  unlink: async d => { await save({ ...recs[d.id], status: 'nein' }); render(); txDetail(d.tx); },
  match: d => matchForm(d.id ?? '', d.person ?? ''), matchall: d => { const l = openOf(d.name), on = l.some(t => !pair.picks.has(t.id)); for (const t of l) pair.picks[on ? 'add' : 'delete'](t.id); drawMatch(); },
  unlinkall: async d => { const l = db.links.filter(l => l.exp === d.id || l.inc === d.id); if (!await ask(`${l.length} Verrechnungen lösen?\n\nDie Einträge selbst bleiben erhalten.`, 'Lösen')) return; await save(...l.map(x => ({ ...recs[x.id], status: 'nein' }))); render(); txDetail(d.id); },
  settle: async d => { const t = db.map.get(d.id); await save({ ...t, settled: !t.settled }); render(); txDetail(d.id); },
  deltx: async d => { const t = db.map.get(d.id); if (!await ask(`Eintrag löschen?\n\n${t.kind === 'move' ? 'Umgelegt' : t.who || 'Ohne Namen'}, ${euro(t.cents)} vom ${M.dateDe(t.date)}${t.files?.length ? `\n\n${t.files.length > 1 ? 'Die Belege werden' : 'Der Beleg wird'} mit gelöscht.` : ''}`, 'Löschen', true)) return; await remove(t); for (const f of t.files ?? []) await S.delFile(f.id); dlg.close(); render(); toast('Gelöscht'); },
  budgets: budgetForm, keeps: keepForm, budcat: d => go('list', { q: '', cat: d.cat, month: d.month }),
  recadd: d => { const r = M.findRecurring(db, today()).find(x => x.id === d.id); if (r) { const { id, n, ...pre } = r; editForm('contract', null, pre); } }, recno: async d => { await save({ id: d.id, type: 'norec' }); render(); },
  newprice: async d => { await save({ ...recs[d.id], cents: +d.cents }); render(); toast('Betrag übernommen'); },
  txcontract: d => { const t = db.map.get(d.id); let k = 1; while (M.addMonths(t.date, k) < today()) k++; editForm('contract', null, { name: t.who, who: t.who, cents: t.cents, every: 1, first: M.addMonths(t.date, k), cat: t.cat, place: t.place }); },
  planrun: async d => { const p = recs[d.id], t = today(); await save({ id: uid(), type: 'tx', kind: 'move', cents: p.monthly, date: t, month: t.slice(0, 7), who: '', note: p.name, cat: '', place: p.from, to: p.to, plan: p.id, proj: '', created: Date.now() }); render(); toast('Sparplan gebucht'); },
  quick: d => { const w = dlg.querySelector('[name=who]'); w.value = d.who; autofill(); const c = dlg.querySelector('[name=cat]'); if ([...c.options].some(o => o.value === d.cat)) { c.value = d.cat; form.touched.add('cat'); } dlg.querySelectorAll('[data-group=place] button').forEach((b, i, all) => { if ([...all].some(x => x.dataset.v === d.place)) b.setAttribute('aria-pressed', b.dataset.v === d.place); }); if (!val('cents')) dlg.querySelector('.amount').focus(); },
  again: d => { const { kind, cents, who, note, cat, place, to, proj, forWho } = db.map.get(d.id); txForm({ id: uid(), type: 'tx', kind, cents, date: today(), who: who ?? '', note: note ?? '', cat: cat ?? '', place, ...(to ? { to } : {}), proj: proj ?? '', forWho: forWho ?? '' }, true); },
  later: () => { localStorage.backupLater = Date.now(); render(); },
  seg: (d, el) => {
    if (el.parentElement.dataset.group === 'kind') { const t = keep(); t.kind = d.v; t.cat = ''; form.touched.delete('cat'); el.parentElement.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b === el)); fields(t); if (t.kind !== 'move') autofill(); return; }
    el.parentElement.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b === el));
  },
  file: d => pickFile(!!d.cam, addFile), unfile: d => { form.files = form.files.filter(f => f.id !== d.id); drawFiles(); },
  openfile: async d => { const b = await billFile(db.tx.flatMap(t => t.files ?? []).find(f => f.id === d.id)); if (!b) return toast('Der Beleg ist gerade nicht erreichbar.'); download(d.name, b); },
};
const FORMS = { keeps: submitKeeps, match: submitMatch, split: submitSplit, code: submitCode, ghkey: submitKey, bank: submitBank, tx: submitTx, edit: submitEdit, count: submitCount, budgets: submitBudgets, backup: submitBackup, restore: submitRestore, pin: submitPin, unlock: submitUnlock };
const oops = e => { console.error(e); toast('Das hat nicht geklappt. Bitte noch einmal versuchen.'); };
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) Promise.resolve().then(() => ACT[b.dataset.act](b.dataset, b)).catch(oops); });
// Enter in einem Textfeld bestätigt nur das Feld und startet nicht den ganzen Import.
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-form=bank] input:not([type=checkbox])')) { e.preventDefault(); e.target.blur(); } });
let busy = false;
document.addEventListener('submit', async e => { e.preventDefault(); if (busy) return; busy = true; try { await FORMS[e.target.dataset.form](); } catch (x) { oops(x); } finally { busy = false; } });
document.addEventListener('change', e => {
  if (splitting && e.target.closest('[data-part]')) return partInput(e.target);
  const n = e.target.name;
  if (form && ['cat', 'proj', 'forWho'].includes(n)) { form.touched.add(n); $('#wage')?.toggleAttribute('hidden', val('cat') !== 'Lohn'); }
  if (form && (n === 'who' || n === 'note')) autofill();
  if (form?.isNew && n === 'date' && dlg.querySelector('[name=month]') && e.target.value) dlg.querySelector('[name=month]').value = wageMonth(e.target.value);
  if (imp && !e.target.dataset.bplace && e.target.closest('[data-form=bank]')) bankInput(e.target, true), keepImp();
  if (e.target.dataset.dplace) { imp.depots[e.target.dataset.dplace].place = e.target.value; bankView(); }
  if (e.target.dataset.bplace) { Object.assign(imp.list[e.target.dataset.bplace], { place: e.target.value, sure: true }); bankView(); }
  if (e.target.id === 'fcat') { filter.cat = e.target.value; render(); } if (e.target.id === 'fmonth') { filter.month = e.target.value; render(); }
});
document.addEventListener('input', e => { if (e.target.name === 'unlock') return autoUnlock(e.target); if (e.target.id === 'helpq') return helpList(e.target.value); if (splitting && e.target.closest('[data-part]')) return partInput(e.target); if (imp && e.target.closest('[data-form=bank]') && e.target.matches('input:not([type=checkbox])')) bankInput(e.target, false), keepImp(); if (e.target.id === 'q') { filter.q = e.target.value; const p = e.target.selectionStart; render(); const q = $('#q'); q.focus(); q.setSelectionRange(p, p); } });
document.addEventListener('toggle', e => { if (imp && e.target.isConnected) { if (e.target.matches?.('.card[data-row] > details')) fold(e.target.parentElement, e.target.open); else if (e.target.dataset?.sec) imp.secs.set(e.target.dataset.sec, e.target.open); } const k = e.target.dataset?.card; if (k) openCards[e.target.open ? 'add' : 'delete'](k); }, true);
function closed() {
  if (form) for (const id of form.added) S.delFile(id);
  form = null; editing = null; splitting = null; if (!dlg.open) delete sessionStorage.importOpen; if (imp && unlocked) render(); // zeigt "Import fortsetzen"
  if (draftDue) syncSoon(1000);
  if (history.state?.dlg && !selfBack) { selfBack = true; history.back(); }
}
// Sofort aufräumen, denn das close-Ereignis kommt verspätet. Es bleibt für die Escape-Taste nötig.
dlg.close = () => { HTMLDialogElement.prototype.close.call(dlg); closed(); };
dlg.addEventListener('close', () => { if (!dlg.open) closed(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { hiddenAt = Date.now(); if (draftDue) syncSoon(0); } else if (pinSet && unlocked && Date.now() - hiddenAt > 3e5) lock(); else if (Date.now() - hiddenAt > 3e4) syncSoon(0); });
addEventListener('online', () => syncSoon(0));
wide.addEventListener('change', () => { if (!dlg.open) render(); });
const theme = () => { for (const k of Object.keys(LOOK)) { const v = localStorage[k]; if (v && !['auto', 'blue', 'm'].includes(v)) document.documentElement.dataset[k] = v; else delete document.documentElement.dataset[k]; } };
addEventListener('storage', e => { if (e.key in LOOK || e.key === 'hidden') { theme(); if (unlocked && !dlg.open) render(); } });

theme();
recs = await S.loadRecords(); db = M.build(recs); pinSet = await S.getMeta('pin'); finger = await S.getMeta('finger') ?? null; imports = await S.getMeta('imports') ?? []; lastBackup = await S.getMeta('lastBackup') ?? 0;
restore(history.state); if (history.state?.dlg) history.replaceState(snap(), '');
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) {
  const reg = navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(console.error);
  // War die App noch offen, beim Zurückkehren nach einer neuen Version sehen. Neu geladen wird nur, wenn es niemanden stört.
  navigator.serviceWorker.addEventListener('controllerchange', async () => {
    if (!(await caches.keys()).some(x => +x.split('finanzen-')[1] > VERSION)) return;
    newer = true; useNewer(); if (unlocked) toast('Neue Version da. Sie gilt beim nächsten Öffnen.');
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) useNewer(); else reg.then(r => r?.update()).catch(() => {}); });
}
// Über die reine Adresse 127.0.0.1 am PC erlauben Browser das nicht.
fingerOk = !/^[\d.]+$/.test(location.hostname) && (matchMedia('(pointer: coarse)').matches || await canFinger());
cloud.on = await O.connected();
const kept = await S.getMeta('import'), again = !!sessionStorage.importOpen;
useImp(kept); if (imp && !impId) await keepImp();
if (pinSet) { lock(); resume = again && !!imp; } else { resume = again && !!imp; enter(); }
