/* Comeback OS · The Whole Journey
   Offline-first. Data lives in IndexedDB "comeback" / store "kv" under keys starting with "journey.".
   Existing keys in that store are never touched. */
'use strict';
const P = window.PLAN;
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DAY = 86400000;
const iso = d => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 10); };
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fmt = d => `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`;
const fmtS = d => `${WD[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`;
const todayISO = () => iso(new Date());

/* ---------------- storage (IndexedDB comeback/kv, localStorage fallback) ---------------- */
const DB = {
  db: null,
  open() {
    return new Promise(res => {
      if (!('indexedDB' in window)) return res(null);
      const r = indexedDB.open('comeback');
      r.onsuccess = () => {
        const db = r.result;
        if (db.objectStoreNames.contains('kv')) { this.db = db; return res(db); }
        const v = db.version + 1; db.close();
        const r2 = indexedDB.open('comeback', v);
        r2.onupgradeneeded = () => r2.result.createObjectStore('kv');
        r2.onsuccess = () => { this.db = r2.result; res(this.db); };
        r2.onerror = () => res(null);
      };
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('kv')) r.result.createObjectStore('kv'); };
      r.onerror = () => res(null);
    });
  },
  get(k) {
    if (!this.db) return Promise.resolve(JSON.parse(localStorage.getItem(k) || 'null'));
    return new Promise(res => { const t = this.db.transaction('kv').objectStore('kv').get(k); t.onsuccess = () => res(t.result ?? null); t.onerror = () => res(null); });
  },
  set(k, v) {
    if (!this.db) { localStorage.setItem(k, JSON.stringify(v)); return Promise.resolve(); }
    return new Promise(res => { const tx = this.db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = res; tx.onerror = res; });
  },
  all() {
    if (!this.db) { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = JSON.parse(localStorage.getItem(k)); } return Promise.resolve(o); }
    return new Promise(res => {
      const o = {}; const st = this.db.transaction('kv').objectStore('kv'); const c = st.openCursor();
      c.onsuccess = () => { const cur = c.result; if (cur) { o[cur.key] = cur.value; cur.continue(); } else res(o); };
      c.onerror = () => res(o);
    });
  }
};
const KEY = 'journey.state';
let S = null;
const blank = () => ({ v: 1, done: {}, missed: [], tests: {}, reviews: {}, apps: [], trades: [], checks: {}, projects: {}, settings: { balance: 1000, name: 'Fardin' }, focus: [], focusLive: null, created: todayISO() });
let saveT = null;
function save() { clearTimeout(saveT); saveT = setTimeout(() => DB.set(KEY, S), 150); }

/* ---------------- calendar & schedule ---------------- */
const START = parse(P.cal.start), ANCHOR = parse(P.cal.anchor);
const EID = P.cal.eid.map(([n, a, b]) => [n, parse(a), parse(b)]);
const weekOf = d => d < ANCHOR ? 1 : Math.floor((d - ANCHOR) / DAY / 7 + 1e-9) + 2;
function dayType(d) {
  for (const [n, a, b] of EID) if (d >= a && d <= b) return n;
  if (d.getDay() === 5) return 'Rest';
  if (d >= ANCHOR && weekOf(d) % P.cal.bufferEvery === 0) return 'Catch-up';
  return 'Study';
}
let SCHED = { byDate: {}, dateOf: [], end: null };
function schedule() {
  const missed = new Set(S.missed);
  const byDate = {}, dateOf = [];
  let d = new Date(START), i = 0, guard = 0;
  while (i < P.seq.length && guard < 6000) {
    const k = iso(d);
    if (dayType(d) === 'Study' && !missed.has(k)) { byDate[k] = i; dateOf[i] = new Date(d); i++; }
    d = addDays(d, 1); guard++;
  }
  SCHED = { byDate, dateOf, end: dateOf[dateOf.length - 1] };
  // book-day finish dates (for revision)
  SCHED.bdDate = {};
  for (let n = 1; n <= P.cal.doneUpto; n++) SCHED.bdDate[n] = addDays(START, -(P.cal.doneUpto + 1 - n));
  P.seq.forEach((it, j) => { if (it.bd && !(it.bd in SCHED.bdDate)) SCHED.bdDate[it.bd] = dateOf[j]; });
  SCHED.byBdDate = {};
  for (const [n, dd] of Object.entries(SCHED.bdDate)) (SCHED.byBdDate[iso(dd)] ||= []).push(+n);
  // milestones
  const lastIdx = f => { let r = -1; P.seq.forEach((it, j) => { if (f(it)) r = j; }); return r; };
  const m = {};
  m.cp1 = dateOf[lastIdx(it => it.p === 2)];
  m.cp2 = dateOf[lastIdx(it => it.p === 3)];
  m.cp3 = dateOf[lastIdx(it => it.p)];
  m.dsa = dateOf[lastIdx(it => it.dv)];
  m.money = dateOf[lastIdx(it => it.tv === 5)];
  m.end = SCHED.end;
  SCHED.m = m;
}
function reviewFor(d) {
  const out = [];
  for (const [lag, tag] of [[1, 'Yesterday'], [7, 'Last week'], [30, 'Last month']]) {
    for (let b = 0; b < 6; b++) {
      const ns = SCHED.byBdDate[iso(addDays(d, -lag - b))];
      if (ns) { out.push([tag, ns[0]]); break; }
    }
  }
  return out;
}
const bookOf = n => [26, 44, 64, 86, 108, 130, 152].findIndex(h => n <= h) + 1;
const PYDAYS = {}; P.books.filter(b => b.track === 'py' && b.n <= 7).forEach(b => b.days.forEach(x => PYDAYS[x.n] = x.t));

/* ---------------- done state helpers ---------------- */
const SLOTS = [['a', 'Python · Slot 1', '2.5 h', 'var(--py)'], ['b', 'Python · Slot 2', '1.5 h', 'var(--py)'], ['d', 'DSA', '', 'var(--ds)'], ['t', 'Trading', '', 'var(--tr)']];
const isDone = (i, s) => !!(S.done[i] && S.done[i][s]);
function slotsOf(it) { return SLOTS.filter(([k]) => (k === 'a' || k === 'b') ? it[k] : k === 'd' ? it.d : it.t); }
function itemPct(i) { const it = P.seq[i]; const s = slotsOf(it); if (!s.length) return 0; return s.filter(([k]) => isDone(i, k)).length / s.length; }
function toggle(i, s) { S.done[i] ||= {}; S.done[i][s] = !S.done[i][s]; S.done[i].at = todayISO(); save(); }
function trackPct(f, slot) {
  let tot = 0, dn = 0;
  P.seq.forEach((it, i) => { if (f(it)) { tot++; if (isDone(i, slot)) dn++; } });
  return tot ? dn / tot : 0;
}
function streak() {
  let n = 0; let d = new Date(); d = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  for (let g = 0; g < 900; g++) {
    const k = iso(d), i = SCHED.byDate[k];
    if (i !== undefined) { if (itemPct(i) > 0 || (S.done[i] && S.done[i].m)) n++; else if (k !== todayISO()) break; }
    d = addDays(d, -1);
    if (d < START) break;
  }
  return n;
}

/* ---------------- UI helpers ---------------- */
const view = $('#view');
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add('hidden'), 2200); }
function sheet(html) { const sh = $('#sheet'); sh.innerHTML = `<div>${html}</div>`; sh.classList.remove('hidden'); sh.onclick = e => { if (e.target === sh) closeSheet(); }; }
function closeSheet() { $('#sheet').classList.add('hidden'); }
function table(head, rows) { return `<div class="tablewrap"><table><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table></div>`; }
function bar(p, c) { return `<div class="bar" style="--c:${c}"><i style="width:${Math.round(p * 100)}%"></i></div>`; }
const trackColor = { py: 'var(--py)', dsa: 'var(--ds)', tr: 'var(--tr)' };

