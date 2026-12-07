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
const blank = () => ({ v: 1, done: {}, missed: [], tests: {}, reviews: {}, apps: [], trades: [], checks: {}, projects: {}, settings: { balance: 1000 }, created: todayISO() });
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
function renderToday() {
  const d = parse(cursor), k = cursor, i = SCHED.byDate[k], type = dayType(d);
  const isToday = k === todayISO();
  let h = `<div class="daynav"><button class="btn" data-nav="-1">&#8249;</button>
    <div style="text-align:center"><div class="kicker">${isToday ? 'Today' : (d < parse(todayISO()) ? 'Past day' : 'Upcoming')}</div><b>${WD[d.getDay()]} ${fmt(d)}</b></div>
    <button class="btn" data-nav="1">&#8250;</button></div>`;
  if (!isToday) h += `<div style="text-align:center;margin-top:6px"><button class="btn small ghost" data-nav="0">Back to today</button></div>`;
  if (d < START) h += `<div class="banner cu">The plan starts on ${fmt(START)}. Book 1 Days 1–${P.cal.doneUpto} are already done.</div>`;
  if (S.missed.includes(k)) h += `<div class="banner miss"><b>Marked as missed.</b> This day’s work moved to the next study day. <button class="btn small" data-unmiss="${k}">Undo</button></div>`;
  if (i === undefined && d >= START && !S.missed.includes(k)) {
    if (type === 'Rest') h += `<div class="banner rest"><b>Friday · rest day</b><br>Then a 1-hour weekly review:</div>${checklist('friday.' + k, P.guide.friday)}`;
    else if (type === 'Catch-up') h += `<div class="banner cu"><b>Catch-up week</b><br>No new material. Finish unfinished days, redo wrong answers, take the monthly self-test and fill the monthly review.</div>` + unfinishedList();
    else if (type.startsWith('Eid')) h += `<div class="banner eid"><b>${type} · fully off</b><br>Eid Mubarak. Family first; the plan waits.</div>`;
    else if (d > SCHED.end) h += `<div class="banner cu"><b>The plan is complete.</b> Every day of the journey is behind you.</div>`;
  }
  if (i !== undefined) {
    const it = P.seq[i], g = P.groups[it.g] || { kicker: 'Trading', title: 'Market Mastery' };
    const pct = itemPct(i), mday = S.done[i] && S.done[i].m;
    h += `<div class="card hero glow" style="--acc:${it.p ? 'var(--py)' : it.dv ? 'var(--ds)' : 'var(--tr)'}">
      <div class="row between"><div><div class="kicker">${esc(g.kicker)}</div><div style="font-weight:700;font-size:18px">${esc(g.title)}</div>
      <div class="small muted">Plan day ${i + 1} of ${P.seq.length}${it.p ? ` · Phase ${it.p}` : ''}</div></div>
      <div class="ring" style="--p:${Math.round(pct * 100)};--c:var(--gold)"><b>${Math.round(pct * 100)}%</b></div></div>
      ${mday ? '<div class="chip gold" style="margin-top:8px">Minimum day</div>' : ''}</div>`;
    const rv = it.p ? reviewFor(d) : [];
    const first = it.p && isFirstStudyOfMonth(i);
    if (rv.length || first) {
      h += `<h2 style="--acc:var(--vio)">Start with 10 minutes of review</h2><div class="card">`;
      if (first) h += `<div class="chip vio" style="margin-bottom:8px">Monthly self-test today · 30 min, 20 questions</div>`;
      h += rv.map(([t, n]) => `<div class="row" style="margin:6px 0"><span class="chip vio">${t}</span><span>Day ${n} · ${esc(PYDAYS[n] || '')}</span></div>`).join('') + `</div>`;
    }
    h += `<h2>Today’s plan</h2>`;
    for (const [s, lab, time, c] of slotsOf(it)) {
      let txt = it[s], extra = '';
      if (s === 'd') { extra = ` · Volume ${it.dv}`; }
      if (s === 't') { extra = ` · Volume ${it.tv} · ${it.tm}`; }
      if (s === 'a' && !it.p) continue;
      const done = isDone(i, s);
      h += `<div class="task ${done ? 'done' : ''}" style="--c:${c}"><button class="tick" data-tick="${i}:${s}" aria-label="Mark done">${done ? '&#10003;' : ''}</button>
        <div><div class="lab">${lab}${time ? ' · ' + time : ''}${extra}</div><div class="tt">${esc(txt)}</div></div></div>`;
    }
    if (!it.p && it.dv) h += `<div class="task" style="--c:var(--gold)"><span class="tick" style="border-style:dashed"></span><div><div class="lab">Career · 2 h</div><div class="tt">Applications, a freelance gig or project polish</div></div></div>`;
    if (d.getDay() === 6 && it.dv && !(it.dv === 1 && it.dc < 2)) h += `<div class="chip ds" style="margin:6px 0">Codeforces round tonight? Optional, no pressure.</div>`;
    h += `<div class="row wrap" style="margin-top:14px">
      <button class="btn" data-minday="${i}">${mday ? 'Undo minimum day' : 'Bad day? Do the 45-min minimum'}</button>
      <button class="btn danger" data-miss="${k}">I missed this day</button></div>`;
  }
  h += `<h2>This week</h2>${weekStrip(d)}`;
  view.innerHTML = h;
  view.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => { const n = +b.dataset.nav; cursor = n === 0 ? todayISO() : iso(addDays(parse(cursor), n)); renderToday(); });
  view.querySelectorAll('[data-tick]').forEach(b => b.onclick = () => { const [i, s] = b.dataset.tick.split(':'); toggle(+i, s); renderToday(); });
  view.querySelectorAll('[data-minday]').forEach(b => b.onclick = () => { const i = +b.dataset.minday; S.done[i] ||= {}; S.done[i].m = !S.done[i].m; save(); if (S.done[i].m) showMinimum(); renderToday(); });
  view.querySelectorAll('[data-miss]').forEach(b => b.onclick = () => confirmMiss(b.dataset.miss));
  view.querySelectorAll('[data-unmiss]').forEach(b => b.onclick = () => { S.missed = S.missed.filter(x => x !== b.dataset.unmiss); save(); schedule(); renderToday(); toast('Restored. Later days moved back.'); });
  view.querySelectorAll('[data-day]').forEach(b => b.onclick = () => { cursor = b.dataset.day; renderToday(); scrollTo(0, 0); });
  bindChecks();
}
function isFirstStudyOfMonth(i) { if (i === 0) return false; const a = SCHED.dateOf[i], b = SCHED.dateOf[i - 1]; return a.getMonth() !== b.getMonth(); }
function weekStrip(d) {
  let h = '<div class="grid3" style="grid-template-columns:repeat(7,1fr);gap:5px">';
  const ws = addDays(d, -((d.getDay() + 1) % 7)); // Saturday
  for (let k = 0; k < 7; k++) {
    const x = addDays(ws, k), key = iso(x), i = SCHED.byDate[key], t = dayType(x);
    const p = i !== undefined ? itemPct(i) : 0;
    const cls = S.missed.includes(key) ? 'miss' : t === 'Rest' ? 'rest' : t.startsWith('Eid') ? 'eid' : t === 'Catch-up' ? 'cu' : '';
    h += `<button class="btn ${key === cursor ? 'primary' : ''}" data-day="${key}" style="padding:8px 0;font-size:11px;${cls ? 'opacity:.75' : ''}">${WD[x.getDay()][0]}<br><b>${x.getDate()}</b><br>${i !== undefined ? Math.round(p * 100) + '%' : t === 'Rest' ? 'rest' : t === 'Catch-up' ? 'c-up' : t.startsWith('Eid') ? 'Eid' : '–'}</button>`;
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
  return `<h2>Unfinished days (${rows.length})</h2>` + rows.slice(-30).reverse().map(i => `<button class="btn" style="width:100%;text-align:left;margin:4px 0" data-day="${iso(SCHED.dateOf[i])}">${fmtS(SCHED.dateOf[i])} · ${Math.round(itemPct(i) * 100)}% · ${esc((P.seq[i].a || P.seq[i].d || P.seq[i].t).slice(0, 60))}</button>`).join('');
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
  let h = `<div class="kicker">Part 1</div><h1>Your journey at a glance</h1>
  <div class="grid4" style="margin-top:12px">
    <div class="stat"><b style="color:var(--py)">${Math.round(pyP * 100)}%</b><span>Python track</span></div>
    <div class="stat"><b style="color:var(--ds)">${Math.round(dsP * 100)}%</b><span>DSA track</span></div>
    <div class="stat"><b style="color:var(--tr)">${Math.round(trP * 100)}%</b><span>Trading track</span></div>
    <div class="stat"><b style="color:var(--gold)">${streak()}</b><span>Day streak</span></div></div>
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
  [['Phase 1 · Books 1–4', 1], ['Phase 2 · Books 5–6 + analyst', 2], ['Phase 3 · Book 7 + deploy', 3], ['Phase 4 · Book 8 + AI', 4]].forEach(([l, p]) => rows.push([l, ...span(it => it.p === p), '#3B82F6']));
  rows.push(['DSA & CONTESTS']);
  for (let v = 1; v <= 6; v++) rows.push([`Volume ${v} · ${P.books.find(b => b.id === 'dsa' + v).title}`, ...span(it => it.dv === v), '#F97316']);
  rows.push(['TRADING']);
  for (let v = 1; v <= 10; v++) rows.push([`Volume ${v}${v <= 3 ? ' · ' + P.books.find(b => b.id === 'tr' + v).title : ''}`, ...span(it => it.tv === v), '#10B981']);
  let y = 30, body = '';
  for (const r of rows) {
    if (r.length === 1) { y += 6; body += `<text x="0" y="${y}" font-size="10" fill="#A5B4FC" font-weight="600">${r[0]}</text>`; y += 14; continue; }
    const [l, a, b, c] = r; if (!a) continue;
    body += `<text x="0" y="${y + 4}" font-size="11.5" fill="#D6DCF5">${esc(l.length > 24 ? l.slice(0, 23) + '…' : l)}</text><rect x="${X(a)}" y="${y - 5}" width="${Math.max(X(b) - X(a), 3)}" height="11" rx="5.5" fill="${c}"/>`;
    y += 17;
  }
  let ticks = '';
  for (let yr = START.getFullYear(); yr <= t1.getFullYear(); yr++) for (const mo of [0, 6]) { const d = new Date(yr, mo, 1); if (d < t0 || d > t1) continue; ticks += `<line x1="${X(d)}" x2="${X(d)}" y1="16" y2="${y}" stroke="#26366B"/><text x="${X(d)}" y="12" font-size="9.5" fill="#7C88B8" text-anchor="middle">${MON[mo]} ’${String(yr).slice(2)}</text>`; }
  const now = parse(todayISO()); let you = '';
  if (now >= t0 && now <= t1) you = `<line x1="${X(now)}" x2="${X(now)}" y1="16" y2="${y}" stroke="#F59E0B" stroke-width="2" stroke-dasharray="4 3"/><text x="${X(now) + 4}" y="${y - 2}" font-size="10" fill="#F59E0B" font-weight="700">you are here</text>`;
  let cps = ''; for (const k of ['cp1', 'cp2', 'cp3', 'money']) { const d = SCHED.m[k]; cps += `<path d="M${X(d)} ${y + 2}l5 5l-5 5l-5-5z" fill="#F59E0B"/>`; }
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
    h += `<div class="card glow bk" style="--acc:${c};border-left:5px solid ${c}" data-book="${b.id}">
      <div class="kicker">${b.track === 'py' ? 'Python From Zero to Strong' : b.track === 'dsa' ? 'DSA with C++ & Contest' : 'Market Mastery'} · ${b.track === 'py' ? 'Book' : 'Volume'} ${b.n}</div>
      <div style="font-weight:700;font-size:17px;margin:2px 0 6px">${esc(b.title)}</div>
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
  view.innerHTML = `<h1>More</h1><div class="morelist">
   <a href="#/calendar"><span>&#128197;</span><div><b>Calendar</b><div class="small muted">Month view, Eid and catch-up weeks</div></div></a>
   <a href="#/review"><span>&#9998;</span><div><b>Monthly review</b><div class="small muted">Self-test scores and reflection</div></div></a>
   <a href="#/trading"><span>&#128200;</span><div><b>Trading journal</b><div class="small muted">Paper trades with the 1% rule built in</div></div></a>
   <a href="#/guide"><span>&#128214;</span><div><b>Study guide</b><div class="small muted">Routine, rules, revision, phases, breaks</div></div></a>
   <a href="#/settings"><span>&#9881;</span><div><b>Backup and settings</b><div class="small muted">Export, import, missed days</div></div></a>
   <a href="v8/index.html"><span>&#8634;</span><div><b>Old Comeback OS (V8)</b><div class="small muted">Tasks, grades, flashcards and your older records, same data</div></div></a></div>`;
}
function renderSettings() {
  view.innerHTML = `<h1>Backup and settings</h1>
  <div class="card"><b>Backup</b><p class="small muted">Saves everything in the app’s database, including data from older Comeback OS versions, to one JSON file.</p>
    <div class="row wrap"><button class="btn primary" id="exp">Export backup</button><label class="btn" style="margin:0;color:var(--ink)">Import backup<input type="file" id="imp" accept=".json" class="hidden"></label></div></div>
  <div class="card"><b>Missed days</b><p class="small muted">${S.missed.length} study day(s) marked as missed. Each one moves the rest of the plan one study day later.</p>
    <label>Mark a range as missed (illness, travel)</label><div class="grid2"><input type="date" id="m1"><input type="date" id="m2"></div>
    <div class="row wrap" style="margin-top:10px"><button class="btn" id="mrange">Mark range</button><button class="btn danger" id="mclear">Clear all missed days</button></div></div>
  <div class="card"><b>About</b><p class="small muted">Comeback OS · The Whole Journey ${P.version}. Plan starts ${fmt(START)}. Works offline once opened. Data stays on this device unless you export it.</p></div>`;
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
      return `<button class="btn" style="width:100%;text-align:left;margin:4px 0" data-q="${iso(SCHED.dateOf[i])}"><b>${fmtS(SCHED.dateOf[i])}</b> · ${esc(hit.slice(0, 90))}</button>`; }).join('') || '<div class="empty">Nothing found.</div>';
    $('#qr').querySelectorAll('[data-q]').forEach(b => b.onclick = () => { cursor = b.dataset.q; closeSheet(); location.hash = '#/today'; renderToday(); }); };
}

/* ---------------- router ---------------- */
const ROUTES = { today: renderToday, journey: renderJourney, books: renderBooks, career: renderCareer, more: renderMore, calendar: renderCalendar, review: renderReview, trading: renderTrading, guide: renderGuide, settings: renderSettings };
const TABOF = { calendar: 'more', review: 'more', trading: 'more', guide: 'more', settings: 'more' };
function go(h) { location.hash = h; }
function route() {
  const r = (location.hash.replace('#/', '') || 'today').split('/')[0];
  (ROUTES[r] || renderToday)();
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === (TABOF[r] || r)));
  view.focus({ preventScroll: true });
}
window.addEventListener('hashchange', () => { route(); scrollTo(0, 0); });
$('#searchBtn').onclick = openSearch;

(async function init() {
  await DB.open();
  S = (await DB.get(KEY)) || blank();
  const b = blank(); for (const k of Object.keys(b)) if (S[k] === undefined) S[k] = b[k];
  schedule();
  save();
  route();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