/* ---------------- TODAY ---------------- */
let cursor = todayISO();
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
const IC = {
  spark: '<svg viewBox="0 0 24 24"><path d="M4 18l5-6 4 3 7-9"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="13" rx="3"/><path d="M8 9.5h8M8 13h5"/></svg>',
  flame: '<svg viewBox="0 0 24 24"><path d="M12 3c1 4 5 5.5 5 10a5 5 0 01-10 0c0-2 1-3.5 2-4.5.3 2 1.3 3 2.5 3.5C11 9 11.5 6 12 3z"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3l2.2 6.3L21 12l-6.8 2.7L12 21l-2.2-6.3L3 12l6.8-2.7z"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.4M12 18.8v2.4M4.2 7.5l2 1.2M17.8 15.3l2 1.2M4.2 16.5l2-1.2M17.8 8.7l2-1.2"/><circle cx="12" cy="12" r="7"/></svg>',
  redo: '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 11-2.4-5.7"/><path d="M20 4v5h-5"/></svg>',
  cup: '<svg viewBox="0 0 24 24"><path d="M5 8h11v5a5.5 5.5 0 01-11 0z"/><path d="M16 9.5h1.5a2.5 2.5 0 010 5H16"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
  me: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c1.5-4 4.3-5.5 7.5-5.5s6 1.5 7.5 5.5"/></svg>',
};
const DAYNAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function greeting() { const h = new Date().getHours(); return h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 22 ? 'Good evening' : 'Still up'; }
const userName = () => (S.settings.name || 'Fardin').trim() || 'Fardin';
function currentBookInfo(i) {
  const it = P.seq[i];
  if (it.p && it.g && it.g.startsWith('py') && it.g !== 'py8') {
    const b = P.books.find(x => x.id === it.g); let n = it.bd || (it.a.match(/Day (\d+)/) || [])[1];
    n = n ? +n : b.lo; return { label: `Book ${b.n}`, cur: n - b.lo + 1, tot: b.hi - b.lo + 1, sub: b.title };
  }
  const ids = P.seq.map((x, j) => x.g === it.g ? j : -1).filter(j => j >= 0);
  const g = P.groups[it.g] || { title: 'Market Mastery' };
  return { label: g.title, cur: ids.indexOf(i) + 1, tot: ids.length, sub: g.kicker };
}
function renderToday() {
  const d = parse(cursor), k = cursor, i = SCHED.byDate[k], type = dayType(d);
  const isToday = k === todayISO();
  let h = `<div class="top"><div><div class="dateline"><span class="moon"></span><span class="eyebrow">${DAYNAMES[d.getDay()].slice(0, 3)} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}</span></div>
    <h1>${isToday ? `${greeting()}, <em>${esc(userName())}</em>.` : (d < parse(todayISO()) ? 'Looking back.' : 'Looking ahead.')}</h1></div>
    <div class="row" style="gap:8px"><a class="iconbtn" href="#/search" aria-label="Search the plan">${IC.search}</a><a class="iconbtn" href="#/settings" aria-label="Settings">${IC.gear}</a></div></div>
  <div class="daynav"><button class="btn" data-step="-1" aria-label="Previous day">&#8249;</button>
    ${isToday ? '<span class="chip gold" style="padding:8px 16px;font-size:14px">Today</span>' : '<button class="btn small outline-gold" data-nav="0">Back to today</button>'}
    <button class="btn" data-step="1" aria-label="Next day">&#8250;</button></div>`;
  if (i === undefined) {
    if (d < START) h += `<div class="banner">The plan starts on <b>${fmt(START)}</b>. Book 1 Days 1–${P.cal.doneUpto} are already done.</div>`;
    else if (S.missed.includes(k)) h += `<div class="banner miss"><b>Marked as missed.</b> This day’s work moved to the next study day. <button class="btn small" data-unmiss="${k}">Undo</button></div>`;
    else if (type === 'Rest') h += `<div class="card brief"><div class="eyebrow gold">Friday</div><h2 style="margin-top:8px">Rest, then a short review.</h2>${checklist('friday.' + k, P.guide.friday, 'var(--gold)')}</div>`;
    else if (type === 'Catch-up') h += `<div class="card brief"><div class="eyebrow gold">Catch-up week</div><h2 style="margin-top:8px">No new material this week.</h2><p>Finish unfinished days, redo wrong answers, take the monthly self-test and fill in the monthly review.</p></div>` + unfinishedList();
    else if (type.startsWith('Eid')) h += `<div class="card brief"><div class="eyebrow gold">${type}</div><h2 style="margin-top:8px">Eid Mubarak.</h2><p>Fully off. Family first; the plan waits.</p></div>`;
    else if (d > SCHED.end) h += `<div class="card brief"><h2>The plan is complete.</h2><p>Every day of the journey is behind you.</p></div>`;
    h += `<h2>This week</h2>${weekStrip(d)}`;
    view.innerHTML = h; bindToday(); return;
  }
  const it = P.seq[i], bi = currentBookInfo(i), slots = slotsOf(it).filter(([s]) => !(s === 'a' && !it.p));
  const doneN = slots.filter(([s]) => isDone(i, s)).length, mday = S.done[i] && S.done[i].m, st = streak();
  const dotsN = Math.min(bi.tot, 18), off = Math.max(0, Math.min(bi.cur - Math.ceil(dotsN / 2), bi.tot - dotsN));
  let dots = ''; for (let j = 1; j <= dotsN; j++) { const n = off + j; dots += `<i class="${n < bi.cur ? 'on' : n === bi.cur ? 'now' : ''}"></i>`; }
  h += `<div class="card warm"><div class="eyebrow gold" style="position:relative;z-index:1">${esc(bi.label)}</div>
    <div class="hero"><div><div class="bignum">${bi.cur}<small>/ ${bi.tot}</small></div>
      <p style="font-size:14px;margin-top:8px">${esc(bi.sub)} · ${bi.tot - bi.cur} days to go</p></div>
      ${orbitDial(i)}</div>
    <div class="legend">${it.p ? '<span><i style="--c:var(--py)"></i>Python</span>' : ''}${it.d ? '<span><i style="--c:var(--ds)"></i>DSA</span>' : ''}${it.t ? '<span><i style="--c:var(--tr)"></i>Trading</span>' : ''}<span class="muted">${doneN} of ${slots.length} done</span></div>
    <div class="row wrap" style="margin-top:16px;position:relative;z-index:1">
      <span class="btn outline-warm small">${IC.flame}${st ? st + '-day streak' : 'Start a streak today'}</span>
      <span class="btn outline-gold small">${IC.star}Plan day ${i + 1}</span>${mday ? '<span class="chip gold">Minimum day</span>' : ''}</div>
    <div class="dots">${dots}</div></div>`;
  // brief
  const rv = it.p ? reviewFor(d) : [], first = it.p && isFirstStudyOfMonth(i);
  const next = slots.find(([s]) => !isDone(i, s));
  let brief = '';
  if (next) brief += `<div class="brow"><span class="ic">${IC.play}</span><div>Start with <b>${esc(next[1])}</b>${next[0] === 'a' ? ': ' + esc(shortText(it.a)) : ''}.</div></div>`;
  else brief += `<div class="brow"><span class="ic">${IC.star}</span><div>Everything for today is done. <span class="g">Rest well.</span></div></div>`;
  if (first) brief += `<div class="brow"><span class="ic">${IC.chat}</span><div>It’s the first study day of the month: time for your <span class="g">monthly self-test</span>.</div></div>`;
  if (d.getDay() === 6 && it.dv && !(it.dv === 1 && it.dc < 2)) brief += `<div class="brow"><span class="ic">${IC.spark}</span><div>A Codeforces round tonight is <span class="g">optional</span>. No pressure.</div></div>`;
  h += `<div class="card brief"><div class="row between"><span class="eyebrow gold">${isToday ? (new Date().getHours() < 12 ? 'Morning brief' : 'Evening brief') : 'Brief'}</span></div>${brief}</div>`;
  if (rv.length) h += `<h2>Warm up with 10 minutes of review</h2><div class="card">${rv.map(([t, n]) => `<div class="rvrow"><span class="chip vio">${t}</span><span>Day ${n}: ${esc(PYDAYS[n] || '')}</span></div>`).join('')}</div>`;
  // plan
  h += `<h2>Today’s plan</h2><div class="card"><div class="eyebrow" style="display:none">Today’s plan</div><div style="margin-top:10px">`;
  for (const [s, lab, time, c] of slots) {
    let meta = time; if (s === 'd') meta = `Volume ${it.dv} · 1 h`; if (s === 't') meta = `Volume ${it.tv} · ${it.tm}`;
    const done = isDone(i, s);
    h += `<div class="slot ${done ? 'done' : ''}" style="--c:${c}"><button class="tick" data-tick="${i}:${s}" aria-pressed="${done}" aria-label="Mark ${lab} done">${CHECK}</button>
      <div><div class="lab">${lab}</div><div class="tt">${esc(it[s])}</div><div class="meta">${meta}</div></div>
      ${done ? '' : `<button class="play" data-focus="${s}" aria-label="Focus on ${lab}">${PLAY}</button>`}</div>`;
  }
  if (!it.p && it.dv) h += `<div class="slot" style="--c:var(--gold)"><span class="tick" style="border-style:dashed"></span><div><div class="lab">Career</div><div class="tt">Applications, a freelance gig or project polish</div><div class="meta">2 h</div></div><span></span></div>`;
  h += `</div></div>`;
  h += `<div class="card calm"><div class="row between"><div class="row">${IC.redo.replace('<svg', '<svg style="width:26px;height:26px;fill:none;stroke:var(--tr);stroke-width:2"')}<b style="font-size:20px">Minimum day</b></div></div>
    <p class="muted" style="margin-top:6px">A rough day? 25 minutes of Python, one DSA problem, 5 minutes of trading and a one-line log keeps the chain alive.</p>
    <div class="row wrap" style="margin-top:12px"><button class="btn small" data-minday="${i}">${mday ? 'Undo minimum day' : 'Use a minimum day'}</button><button class="btn small danger" data-miss="${k}">I missed this day</button></div></div>`;
  h += `<div class="row between"><h2>This week</h2><a class="btn small outline-gold" href="#/calendar">Full calendar</a></div>${weekStrip(d)}`;
  view.innerHTML = h; bindToday();
}
function orbitDial(i) {
  const it = P.seq[i]; const rings = [];
  const pyS = ['a', 'b'].filter(k => it[k] && it.p);
  if (pyS.length) rings.push(['var(--py)', pyS.filter(k => isDone(i, k)).length / pyS.length]);
  if (it.d) rings.push(['var(--ds)', isDone(i, 'd') ? 1 : 0]);
  if (it.t) rings.push(['var(--tr)', isDone(i, 't') ? 1 : 0]);
  const R = [56, 44, 32];
  const arcs = rings.map(([c, p], j) => { const r = R[j], L = 2 * Math.PI * r;
    return `<circle class="track" cx="66" cy="66" r="${r}" stroke-width="8"/><circle class="arc" cx="66" cy="66" r="${r}" stroke-width="8" style="stroke:${c}" stroke-dasharray="${L.toFixed(1)}" stroke-dashoffset="${(L * (1 - p)).toFixed(1)}"/>`; }).join('');
  return `<div class="orbit"><svg viewBox="0 0 132 132" aria-hidden="true">${arcs}</svg><div class="center"><div><b>${Math.round(itemPct(i) * 100)}%</b><span>today</span></div></div></div>`;
}
function shortText(t) { t = String(t).replace(/^Day \d+ · B\d · /, ''); return t.length > 60 ? t.slice(0, 58) + '…' : t; }
function bindToday() {
  view.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => { cursor = todayISO(); renderToday(); });
  view.querySelectorAll('[data-step]').forEach(b => b.onclick = () => { cursor = iso(addDays(parse(cursor), +b.dataset.step)); renderToday(); });
  view.querySelectorAll('[data-tick]').forEach(b => b.onclick = () => { const [i, s] = b.dataset.tick.split(':'); toggle(+i, s); renderToday(); });
  view.querySelectorAll('[data-focus]').forEach(b => b.onclick = () => { const it = P.seq[SCHED.byDate[cursor]]; const s = b.dataset.focus;
    FOCUS.pick = { s, label: { a: 'Python book-day', b: 'Python add-on', d: 'DSA', t: 'Trading' }[s], c: { a: 'var(--py)', b: 'var(--py)', d: 'var(--ds)', t: 'var(--tr)' }[s], i: SCHED.byDate[cursor] }; go('#/focus'); });
  view.querySelectorAll('[data-minday]').forEach(b => b.onclick = () => { const i = +b.dataset.minday; S.done[i] ||= {}; S.done[i].m = !S.done[i].m; save(); if (S.done[i].m) showMinimum(); renderToday(); });
  view.querySelectorAll('[data-miss]').forEach(b => b.onclick = () => confirmMiss(b.dataset.miss));
  view.querySelectorAll('[data-unmiss]').forEach(b => b.onclick = () => { S.missed = S.missed.filter(x => x !== b.dataset.unmiss); save(); schedule(); renderToday(); toast('Restored. Later days moved back.'); });
  view.querySelectorAll('[data-day]').forEach(b => b.onclick = () => { cursor = b.dataset.day; renderToday(); scrollTo(0, 0); });
  bindChecks();
}
function isFirstStudyOfMonth(i) { if (i === 0) return false; const a = SCHED.dateOf[i], b = SCHED.dateOf[i - 1]; return a.getMonth() !== b.getMonth(); }

/* ---------------- FOCUS ---------------- */
const FOCUS = { pick: null, goal: 25 };
let focusTick = null;
function focusMinutes(from, to) { return (S.focus || []).filter(f => f.date >= from && f.date <= to).reduce((a, f) => a + f.mins, 0); }
const fmtMin = m => m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
function renderFocus() {
  clearInterval(focusTick);
  const live = S.focusLive;
  if (live) return renderTimer();
  const i = SCHED.byDate[todayISO()], it = i !== undefined ? P.seq[i] : null;
  const opts = [];
  if (it) { if (it.a && it.p) opts.push({ s: 'a', label: 'Python book-day', c: 'var(--py)', i }); if (it.b && it.p) opts.push({ s: 'b', label: 'Python add-on', c: '#7CC4FF', i }); if (it.d) opts.push({ s: 'd', label: 'DSA', c: 'var(--ds)', i }); if (it.t) opts.push({ s: 't', label: 'Trading', c: 'var(--tr)', i }); }
  [['Review', '#E58BD8'], ['Project work', '#F5C86A'], ['Codeforces', '#F07A86'], ['Spanish', '#7CC4FF'], ['Exercise', '#79D98B']].forEach(([l, c]) => opts.push({ label: l, c }));
  if (!FOCUS.pick) FOCUS.pick = opts[0];
  const today = todayISO(), t = parse(today);
  const wkStart = iso(addDays(t, -6)), pwStart = iso(addDays(t, -13)), pwEnd = iso(addDays(t, -7));
  const mToday = focusMinutes(today, today), mWeek = focusMinutes(wkStart, today), mPrev = focusMinutes(pwStart, pwEnd), diff = mWeek - mPrev;
  let h = `<div class="eyebrow">Deep work</div><h1>Focus</h1><p class="lede">One thing. Full attention. Every minute you finish is logged to your journey.</p>
  <div class="card"><div class="eyebrow">What are you working on?</div><div class="chips" style="margin-top:14px">
  ${opts.map((o, j) => `<button class="pick ${FOCUS.pick && FOCUS.pick.label === o.label ? 'on' : ''}" style="--c:${o.c}" data-pk="${j}"><i></i>${esc(o.label)}</button>`).join('')}</div>
  <input id="customFocus" placeholder="…or type something else" style="margin-top:14px" value="${FOCUS.pick && FOCUS.pick.custom ? esc(FOCUS.pick.label) : ''}">
  <div class="eyebrow" style="margin-top:22px">Goal</div><div class="chips" style="margin-top:12px">
  ${[25, 30, 45, 60, 90, 120].map(m => `<button class="pick sq ${FOCUS.goal === m ? 'on' : ''}" data-goal="${m}">${m < 60 ? m + ' min' : m === 60 ? '1h' : m === 90 ? '1h 30m' : '2h'}</button>`).join('')}</div>
  <button class="btn gold wide" id="startFocus" style="margin-top:22px">${PLAY}Start focus</button></div>
  <div class="grid3"><div class="stat"><b style="color:var(--gold)">${fmtMin(mToday)}</b><span>Today</span></div><div class="stat"><b>${fmtMin(mWeek)}</b><span>7 days</span></div>
  <div class="stat"><b class="${diff >= 0 ? 'good' : 'bad'}">${diff >= 0 ? '↑' : '↓'}${fmtMin(Math.abs(diff))}</b><span>vs last week</span></div></div>
  <div class="card"><div class="eyebrow">Last 7 days</div><div class="bars">`;
  const vals = []; for (let j = 6; j >= 0; j--) { const dd = addDays(t, -j); vals.push([dd, focusMinutes(iso(dd), iso(dd))]); }
  const mx = Math.max(60, ...vals.map(v => v[1]));
  h += vals.map(([dd, m]) => `<div><small class="muted" style="font-size:11px">${m ? fmtMin(m) : ''}</small><i class="${m ? '' : 'zero'}" style="height:${Math.max(4, m / mx * 100)}%"></i><span>${WD[dd.getDay()][0]}</span></div>`).join('') + `</div></div>`;
  const recent = (S.focus || []).slice(-6).reverse();
  if (recent.length) h += `<div class="card"><div class="eyebrow">Recent sessions</div><ul class="list" style="margin-top:6px">${recent.map(f => `<li><span style="flex:1">${esc(f.label)}</span><span class="muted">${fmtMin(f.mins)} · ${fmtS(parse(f.date))}</span></li>`).join('')}</ul></div>`;
  view.innerHTML = h;
  view.querySelectorAll('[data-pk]').forEach(b => b.onclick = () => { FOCUS.pick = opts[+b.dataset.pk]; renderFocus(); });
  view.querySelectorAll('[data-goal]').forEach(b => b.onclick = () => { FOCUS.goal = +b.dataset.goal; renderFocus(); });
  $('#customFocus').oninput = e => { const v = e.target.value.trim(); if (v) { FOCUS.pick = { label: v, c: 'var(--gold)', custom: true }; view.querySelectorAll('[data-pk]').forEach(x => x.classList.remove('on')); } };
  $('#startFocus').onclick = () => { const p = FOCUS.pick || opts[0]; S.focusLive = { label: p.label, s: p.s || null, i: p.i ?? null, goal: FOCUS.goal, start: Date.now(), paused: 0, pausedAt: null }; save(); renderTimer(); };
}
function liveElapsed(L) { const now = L.pausedAt || Date.now(); return Math.max(0, (now - L.start - L.paused) / 1000); }
function renderTimer() {
  const L = S.focusLive; const goal = L.goal * 60;
  view.innerHTML = `<div class="eyebrow">Deep work</div><h1>Focus</h1><p class="lede">Phone face down. One thing only.</p>
    <div class="timer"><div class="dial" id="dial"><div><div><div class="clock" id="clock">--:--</div><div class="what">${esc(L.label)}</div><div class="small muted" id="goalTxt"></div></div></div></div></div>
    <div class="grid2" style="margin-top:22px"><button class="btn" id="pauseF">${L.pausedAt ? 'Resume' : 'Pause'}</button><button class="btn gold" id="endF">Finish and log</button></div>
    <div style="text-align:center;margin-top:12px"><button class="btn ghost small" id="cancelF">Discard session</button></div>`;
  const draw = () => { const e = liveElapsed(L), left = Math.max(0, goal - e); const show = left > 0 ? left : e - goal;
    const mm = Math.floor(show / 60), ss = Math.floor(show % 60);
    const c = $('#clock'); if (!c) return clearInterval(focusTick);
    c.textContent = `${left > 0 ? '' : '+'}${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
    $('#dial').style.setProperty('--p', Math.min(100, e / goal * 100).toFixed(1));
    $('#goalTxt').textContent = left > 0 ? `of ${fmtMin(L.goal)}` : 'Goal reached. Keep going or finish.';
    document.title = `${c.textContent} · Focus`;
    if (left <= 0 && !L.rang) { L.rang = true; save(); try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (e) {} toast('Goal reached. Well done.'); } };
  draw(); clearInterval(focusTick); focusTick = setInterval(draw, 1000);
  $('#pauseF').onclick = () => { if (L.pausedAt) { L.paused += Date.now() - L.pausedAt; L.pausedAt = null; } else L.pausedAt = Date.now(); save(); renderTimer(); };
  $('#cancelF').onclick = () => { if (confirm('Discard this session? Nothing will be logged.')) { S.focusLive = null; save(); clearInterval(focusTick); document.title = 'Comeback OS'; renderFocus(); } };
  $('#endF').onclick = () => { const mins = Math.round(liveElapsed(L) / 60); clearInterval(focusTick); document.title = 'Comeback OS';
    S.focus ||= []; if (mins > 0) S.focus.push({ date: todayISO(), label: L.label, mins });
    const slot = L.s, idx = L.i; S.focusLive = null; save();
    if (mins > 0 && slot && idx !== null && !isDone(idx, slot)) {
      sheet(`<h2>Logged ${fmtMin(mins)}.</h2><p>Mark “${esc(L.label)}” as done for today?</p><div class="grid2" style="margin-top:14px"><button class="btn gold" id="yesDone">Mark done</button><button class="btn" id="noDone">Not yet</button></div>`);
      $('#yesDone').onclick = () => { toggle(idx, slot); closeSheet(); renderFocus(); }; $('#noDone').onclick = () => { closeSheet(); renderFocus(); };
    } else { toast(mins > 0 ? `Logged ${fmtMin(mins)}` : 'Too short to log'); renderFocus(); } };
}
function weekStrip(d) {
  let h = '<div class="week">';
  const ws = addDays(d, -((d.getDay() + 1) % 7)); // Saturday
  for (let k = 0; k < 7; k++) {
    const x = addDays(ws, k), key = iso(x), i = SCHED.byDate[key], t = dayType(x);
    const p = i !== undefined ? itemPct(i) : 0;
    const off = i === undefined;
    const sub = i !== undefined ? `<div class="mini"><i style="width:${Math.round(p * 100)}%"></i></div>` : `<span class="small">${S.missed.includes(key) ? 'missed' : t === 'Rest' ? 'rest' : t === 'Catch-up' ? 'catch-up' : t.startsWith('Eid') ? 'Eid' : ''}</span>`;
    h += `<button class="${key === cursor ? 'on' : ''} ${off ? 'off' : ''}" data-day="${key}" aria-label="${fmt(x)}">${WD[x.getDay()]}<b>${x.getDate()}</b>${sub}</button>`;
  }
  return h + '</div>';
}
function unfinishedList() {
  const today = parse(todayISO()); const rows = [];
  for (let i = 0; i < P.seq.length; i++) {
    const d = SCHED.dateOf[i]; if (d >= today) break;
    if (itemPct(i) < 1 && !(S.done[i] && S.done[i].m)) rows.push(i);
  }
  if (!rows.length) return `<div class="card"><b class="good">Nothing unfinished.</b> Use the week to revise and rest.</div>`;
  return `<h2>Unfinished days (${rows.length})</h2>` + rows.slice(-30).reverse().map(i => `<button class="btn block" style="margin:5px 0" data-day="${iso(SCHED.dateOf[i])}">${fmtS(SCHED.dateOf[i])} · ${Math.round(itemPct(i) * 100)}% · ${esc((P.seq[i].a || P.seq[i].d || P.seq[i].t).slice(0, 60))}</button>`).join('');
}
function confirmMiss(k) {
  sheet(`<h2>Move this day’s work forward?</h2><p>The work planned for ${fmt(parse(k))} moves to the next study day, and every later day moves one study day too. Checkpoint dates update.</p>
    <div class="row"><button class="btn primary" id="okMiss">Yes, move it</button><button class="btn" id="noMiss">Cancel</button></div>`);
  $('#okMiss').onclick = () => { if (!S.missed.includes(k)) S.missed.push(k); save(); schedule(); closeSheet(); renderToday(); toast('Plan shifted by one study day.'); };
  $('#noMiss').onclick = closeSheet;
}
function showMinimum() {
  sheet(`<h2 style="--acc:var(--vio)">The 45-minute minimum day</h2>${table(['Time', 'Track', 'The minimum'], P.guide.minimumDay)}
    <ul class="list" style="margin-top:10px">${P.guide.minimumRules.map(r => `<li>${esc(r)}</li>`).join('')}</ul><button class="btn primary" onclick="closeSheet()">Got it</button>`);
}
function checklist(key, items, c = 'var(--ok)') {
  return `<ul class="list">${items.map((t, j) => { const on = S.checks[key + '.' + j]; return `<li><button class="check ${on ? 'on' : ''}" style="--c:${c}" data-chk="${key}.${j}">${on ? '&#10003;' : ''}</button><span>${esc(t)}</span></li>`; }).join('')}</ul>`;
}
function bindChecks() { view.querySelectorAll('[data-chk]').forEach(b => b.onclick = () => { const k = b.dataset.chk; S.checks[k] = !S.checks[k]; save(); b.classList.toggle('on'); b.innerHTML = S.checks[k] ? '&#10003;' : ''; }); }

/* ---------------- JOURNEY ---------------- */
function renderJourney() {
  const m = SCHED.m, now = parse(todayISO());
  const pyP = trackPct(it => it.p, 'a'), dsP = trackPct(it => it.dv, 'd'), trP = trackPct(it => it.tv, 't');
  const ringStat = (p, c, l) => `<div class="stat" style="display:grid;place-items:center;gap:8px;text-align:center"><div class="ring" style="--p:${Math.round(p * 100)};--c:${c}"><b>${Math.round(p * 100)}%</b></div><span>${l}</span></div>`;
  let h = `<h1>Your journey</h1><p class="muted">${fmt(START)} to ${fmt(SCHED.end)}. Dates move with you when you mark a day as missed.</p>
  <div class="grid4" style="margin-top:12px">${ringStat(pyP, 'var(--py)', 'Python')}${ringStat(dsP, 'var(--ds)', 'DSA')}${ringStat(trP, 'var(--tr)', 'Trading')}
    <div class="stat" style="display:grid;place-items:center;text-align:center"><b style="font-size:40px;color:var(--gold);text-shadow:0 0 18px rgba(255,201,77,.5)">${streak()}</b><span>day streak</span></div></div>
  <h2>Master timeline</h2><div class="card" style="padding:10px">${gantt()}</div>
  <h2 style="--acc:var(--gold)">Checkpoints</h2>`;
  const cps = [[m.cp1, 'Analyst-ready', 'Apply for Junior Data Analyst and BI roles; start freelancing'], [m.cp2, 'Data-scientist-ready', 'Apply for Junior Data Scientist and ML roles'],
  [m.cp3, 'AI-ready', 'Apply for AI / LLM roles; Python track complete'], [m.dsa, 'DSA complete', 'All six volumes done'],
  [m.money, 'Risk exam passed', 'Trading Volume 5 done: small, rule-based real money allowed'], [m.end, 'Journey complete', 'All ten trading volumes done']];
  h += cps.map(([d, t, s]) => { const past = d <= now; const days = Math.round((d - now) / DAY);
    return `<div class="card" style="border-left:5px solid ${past ? 'var(--ok)' : 'var(--gold)'}"><div class="row between"><div><b>${t}</b><div class="small muted">${esc(s)}</div></div>
    <div style="text-align:right"><b>${fmt(d)}</b><div class="small ${past ? 'good' : 'muted'}">${past ? 'reached' : days + ' days to go'}</div></div></div></div>`; }).join('');
  h += `<p class="small dim">Dates move automatically when you mark days as missed.</p>`;
  view.innerHTML = h;
}
function gantt() {
  const W = 520, x0 = 150, x1 = 510; const t0 = START, t1 = SCHED.end;
  const X = d => x0 + (d - t0) / (t1 - t0) * (x1 - x0);
  const rows = [];
  const span = f => { let a = null, b = null; P.seq.forEach((it, i) => { if (f(it)) { a ||= SCHED.dateOf[i]; b = SCHED.dateOf[i]; } }); return [a, b]; };
  rows.push(['PYTHON DATA SCIENCE']);
  [['Phase 1 · Books 1–4', 1], ['Phase 2 · Books 5–6 + analyst', 2], ['Phase 3 · Book 7 + deploy', 3], ['Phase 4 · Book 8 + AI', 4]].forEach(([l, p]) => rows.push([l, ...span(it => it.p === p), 'var(--py)']));
  rows.push(['DSA & CONTESTS']);
  for (let v = 1; v <= 6; v++) rows.push([`Volume ${v} · ${P.books.find(b => b.id === 'dsa' + v).title}`, ...span(it => it.dv === v), 'var(--ds)']);
  rows.push(['TRADING']);
  for (let v = 1; v <= 10; v++) rows.push([`Volume ${v}${v <= 3 ? ' · ' + P.books.find(b => b.id === 'tr' + v).title : ''}`, ...span(it => it.tv === v), 'var(--tr)']);
  let y = 30, body = '';
  for (const r of rows) {
    if (r.length === 1) { y += 6; body += `<text x="0" y="${y}" font-size="10" style="fill:var(--muted)" font-weight="600">${r[0]}</text>`; y += 14; continue; }
    const [l, a, b, c] = r; if (!a) continue;
    body += `<text x="0" y="${y + 4}" font-size="11.5" style="fill:var(--soft)">${esc(l.length > 24 ? l.slice(0, 23) + '…' : l)}</text><rect x="${X(a)}" y="${y - 5}" width="${Math.max(X(b) - X(a), 3)}" height="11" rx="5.5" style="fill:${c}"/>`;
    y += 17;
  }
  let ticks = '';
  for (let yr = START.getFullYear(); yr <= t1.getFullYear(); yr++) for (const mo of [0, 6]) { const d = new Date(yr, mo, 1); if (d < t0 || d > t1) continue; ticks += `<line x1="${X(d)}" x2="${X(d)}" y1="16" y2="${y}" style="stroke:var(--line2)"/><text x="${X(d)}" y="12" font-size="9.5" style="fill:var(--dim)" text-anchor="middle">${MON[mo]} ’${String(yr).slice(2)}</text>`; }
  const now = parse(todayISO()); let you = '';
  if (now >= t0 && now <= t1) you = `<line x1="${X(now)}" x2="${X(now)}" y1="16" y2="${y}" style="stroke:var(--acc)" stroke-width="2" stroke-dasharray="4 3"/><text x="${X(now) + 4}" y="${y - 2}" font-size="10" style="fill:var(--acc)" font-weight="700">you are here</text>`;
  let cps = ''; for (const k of ['cp1', 'cp2', 'cp3', 'money']) { const d = SCHED.m[k]; cps += `<path d="M${X(d)} ${y + 2}l5 5l-5 5l-5-5z" style="fill:var(--acc)"/>`; }
  return `<svg viewBox="0 0 ${W} ${y + 16}" width="100%" role="img" aria-label="Timeline of all three tracks">${ticks}${body}${you}${cps}</svg>`;
}

/* ---------------- BOOKS ---------------- */
let bookTab = 'py';
function bookProgress(b) {
  if (b.track === 'py') {
    if (b.n === 8) { const ids = P.seq.map((it, i) => it.g === 'py8' ? i : -1).filter(i => i >= 0); return [ids.filter(i => isDone(i, 'a')).length, ids.length, ids]; }
    const ids = P.seq.map((it, i) => it.bd && it.bd >= b.lo && it.bd <= b.hi ? i : -1).filter(i => i >= 0);
    const pre = Math.max(0, Math.min(b.hi, P.cal.doneUpto) - b.lo + 1);
    return [ids.filter(i => isDone(i, 'a')).length + pre, b.hi - b.lo + 1, ids];
  }
  const key = b.track === 'dsa' ? 'dv' : 'tv', slot = b.track === 'dsa' ? 'd' : 't';
  const ids = P.seq.map((it, i) => it[key] === b.n ? i : -1).filter(i => i >= 0);
  return [ids.filter(i => isDone(i, slot)).length, ids.length, ids];
}
function renderBooks() {
  let h = `<h1>Books</h1><div class="seg">${[['py', 'Python'], ['dsa', 'DSA'], ['tr', 'Trading']].map(([k, l]) => `<button class="${bookTab === k ? 'on' : ''}" data-bt="${k}">${l}</button>`).join('')}</div><div class="booklist">`;
  for (const b of P.books.filter(b => b.track === bookTab)) {
    const [dn, tot, ids] = bookProgress(b); const c = trackColor[b.track];
    const a = ids.length ? SCHED.dateOf[ids[0]] : null, z = ids.length ? SCHED.dateOf[ids[ids.length - 1]] : null;
    h += `<div class="card book" style="--c:${c};padding-left:22px" data-book="${b.id}" role="button" tabindex="0"><span class="spine"></span><span class="no">${b.n}</span>
      <div class="kicker">${b.track === 'py' ? 'Python From Zero to Strong, book' : b.track === 'dsa' ? 'DSA with C++ & Contest, volume' : 'Market Mastery, volume'} ${b.n}</div>
      <div class="title">${esc(b.title)}</div>
      ${bar(tot ? dn / tot : 0, c)}<div class="row between small muted" style="margin-top:6px"><span>${dn} / ${tot} ${b.track === 'py' ? 'days' : 'study days'} done</span><span>${a ? fmtS(a) + ' – ' + fmt(z) : ''}</span></div></div>`;
  }
  h += '</div>';
  if (bookTab === 'dsa') h += `<h2 style="--acc:var(--ds)">Codeforces goals, without pressure</h2>${table(['By the end of', 'Target', 'Rank', 'Looks like'], P.guide.cfGoals.map(r => r.map(esc)))}`;
  view.innerHTML = h;
  view.querySelectorAll('[data-bt]').forEach(b => b.onclick = () => { bookTab = b.dataset.bt; renderBooks(); });
  view.querySelectorAll('[data-book]').forEach(b => b.onclick = () => openBook(b.dataset.book));
}
function openBook(id) {
  const b = P.books.find(x => x.id === id), c = trackColor[b.track];
  const [dn, tot, ids] = bookProgress(b);
  let h = `<div class="card hero glow" style="--acc:${c}"><div class="kicker">${b.track === 'py' ? 'Book' : 'Volume'} ${b.n}</div><h1 style="margin:2px 0">${esc(b.title)}</h1>
    ${bar(tot ? dn / tot : 0, c)}<div class="small muted" style="margin-top:6px">${dn} of ${tot} done${ids.length ? ' · ' + fmt(SCHED.dateOf[ids[0]]) + ' to ' + fmt(SCHED.dateOf[ids[ids.length - 1]]) : ''}</div></div>`;
  if (b.track === 'py') {
    const when = {}; P.seq.forEach((it, i) => { if (b.n === 8 ? it.g === 'py8' : it.bd) { const n = b.n === 8 ? +((it.a.match(/Day (\d+)/) || [])[1]) : it.bd; if (n && !(n in when)) when[n] = i; } });
    h += `<ul class="list sectionlist">${b.days.map(x => { const i = when[x.n]; const done = (b.n === 1 && x.n <= P.cal.doneUpto) || (i !== undefined && isDone(i, 'a'));
      return `<li class="${done ? 'done' : ''}"><span class="check ${done ? 'on' : ''}" style="--c:${c}">${done ? '&#10003;' : ''}</span><div style="flex:1"><div class="t">Day ${x.n} · ${esc(x.t)}</div>
      <div class="small dim">${i !== undefined ? fmtS(SCHED.dateOf[i]) : (x.n <= P.cal.doneUpto && b.n === 1 ? 'done before the plan' : '')}</div></div>${i !== undefined ? `<button class="btn small" data-go="${iso(SCHED.dateOf[i])}">Open</button>` : ''}</li>`; }).join('')}</ul>`;
  } else if (b.sections) {
    const slot = b.track === 'dsa' ? 'd' : 't', key = b.track === 'dsa' ? 'dv' : 'tv';
    const secDay = {}; P.seq.forEach((it, i) => { if (it[key] === b.n) { (it[slot] || '').split('; ').forEach(p => { const m = p.match(/^(?:Problems: )?(\d+\.\d+)/); if (m && !(m[1] in secDay)) secDay[m[1]] = i; }); } });
    let lastC = null;
    h += `<ul class="list sectionlist">`;
    for (const s of b.sections) {
      if (s.c !== lastC) { lastC = s.c; h += `<li style="border:0;padding-top:16px"><b style="color:${c}">Chapter ${s.c} · ${esc(b.chapters[b.zero ? s.c : s.c - 1] || '')}</b></li>`; }
      const i = secDay[`${s.c}.${s.s}`]; const done = i !== undefined && isDone(i, slot);
      h += `<li class="${done ? 'done' : ''}"><span class="check ${done ? 'on' : ''}" style="--c:${c}">${done ? '&#10003;' : ''}</span><div style="flex:1"><div class="t">${s.c}.${s.s} ${esc(s.t)}</div><div class="small dim">${i !== undefined ? fmtS(SCHED.dateOf[i]) : ''}</div></div>${i !== undefined ? `<button class="btn small" data-go="${iso(SCHED.dateOf[i])}">Open</button>` : ''}</li>`;
    }
    h += `</ul>`;
  } else {
    h += `<div class="card"><p>The contents of this volume will be added when the book arrives. Until then, study it in order for 2.5 hours a day; the plan already reserves ${tot} study days for it.</p></div>`;
  }
  h += `<button class="btn" style="margin-top:12px" onclick="go('#/books')">Back to books</button>`;
  view.innerHTML = h; scrollTo(0, 0);
  view.querySelectorAll('[data-go]').forEach(x => x.onclick = () => { cursor = x.dataset.go; location.hash = '#/today'; });
}

/* ---------------- CALENDAR ---------------- */
let calMonth = null;
function renderCalendar() {
  const now = parse(todayISO()); calMonth ||= new Date(now.getFullYear(), now.getMonth(), 1);
  const y = calMonth.getFullYear(), mo = calMonth.getMonth();
  let h = `<div class="daynav"><button class="btn" data-cm="-1">&#8249;</button><h1 style="margin:0">${MON[mo]} ${y}</h1><button class="btn" data-cm="1">&#8250;</button></div>
  <div class="row wrap small" style="margin:10px 0;gap:6px"><span class="chip py">Python</span><span class="chip ds">DSA</span><span class="chip tr">Trading</span><span class="chip">Fri rest</span><span class="chip gold">Eid</span><span class="chip vio">Catch-up</span></div>
  <div class="cal">${['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map(w => `<div class="h">${w}</div>`).join('')}`;
  const first = new Date(y, mo, 1); const lead = (first.getDay() + 1) % 7;
  for (let k = -lead; k < 42 - lead; k++) {
    const d = addDays(first, k), key = iso(d), i = SCHED.byDate[key], t = dayType(d);
    const cls = [d.getMonth() !== mo ? 'out' : '', key === todayISO() ? 'today' : '', S.missed.includes(key) ? 'miss' : t === 'Rest' ? 'rest' : t.startsWith('Eid') ? 'eid' : t === 'Catch-up' ? 'cu' : ''].join(' ');
    let dots = '';
    if (i !== undefined) { const it = P.seq[i]; dots = `<div class="dots">${it.p ? `<i class="${isDone(i, 'a') ? 'on' : ''}" style="--c:var(--py)"></i>` : ''}${it.d ? `<i class="${isDone(i, 'd') ? 'on' : ''}" style="--c:var(--ds)"></i>` : ''}${it.t ? `<i class="${isDone(i, 't') ? 'on' : ''}" style="--c:var(--tr)"></i>` : ''}</div>`; }
    h += `<div class="d ${cls}" data-cd="${key}"><span>${d.getDate()}</span>${dots}</div>`;
    if (k >= 34 - lead && addDays(first, k + 1).getMonth() !== mo && (k + lead + 1) % 7 === 0) break;
  }
  h += `</div><p class="small dim">Tap a day to open it. Filled dots are finished slots.</p>`;
  view.innerHTML = h;
  view.querySelectorAll('[data-cm]').forEach(b => b.onclick = () => { calMonth = new Date(y, mo + +b.dataset.cm, 1); renderCalendar(); });
  view.querySelectorAll('[data-cd]').forEach(b => b.onclick = () => { cursor = b.dataset.cd; location.hash = '#/today'; });
}

/* ---------------- REVIEW (self-tests + monthly review) ---------------- */
function months() { const out = []; let d = new Date(2026, 11, 1); const end = new Date(); while (d <= end || out.length < 1) { out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); d = new Date(d.getFullYear(), d.getMonth() + 1, 1); } return out.reverse(); }
function renderReview() {
  let h = `<h1>Monthly review</h1><p class="muted">Fill one on the last Friday of each month or in a catch-up week. Self-tests: 20 questions from last month’s REVIEW sections, 30 minutes, closed book.</p>
  ${table(['Score', 'Meaning', 'Do this'], P.guide.selfTest.map(r => r.map(esc)))}`;
  const fields = [['well', 'What went well'], ['slip', 'What slipped, and why'], ['py', 'Python: where am I vs the plan?'], ['dsa', 'DSA and Codeforces'], ['tr', 'Trading: journal lessons'], ['change', 'One change for next month']];
  for (const m of months()) {
    const r = S.reviews[m] || {}; const [yy, mm] = m.split('-').map(Number);
    h += `<div class="card" style="border-left:5px solid var(--vio)"><div class="row between"><b>${MON[mm - 1]} ${yy}</b><span class="chip vio">Self-test: <input data-test="${m}" value="${esc(S.tests[m] ?? '')}" inputmode="numeric" style="width:54px;padding:4px;margin-left:4px"> %</span></div>
      ${fields.map(([k, l]) => `<label>${l}</label><textarea data-rev="${m}.${k}">${esc(r[k] || '')}</textarea>`).join('')}</div>`;
  }
  view.innerHTML = h;
  view.querySelectorAll('[data-test]').forEach(x => x.oninput = () => { S.tests[x.dataset.test] = x.value; save(); });
  view.querySelectorAll('[data-rev]').forEach(x => x.oninput = () => { const [m, k] = x.dataset.rev.split('.'); (S.reviews[m] ||= {})[k] = x.value; save(); });
}

/* ---------------- CAREER ---------------- */
let carTab = 'roles';
function renderCareer() {
  const tabs = [['roles', 'Roles'], ['apps', 'Applications'], ['projects', 'Projects'], ['free', 'Freelance'], ['learn', 'Resources'], ['iv', 'Interview']];
  let h = `<h1>Career kit</h1><div class="seg" style="overflow-x:auto">${tabs.map(([k, l]) => `<button class="${carTab === k ? 'on' : ''}" data-ct="${k}">${l}</button>`).join('')}</div>`;
  const m = SCHED.m;
  if (carTab === 'roles') {
    h += `<p class="muted">Start applying at Checkpoint 1, not after Book 8. Entry-level hiring rests on visible proof.</p>`;
    h += P.guide.roles.map(([r, cp, t]) => `<div class="card" style="border-left:5px solid var(--gold)"><div class="row between"><b>${esc(r)}</b><span class="chip gold">from ${fmt(m[cp])}</span></div><div class="small muted" style="margin-top:4px">${esc(t)}</div></div>`).join('');
    h += `<h2>Before every application</h2>${checklist('apply', P.guide.applyChecklist, 'var(--gold)')}`;
    h += `<div class="card"><b>Your degree</b><p class="small">Many Dhaka postings list a bachelor’s degree, though some make exceptions for visible skills. A strong public portfolio is the best answer to that filter.</p></div>`;
  }
  if (carTab === 'apps') {
    h += `<button class="btn primary" id="addApp">+ Add application</button>`;
    h += S.apps.length ? S.apps.slice().reverse().map((a, j) => { const i = S.apps.length - 1 - j; return `<div class="card"><div class="row between"><b>${esc(a.company)}</b><span class="chip ${a.status === 'Offer' ? 'tr' : a.status === 'Rejected' ? '' : 'gold'}">${esc(a.status)}</span></div>
      <div class="small muted">${esc(a.role)} · ${esc(a.date)}</div>${a.next ? `<div class="small" style="margin-top:6px">Next: ${esc(a.next)}</div>` : ''}<div class="row" style="margin-top:8px"><button class="btn small" data-eapp="${i}">Edit</button><button class="btn small danger" data-dapp="${i}">Delete</button></div></div>`; }).join('')
      : `<div class="empty">No applications yet. Your first ones go out around ${fmt(m.cp1)}.</div>`;
  }
  if (carTab === 'projects') {
    h += `<p class="muted">Pick from here when a sprint starts. Two analyst projects for Sprint 1, one data-scientist project for Sprint 2, one AI project in Phase 4.</p>`;
    h += P.guide.projects.map(([p, lv, d, w], j) => { const st = S.projects[j] || ''; const c = lv === 'Analyst' ? 'py' : lv === 'Data scientist' ? 'ds' : 'vio';
      return `<div class="card"><div class="row between"><b>${esc(p)}</b><span class="chip ${c}">${esc(lv)}</span></div><div class="small muted" style="margin:4px 0">Data: ${esc(d)}<br>Proves: ${esc(w)}</div>
      <div class="seg" style="margin:6px 0 0">${['', 'Chosen', 'Building', 'Published'].map(s => `<button class="${st === s ? 'on' : ''}" data-proj="${j}" data-ps="${s}">${s || 'Idea'}</button>`).join('')}</div></div>`; }).join('');
    h += `<h2>Where to find data</h2>${table(['Source', 'Where', 'Good for'], P.guide.datasources.map(r => r.map(esc)))}`;
  }
  if (carTab === 'free') {
    h += `<h2>Freelancing, step by step</h2>${table(['When', 'Step'], P.guide.freelance.map(r => r.map(esc)))}`;
  }
  if (carTab === 'learn') {
    h += `<h2>A free resource for every add-on</h2>${table(['Module', 'Use this'], P.guide.resources.map(r => r.map(esc)))}
    <h2>Add-on sessions</h2>${P.guide.addons.map(([n, items]) => `<div class="card"><b>${esc(n)}</b><span class="pill">${items.length} sessions</span><ol class="small" style="margin:8px 0 0;padding-left:20px;line-height:1.6">${items.map(x => `<li>${esc(x)}</li>`).join('')}</ol></div>`).join('')}`;
  }
  if (carTab === 'iv') {
    for (const [k, items] of Object.entries(P.guide.interview)) h += `<h2>${esc(k)}</h2>${checklist('iv.' + k, items, 'var(--vio)')}`;
  }
  view.innerHTML = h;
  view.querySelectorAll('[data-ct]').forEach(b => b.onclick = () => { carTab = b.dataset.ct; renderCareer(); });
  view.querySelectorAll('[data-proj]').forEach(b => b.onclick = () => { S.projects[b.dataset.proj] = b.dataset.ps; save(); renderCareer(); });
  const add = $('#addApp'); if (add) add.onclick = () => editApp(-1);
  view.querySelectorAll('[data-eapp]').forEach(b => b.onclick = () => editApp(+b.dataset.eapp));
  view.querySelectorAll('[data-dapp]').forEach(b => b.onclick = () => { if (confirm('Delete this application?')) { S.apps.splice(+b.dataset.dapp, 1); save(); renderCareer(); } });
  bindChecks();
}
function editApp(i) {
  const a = i >= 0 ? S.apps[i] : { date: todayISO(), company: '', role: '', link: '', status: 'Applied', next: '' };
  sheet(`<h2>${i >= 0 ? 'Edit' : 'New'} application</h2>
   <label>Date</label><input id="f_date" type="date" value="${esc(a.date)}"><label>Company</label><input id="f_company" value="${esc(a.company)}">
   <label>Role</label><input id="f_role" value="${esc(a.role)}"><label>Link / contact</label><input id="f_link" value="${esc(a.link)}">
   <label>Status</label><select id="f_status">${['Applied', 'Interview', 'Task', 'Offer', 'Rejected', 'No reply'].map(s => `<option ${a.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
   <label>Next step</label><input id="f_next" value="${esc(a.next)}"><div class="row" style="margin-top:14px"><button class="btn primary" id="saveApp">Save</button><button class="btn" onclick="closeSheet()">Cancel</button></div>`);
  $('#saveApp').onclick = () => { const o = {}; ['date', 'company', 'role', 'link', 'status', 'next'].forEach(k => o[k] = $('#f_' + k).value.trim()); if (!o.company) return toast('Add a company name'); if (i >= 0) S.apps[i] = o; else S.apps.push(o); save(); closeSheet(); renderCareer(); };
}

/* ---------------- TRADING JOURNAL ---------------- */
function riskPct(t) { const b = +S.settings.balance || 0; const r = Math.abs((+t.entry) - (+t.stop)) * (+t.size); return b ? r / b * 100 : 0; }
function renderTrading() {
  const T = S.trades; const n = T.length, res = T.filter(t => t.r !== '' && t.r !== undefined).map(t => +t.r);
  const wins = res.filter(r => r > 0).length, avg = res.length ? res.reduce((a, b) => a + b, 0) / res.length : 0;
  const kept = T.filter(t => t.kept === 'Yes').length;
  let h = `<h1>Trading</h1><p class="muted">Paper trading only until the Volume 5 risk exam (around ${fmt(SCHED.m.money)}).</p>
   <div class="grid4"><div class="stat"><b>${n}</b><span>Paper trades</span></div><div class="stat"><b>${res.length ? Math.round(wins / res.length * 100) : 0}%</b><span>Win rate</span></div>
   <div class="stat"><b>${avg.toFixed(2)}R</b><span>Average result</span></div><div class="stat"><b>${n ? Math.round(kept / n * 100) : 0}%</b><span>Rules kept</span></div></div>
   <div class="card row between"><span>Paper balance</span><input id="bal" value="${esc(S.settings.balance)}" inputmode="decimal" style="width:120px"></div>
   <button class="btn primary" id="addTrade">+ Log a paper trade</button>`;
  h += T.slice().reverse().map((t, j) => { const i = T.length - 1 - j; const rp = riskPct(t);
    return `<div class="card" style="border-left:5px solid var(--tr)"><div class="row between"><b>${esc(t.market)} · ${esc(t.side)}</b><span class="${+t.r > 0 ? 'good' : +t.r < 0 ? 'bad' : 'muted'}">${t.r !== '' ? esc(t.r) + 'R' : 'open'}</span></div>
    <div class="small muted">${esc(t.date)} · entry ${esc(t.entry)} · stop ${esc(t.stop)} · target ${esc(t.target)} · <span class="${rp > 1 ? 'warn' : ''}">risk ${rp.toFixed(2)}%</span></div>
    <div class="small" style="margin-top:6px">${esc(t.setup)}</div>${t.lesson ? `<div class="small muted" style="margin-top:4px">Lesson: ${esc(t.lesson)}</div>` : ''}
    <div class="row" style="margin-top:8px"><button class="btn small" data-et="${i}">Edit</button><button class="btn small danger" data-dt="${i}">Delete</button></div></div>`; }).join('') || '<div class="empty">No trades yet.</div>';
  h += `<h2 style="--acc:var(--tr)">Paper-trading rules</h2><ol style="line-height:1.7;padding-left:20px">${P.guide.paperRules.map(r => `<li>${esc(r)}</li>`).join('')}</ol>
   <h2 style="--acc:var(--tr)">Daily trading time</h2>${table(['Period', 'Daily', 'Why'], P.guide.trading.map(r => r.map(esc)))}
   <p class="small dim">These rules are training with no money at stake, not financial advice.</p>`;
  view.innerHTML = h;
  $('#bal').oninput = e => { S.settings.balance = e.target.value; save(); };
  $('#addTrade').onclick = () => editTrade(-1);
  view.querySelectorAll('[data-et]').forEach(b => b.onclick = () => editTrade(+b.dataset.et));
  view.querySelectorAll('[data-dt]').forEach(b => b.onclick = () => { if (confirm('Delete this trade?')) { S.trades.splice(+b.dataset.dt, 1); save(); renderTrading(); } });
}
function editTrade(i) {
  const t = i >= 0 ? S.trades[i] : { date: todayISO(), market: 'BTC/USDT', setup: '', side: 'Long', entry: '', stop: '', target: '', size: '', r: '', kept: 'Yes', lesson: '' };
  const f = (k, l, type = 'text') => `<label>${l}</label><input id="t_${k}" type="${type}" value="${esc(t[k])}" ${type === 'text' ? '' : 'step="any"'}>`;
  sheet(`<h2 style="--acc:var(--tr)">${i >= 0 ? 'Edit' : 'New'} paper trade</h2>${f('date', 'Date', 'date')}${f('market', 'Market')}
   <label>Setup / reason (before entry)</label><textarea id="t_setup">${esc(t.setup)}</textarea>
   <label>Side</label><select id="t_side"><option ${t.side === 'Long' ? 'selected' : ''}>Long</option><option ${t.side === 'Short' ? 'selected' : ''}>Short</option></select>
   <div class="grid2">${f('entry', 'Entry', 'number')}${f('stop', 'Stop', 'number')}${f('target', 'Target', 'number')}${f('size', 'Size (units)', 'number')}</div>
   <div id="riskLine" class="small" style="margin-top:8px"></div>
   <div class="grid2">${f('r', 'Result (R)', 'number')}<div><label>Rules kept?</label><select id="t_kept"><option ${t.kept === 'Yes' ? 'selected' : ''}>Yes</option><option ${t.kept === 'No' ? 'selected' : ''}>No</option></select></div></div>
   <label>Lesson</label><textarea id="t_lesson">${esc(t.lesson)}</textarea>
   <div class="row" style="margin-top:14px"><button class="btn primary" id="saveTrade">Save</button><button class="btn" onclick="closeSheet()">Cancel</button></div>`);
  const upd = () => { const o = { entry: $('#t_entry').value, stop: $('#t_stop').value, size: $('#t_size').value }; const rp = riskPct(o);
    $('#riskLine').innerHTML = o.entry && o.stop && o.size ? `Risk: <b class="${rp > 1 ? 'warn' : 'good'}">${rp.toFixed(2)}%</b> of the paper balance ${rp > 1 ? '· above the 1% rule, reduce the size' : '· within the 1% rule'}` : 'Enter entry, stop and size to see the risk.'; };
  ['entry', 'stop', 'size'].forEach(k => $('#t_' + k).oninput = upd); upd();
  $('#saveTrade').onclick = () => { const o = {}; ['date', 'market', 'setup', 'side', 'entry', 'stop', 'target', 'size', 'r', 'kept', 'lesson'].forEach(k => o[k] = $('#t_' + k).value.trim());
    if (!o.setup) return toast('Write the reason before entry'); if (!o.stop) return toast('No stop, no trade');
    if (i >= 0) S.trades[i] = o; else S.trades.push(o); save(); closeSheet(); renderTrading(); };
}

/* ---------------- GUIDE ---------------- */
let guideTab = 'how';
function renderGuide() {
  const G = P.guide, tabs = [['how', 'How it works'], ['python', 'Python'], ['dsa', 'DSA'], ['trade', 'Trading'], ['breaks', 'Breaks']];
  let h = `<h1>Study guide</h1><div class="seg" style="overflow-x:auto">${tabs.map(([k, l]) => `<button class="${guideTab === k ? 'on' : ''}" data-gt="${k}">${l}</button>`).join('')}</div>`;
  if (guideTab === 'how') {
    h += `<h2>Assumptions</h2><ul class="list">${G.assumptions.map(a => `<li>${esc(a)}</li>`).join('')}</ul>
    <h2>The daily routine</h2>${table(['Slot', 'Time', 'Track', 'What happens'], G.routine.map(r => r.map(esc)))}
    <h2>A sample day</h2>${table(['Time', 'Block'], G.sampleDay.map(r => r.map(esc)))}
    <h2 style="--acc:var(--vio)">Revision: 1 day, 1 week, 1 month</h2>${table(['When', 'Time', 'What you do'], G.revision.map(r => r.map(esc)))}
    <h2 style="--acc:var(--vio)">Monthly self-tests</h2>${table(['Score', 'Meaning', 'Do this'], G.selfTest.map(r => r.map(esc)))}
    <h2 style="--acc:var(--vio)">The 45-minute minimum day</h2>${table(['Time', 'Track', 'The minimum'], G.minimumDay.map(r => r.map(esc)))}<ul class="list">${G.minimumRules.map(a => `<li>${esc(a)}</li>`).join('')}</ul>
    <h2>Rules that keep the plan alive</h2><ol style="line-height:1.7;padding-left:20px">${G.rules.map(r => `<li>${esc(r)}</li>`).join('')}</ol>
    <h2>Friday review</h2>${checklist('fridaytemplate', G.friday)}`;
  }
  if (guideTab === 'python') {
    h += G.phases.map(p => `<div class="card glow" style="--acc:var(--py);border-left:5px solid var(--py)"><div class="kicker">Phase ${p.n}</div><b style="font-size:17px">${esc(p.name)}</b>
      <div class="small muted" style="margin:4px 0">${esc(p.books)}: ${esc(p.topics)}</div><ul class="small" style="padding-left:18px;line-height:1.6">${p.items.map(x => `<li>${esc(x)}</li>`).join('')}</ul><div class="chip py">${esc(p.outcome)}</div></div>`).join('');
    h += `<h2>What Books 1–7 leave out</h2>${table(['Gap', 'Why employers care', 'Covered in'], G.gaps.map(r => r.map(esc)))}
      <h2>Book 8 · Deep Learning and AI</h2><ol class="small" style="line-height:1.7;padding-left:22px">${G.book8.map(x => `<li>${esc(x)}</li>`).join('')}</ol>`;
  }
  if (guideTab === 'dsa') h += `<p class="muted">One calm hour a day, 1.5 hours once Python is done. Volumes 1–4 cover interviews; 5–6 are for competitive programming.</p>
      <h2 style="--acc:var(--ds)">Codeforces goals</h2>${table(['By the end of', 'Target', 'Rank', 'Looks like'], G.cfGoals.map(r => r.map(esc)))}
      <ul class="list"><li>At most one Codeforces round a week, from Volume 1 Chapter 2.</li><li>Upsolve one problem above your level within 3 days of each round.</li><li>Volume 5 repeats parts of Volume 2, and Volume 6 repeats rerooting: skim those as revision.</li><li>From Phase 3, two LeetCode problems a week in Python.</li></ul>`;
  if (guideTab === 'trade') h += `<h2 style="--acc:var(--tr)">Daily trading time</h2>${table(['Period', 'Daily', 'Why'], G.trading.map(r => r.map(esc)))}
      <h2 style="--acc:var(--tr)">Paper-trading rules</h2><ol style="line-height:1.7;padding-left:20px">${G.paperRules.map(r => `<li>${esc(r)}</li>`).join('')}</ol>
      <div class="card">No real money until the Volume 5 risk exam, around <b>${fmt(SCHED.m.money)}</b>.</div>`;
  if (guideTab === 'breaks') {
    const rows = EID.filter(([, a]) => a <= SCHED.end).map(([n, a, b]) => [fmt(a) + ' – ' + fmt(b), n + ' (expected)', 'Fully off']);
    const seen = new Set(); let d = new Date(ANCHOR); while (d <= SCHED.end) { if (dayType(d) === 'Catch-up') { const w = weekOf(d); if (!seen.has(w)) { seen.add(w); rows.push([fmt(d) + ' – ' + fmt(addDays(d, 5)), 'Catch-up week', 'Finish, revise, self-test']); } } d = addDays(d, 1); }
    rows.sort((x, y) => new Date(x[0].split(' – ')[0]) - new Date(y[0].split(' – ')[0]));
    h += `<p class="muted">Eid dates depend on the moon sighting and can move by a day. Every ninth week is a catch-up week.</p>${table(['Dates', 'What', 'Do'], rows.map(r => r.map(esc)))}`;
  }
  view.innerHTML = h;
  view.querySelectorAll('[data-gt]').forEach(b => b.onclick = () => { guideTab = b.dataset.gt; renderGuide(); });
  bindChecks();
}

/* ---------------- MORE / SETTINGS ---------------- */
function renderMore() {
  view.innerHTML = `<h1>More</h1><p class="lede">Everything else in your journey, ${esc(userName())}.</p><div class="morelist"><a href="#/search" style="--c:var(--sky)"><span class="ic"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg></span><div><b>Search the plan</b><div class="small muted">Find any topic, section or day</div></div></a><a href="#/career" style="--c:var(--gold)"><span class="ic"><svg viewBox="0 0 24 24"><rect x="3" y="7.5" width="18" height="12.5" rx="2.5"/><path d="M8.5 7.5V5.5a2 2 0 012-2h3a2 2 0 012 2v2M3 13h18"/></svg></span><div><b>Career kit</b><div class="small muted">Roles, applications, projects, freelancing, interviews</div></div></a><a href="#/calendar" style="--c:var(--py)"><span class="ic"><svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg></span><div><b>Calendar</b><div class="small muted">Month view with Fridays, Eid and catch-up weeks</div></div></a><a href="#/review" style="--c:var(--vio)"><span class="ic"><svg viewBox="0 0 24 24"><path d="M4 20h4l10.5-10.5a2.8 2.8 0 00-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg></span><div><b>Monthly review</b><div class="small muted">Self-test scores and reflection</div></div></a><a href="#/trading" style="--c:var(--tr)"><span class="ic"><svg viewBox="0 0 24 24"><path d="M3 17l5-5 4 4 8-9"/><path d="M15 7h5v5"/></svg></span><div><b>Trading journal</b><div class="small muted">Paper trades with the 1% rule built in</div></div></a><a href="#/guide" style="--c:var(--gold)"><span class="ic"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/></svg></span><div><b>Study guide</b><div class="small muted">Routine, rules, revision, phases and breaks</div></div></a><a href="#/settings" style="--c:var(--ds)"><span class="ic"><svg viewBox="0 0 24 24"><path d="M12 3v3M12 18v3M4.2 7.5l2.6 1.5M17.2 15l2.6 1.5M4.2 16.5l2.6-1.5M17.2 9l2.6-1.5"/><circle cx="12" cy="12" r="3.5"/></svg></span><div><b>Backup and settings</b><div class="small muted">Export, import and missed days</div></div></a><a href="v8/index.html" style="--c:#6C77AA"><span class="ic"><svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 108-8 8 8 0 00-6 2.7"/><path d="M4 4v4h4"/></svg></span><div><b>Old Comeback OS (V8)</b><div class="small muted">Tasks, grades, flashcards and older records, same data</div></div></a></div>`;
}
const THEMES = [['gold', 'Gold night', ['#0B0D17', '#F5C86A', '#9C8CFF', '#5FD6B5']], ['ember', 'Ember', ['#0E0B0A', '#FF8A4C', '#FFB36B', '#E86A5F']],
  ['ocean', 'Ocean', ['#061219', '#3DDBC9', '#5AA9FF', '#FFB86B']], ['violet', 'Violet', ['#0D0A1A', '#B49BFF', '#FF8FC7', '#5FE3B4']], ['day', 'Daylight', ['#F5F3EE', '#C98A12', '#5B5BD6', '#12A37A']]];
function applyTheme() { const t = (S && S.settings.theme) || 'gold'; if (t === 'gold') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#0B0D17'; }
function renderSettings() {
  view.innerHTML = `<h1>Settings</h1>
  <div class="card"><label style="margin-top:0">Your name</label><input id="nm" value="${esc(userName())}"></div>
  <div class="card"><label style="margin-top:0">Colour theme</label><div class="themes">${THEMES.map(([k, n, sw]) => `<button class="theme ${((S.settings.theme || 'gold') === k) ? 'on' : ''}" data-theme-pick="${k}" style="background:${sw[0]};color:${k === 'day' ? '#1B1B2F' : '#F3F1EA'}"><div class="sw">${sw.slice(1).map(c => `<i style="background:${c}"></i>`).join('')}</div><b>${n}</b></button>`).join('')}</div></div>
  <div class="card"><b>Backup</b><p class="small muted">Saves everything in the app’s database, including data from older Comeback OS versions, to one JSON file.</p>
    <div class="row wrap"><button class="btn primary" id="exp">Export backup</button><label class="btn" style="margin:0;color:var(--ink)">Import backup<input type="file" id="imp" accept=".json" class="hidden"></label></div></div>
  <div class="card"><b>Missed days</b><p class="small muted">${S.missed.length} study day(s) marked as missed. Each one moves the rest of the plan one study day later.</p>
    <label>Mark a range as missed (illness, travel)</label><div class="grid2"><input type="date" id="m1"><input type="date" id="m2"></div>
    <div class="row wrap" style="margin-top:10px"><button class="btn" id="mrange">Mark range</button><button class="btn danger" id="mclear">Clear all missed days</button></div></div>
  <div class="card"><b>About</b><p class="small muted">Comeback OS · The Whole Journey ${P.version}. Plan starts ${fmt(START)}. Works offline once opened. Data stays on this device unless you export it.</p></div>`;
  $('#nm').oninput = e => { S.settings.name = e.target.value; save(); };
  view.querySelectorAll('[data-theme-pick]').forEach(b => b.onclick = () => { S.settings.theme = b.dataset.themePick; save(); applyTheme(); renderSettings(); });
  $('#exp').onclick = async () => { const all = await DB.all(); const blob = new Blob([JSON.stringify({ app: 'comeback-os', exported: new Date().toISOString(), kv: all }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `comeback-backup-${todayISO()}.json`; a.click(); toast('Backup downloaded'); };
  $('#imp').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const j = JSON.parse(await f.text()); const kv = j.kv || j;
      if (!confirm(`Import ${Object.keys(kv).length} item(s)? Existing items with the same keys are replaced.`)) return;
      for (const [k, v] of Object.entries(kv)) await DB.set(k, v); S = (await DB.get(KEY)) || S; schedule(); toast('Backup imported'); route(); } catch { toast('That file is not a valid backup'); } };
  $('#mrange').onclick = () => { const a = $('#m1').value, b = $('#m2').value; if (!a || !b) return toast('Pick both dates'); let d = parse(a), n = 0;
    while (d <= parse(b)) { const k = iso(d); if (dayType(d) === 'Study' && !S.missed.includes(k)) { S.missed.push(k); n++; } d = addDays(d, 1); }
    save(); schedule(); toast(`${n} study day(s) moved forward`); renderSettings(); };
  $('#mclear').onclick = () => { if (confirm('Clear all missed days? The plan goes back to the original dates.')) { S.missed = []; save(); schedule(); renderSettings(); } };
}

/* ---------------- search ---------------- */
function openSearch() {
  sheet(`<h2>Search the plan</h2><input id="q" placeholder="e.g. pandas, binary search, RSI, Power BI" autofocus><div id="qr" style="margin-top:10px"></div>`);
  const q = $('#q'); q.focus();
  q.oninput = () => { const s = q.value.trim().toLowerCase(); if (s.length < 2) { $('#qr').innerHTML = ''; return; } const out = [];
    P.seq.forEach((it, i) => { const txt = [it.a, it.b, it.d, it.t].filter(Boolean).join(' · '); if (txt.toLowerCase().includes(s)) out.push(i); });
    $('#qr').innerHTML = out.slice(0, 40).map(i => { const it = P.seq[i]; const hit = [it.a, it.b, it.d, it.t].filter(x => x && x.toLowerCase().includes(s))[0];
      return `<button class="btn block" style="margin:5px 0" data-q="${iso(SCHED.dateOf[i])}"><b>${fmtS(SCHED.dateOf[i])}</b> · ${esc(hit.slice(0, 90))}</button>`; }).join('') || '<div class="empty">Nothing found.</div>';
    $('#qr').querySelectorAll('[data-q]').forEach(b => b.onclick = () => { cursor = b.dataset.q; closeSheet(); location.hash = '#/today'; renderToday(); }); };
}

/* ---------------- router ---------------- */
const ROUTES = { search: () => { renderMore(); openSearch(); }, focus: renderFocus, today: renderToday, journey: renderJourney, books: renderBooks, career: renderCareer, more: renderMore, calendar: renderCalendar, review: renderReview, trading: renderTrading, guide: renderGuide, settings: renderSettings };
const TABOF = { search: 'more', review: 'more', trading: 'more', guide: 'more', settings: 'more' };
function go(h) { location.hash = h; }
function route() {
  clearInterval(focusTick);
  const r = (location.hash.replace('#/', '') || 'today').split('/')[0];
  (ROUTES[r] || renderToday)();
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === (TABOF[r] || r)));
  view.focus({ preventScroll: true });
}
window.addEventListener('hashchange', () => { route(); scrollTo(0, 0); });


(async function init() {
  await DB.open();
  S = (await DB.get(KEY)) || blank();
  applyTheme();
  const b = blank(); for (const k of Object.keys(b)) if (S[k] === undefined) S[k] = b[k];
  schedule();
  save();
  route();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
  }
})();
