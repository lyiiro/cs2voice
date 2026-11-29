// Interactive sample on the start screen: the real list rows and player
// (makePlayer) on a made-up match, plus a short walkthrough that plays by itself
// until the visitor touches it and then hands over control.
import { t } from './i18n.js';
import { PALETTE } from './state.js';
import { $, el, clock, periodRow, teamHead, setOn } from './ui.js';
import { makePlayer, renderRangeList } from './player.js';

const BINS = 20;          // waveform peak bins per second of sample audio
const TICK_RATE = 64;
const TEAM = 'Team A';
const START_DELAY_MS = 3000; // let the visitor look at the page before it moves

const PLAYERS = ['Player 1', 'Player 2', 'Player 3', 'Player 4', 'Player 5']
  .map((name, i) => ({ id: `s${i + 1}`, name, color: PALETTE[i] }));
const ALL_IDS = PLAYERS.map(p => p.id);

// Periods in demo time, shaped like the match model the real lists render.
const PERIODS = [
  { id: 0, kind: 'warmup', label: 'Warmup', start: 12, length: 30, allTalk: false },
  { id: 1, kind: 'round', number: 6, start: 1702, length: 34, scoreCT: 4, scoreT: 2, winner: 'CT', reason: 'Ts eliminated' },
  { id: 2, kind: 'round', number: 7, start: 1880, length: 38, scoreCT: 4, scoreT: 3, winner: 'T', reason: 'bomb exploded' },
  { id: 3, kind: 'break', number: 12, label: 'Halftime', start: 2950, length: 20, allTalk: true },
  { id: 4, kind: 'round', number: 13, start: 3010, length: 30, scoreCT: 7, scoreT: 6, winner: 'CT', reason: 'bomb defused' },
];
const periodById = Object.fromEntries(PERIODS.map(p => [p.id, p]));

// Who talks when, per period: [player index, start s, end s, loudness 0..1].
// Player 3 is the loud one the walkthrough reports.
const VOICE = {
  0: [[0, 2, 6, 0.5], [1, 5, 9, 0.4], [3, 14, 19, 0.6], [4, 22, 27, 0.45]],
  1: [[1, 3, 7, 0.5], [2, 8, 14, 0.85], [0, 16, 19, 0.5], [4, 24, 30, 0.55]],
  2: [[0, 2, 6, 0.55], [1, 5, 9, 0.45], [2, 11, 16, 0.9], [2, 17, 25, 0.95], [3, 20, 23, 0.4], [0, 27, 30, 0.6], [4, 31, 36, 0.5]],
  3: [[2, 1, 7, 0.9], [0, 6, 10, 0.5], [1, 12, 17, 0.45]],
  4: [[3, 2, 6, 0.5], [2, 7, 13, 0.85], [4, 15, 20, 0.5], [1, 22, 27, 0.45]],
};

const lookup = {
  color: id => (PLAYERS.find(p => p.id === id) || {}).color,
  name: id => (PLAYERS.find(p => p.id === id) || {}).name || id,
  period: id => periodById[id],
};

const S = freshState();
function freshState() {
  return {
    tab: 'report',
    periods: new Set([2]), // Round 7 ready to play the moment the page shows
    audio: new Set(ALL_IDS),
    reported: new Set(),
    marks: [],
    cuts: [],
  };
}
function resetState() { Object.assign(S, freshState()); }

let reportPlayer = null;
let cutPlayer = null;
let built = false;
let silentClip = ''; // blob URL of silent audio, long enough for every selection

// ---------- sample data ----------

const pidx = id => PLAYERS.findIndex(p => p.id === id);

function talkIn(periodId, ids) {
  const want = new Set(ids.map(pidx));
  return (VOICE[periodId] || []).filter(v => want.has(v[0])).reduce((sum, v) => sum + v[2] - v[1], 0);
}

function peaksFor(periodId, idx) {
  const p = periodById[periodId];
  const out = new Uint8Array(Math.round(p.length * BINS));
  for (const [who, s, e, amp] of VOICE[periodId] || []) {
    if (who !== idx) continue;
    for (let b = Math.floor(s * BINS); b < Math.min(out.length, Math.ceil(e * BINS)); b++) {
      const rel = (b / BINS - s) / (e - s);
      const env = Math.pow(Math.max(0, Math.sin(rel * Math.PI)), 0.5);
      const jitter = 0.55 + 0.45 * Math.abs(Math.sin(b * 1.7 + idx * 2.3) * Math.sin(b * 0.31 + idx));
      out[b] = Math.max(out[b], Math.round(13 + amp * env * jitter * 242));
    }
  }
  return out;
}

// One silent 8 kHz WAV as long as all sample periods together, so ▶ and the
// playhead behave like the real player until a recorded sample replaces it.
// The player stops at the preview's own duration, so shorter selections share it.
function silentUrl() {
  if (silentClip) return silentClip;
  const rate = 8000;
  const n = Math.ceil(PERIODS.reduce((sum, p) => sum + p.length, 0)) * rate;
  const buf = new ArrayBuffer(44 + n);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  str(36, 'data'); v.setUint32(40, n, true);
  new Uint8Array(buf, 44).fill(128);
  silentClip = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  return silentClip;
}

function selectedPeriods() {
  return PERIODS.filter(p => S.periods.has(p.id));
}

/** A preview shaped like the worker's Preview result (full-round timing). */
function buildPreview() {
  const periods = selectedPeriods();
  const players = PLAYERS.filter(p => S.audio.has(p.id)).map(p => p.id);
  if (!periods.length || !players.length) return null;
  const segments = [];
  let out = 0;
  for (const p of periods) {
    segments.push({ period: p.id, out, len: p.length, demo: p.start });
    out += p.length;
  }
  const peakBytes = players.map(id => {
    const parts = periods.map(p => peaksFor(p.id, pidx(id)));
    const all = new Uint8Array(parts.reduce((n, a) => n + a.length, 0));
    let o = 0;
    for (const a of parts) { all.set(a, o); o += a.length; }
    return all;
  });
  return { duration: out, segments, wavePlayers: players, peakBytes, url: silentUrl() };
}

// ---------- English report in the same layout as internal/report ----------

function fileLabel(p) {
  if (p.kind === 'round') return `R${String(p.number).padStart(2, '0')}`;
  return p.kind === 'break' ? 'halftime' : 'warmup';
}

function periodLong(p) {
  if (p.kind === 'round') return `Round ${p.number} (Team A ${p.scoreCT} - ${p.scoreT} Team B after the round)`;
  return p.allTalk ? `${p.label} (all-talk)` : p.label;
}

const periodShort = p => (p.kind === 'round' ? `Round ${p.number}` : p.label);

function mergeSpans(spans) {
  const out = [];
  for (const sp of spans.slice().sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && sp[0] - last[1] <= 2) last[1] = Math.max(last[1], sp[1]);
    else out.push([...sp]);
  }
  return out;
}

function reportFiles() {
  const audio = PLAYERS.filter(p => S.audio.has(p.id)).map(p => p.id);
  return selectedPeriods()
    .filter(p => talkIn(p.id, audio) > 0)
    .map(p => ({
      period: p,
      name: `${p.allTalk ? 'alltalk' : 'Team-A'}_${fileLabel(p)}.mp3`,
    }));
}

function buildReport() {
  const lines = [];
  const rep = PLAYERS.filter(p => S.reported.has(p.id));
  if (!rep.length) lines.push('Reported player(s): (select the reported player(s))');
  else {
    lines.push('Reported player(s):');
    for (const p of rep) lines.push(`- ${p.name} (SteamID64: 765611…, https://steamcommunity.com/profiles/765611…)`);
  }
  lines.push('Reason: Toxic voice communication', '');
  lines.push('Map: de_mirage — final score Team A 13 - 11 Team B');
  lines.push('Demo: match.dem.zst (CS2 game version 14090)', '');

  const files = reportFiles();
  if (!files.length) {
    lines.push('Evidence: (nothing selected to export)');
    return lines.join('\n');
  }
  const fileOf = demoT => files.find(f => demoT >= f.period.start && demoT < f.period.start + f.period.length);
  const audioIdx = new Set(PLAYERS.filter(p => S.audio.has(p.id)).map(p => pidx(p.id)));

  if (S.marks.length) {
    lines.push('Marked moments (where to listen in the audio files):');
    S.marks.forEach((m, i) => {
      const f = fileOf(m.start);
      if (!f) {
        lines.push(`  #${i + 1} (not in the selected files)`);
        return;
      }
      const p = f.period;
      const a = m.start - p.start;
      const b = Math.min(m.end, p.start + p.length) - p.start;
      lines.push(`  #${i + 1} ${f.name} at ${clock(a)}-${clock(b)}`);
      const who = [...new Set((VOICE[p.id] || [])
        .filter(v => audioIdx.has(v[0]) && v[1] < b && v[2] > a)
        .map(v => PLAYERS[v[0]].name))].sort();
      const tick = Math.round(m.start * TICK_RATE);
      lines.push(`     ${periodShort(p)} (demo ${clock(m.start)}-${clock(m.end)}, tick ${tick})${who.length ? ' - speaking: ' + who.join(', ') : ''}`);
    });
    lines.push('');
  }

  lines.push('Evidence (voice extracted from the match demo; times are positions in each audio file):');
  const others = new Set();
  for (const f of files) {
    const p = f.period;
    lines.push('', `${f.name} (${clock(p.length)})`);
    lines.push(p.allTalk
      ? `  All-talk (both teams could hear each other) — ${periodLong(p)}`
      : `  Voice comms of ${TEAM} (what this team heard) — ${periodLong(p)}`);
    lines.push('  Full round in real time: 0:00 is the round start (freeze time included).');
    let anyone = false;
    for (const pl of PLAYERS) {
      const spans = (VOICE[p.id] || []).filter(v => v[0] === pidx(pl.id) && S.audio.has(pl.id)).map(v => [v[1], v[2]]);
      if (!spans.length) continue;
      if (!S.reported.has(pl.id)) { others.add(pl.name); continue; }
      anyone = true;
      lines.push(`  ${pl.name} speaks at ${mergeSpans(spans).map(s => `${clock(s[0])}-${clock(s[1])}`).join(', ')}`);
    }
    if (!anyone) lines.push("  (the reported player(s) don't speak in this file)");
    const at = S.marks
      .map((m, i) => (fileOf(m.start) === f ? `#${i + 1} at ${clock(m.start - p.start)}-${clock(Math.min(m.end, p.start + p.length) - p.start)}` : ''))
      .filter(Boolean);
    if (at.length) lines.push(`  Marked: ${at.join(', ')}`);
  }
  if (others.size) lines.push('', `Also audible in the clips: ${[...others].sort().join(', ')}.`);
  return lines.join('\n');
}

function fmtCut(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}`;
}

function clipName(c) {
  const p = PERIODS.find(x => c.start >= x.start && c.start < x.start + x.length);
  const who = S.audio.size === 1 ? lookup.name([...S.audio][0]).replace(/\s+/g, '-') : 'Team-A';
  return `${who}_${p ? fileLabel(p) : 'R00'}_${fmtCut(c.start)}-${fmtCut(c.end)}.mp3`;
}

// ---------- rendering ----------

function renderLists() {
  const host = $('#landing-preview');
  const rounds = $('.demo-rounds', host);
  rounds.innerHTML = '';
  for (const p of PERIODS) {
    const talk = talkIn(p.id, ALL_IDS);
    const row = periodRow(p, S.periods.has(p.id), talk, on => {
      on ? S.periods.add(p.id) : S.periods.delete(p.id);
      refresh();
    });
    row.dataset.period = p.id;
    rounds.append(row);
  }

  const list = $('.demo-players', host);
  list.innerHTML = '';
  const report = S.tab === 'report';
  if (report) {
    const names = el('div', 'colnames');
    names.append(el('span', '', t('right.colAudio')), el('span', 'grow', ''), el('span', '', t('right.colReport')));
    list.append(names);
  }
  list.append(teamHead(TEAM, ALL_IDS, S.audio, () => { renderLists(); refresh(); },
    report ? t('right.inAudio', { n: S.audio.size, total: ALL_IDS.length }) : t('left.listening')));
  for (const pl of PLAYERS) {
    const on = S.audio.has(pl.id);
    const row = el('div', 'row' + (on ? ' on' : ''));
    row.dataset.player = pl.id;
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = on;
    cb.setAttribute('aria-label', pl.name);
    const dot = el('span', 'dot');
    dot.style.background = pl.color;
    const talk = PERIODS.reduce((sum, p) => sum + talkIn(p.id, [pl.id]), 0);
    row.append(cb, dot, el('span', 'pname', pl.name), el('span', 'talk' + (talk > 0 ? ' has' : ''), talk > 0 ? clock(talk) : '—'));
    const toggle = () => {
      on ? S.audio.delete(pl.id) : S.audio.add(pl.id);
      if (!S.audio.has(pl.id)) S.reported.delete(pl.id);
      renderLists();
      refresh();
    };
    if (report) {
      const rep = S.reported.has(pl.id);
      const flag = el('button', 'flag' + (rep ? ' on' : ''), rep ? t('right.reported') : t('right.report'));
      flag.type = 'button';
      flag.title = t('right.reportTip');
      flag.onclick = ev => {
        ev.stopPropagation();
        if (rep) S.reported.delete(pl.id);
        else { S.reported.add(pl.id); S.audio.add(pl.id); }
        renderLists();
        refresh();
      };
      row.append(flag);
    }
    cb.onclick = ev => { ev.stopPropagation(); toggle(); };
    row.onclick = toggle;
    list.append(row);
  }
}

function renderOutput() {
  const host = $('#landing-preview');
  const out = $('.preview-output', host);
  out.innerHTML = '';
  const head = el('div', 'preview-outhead');
  if (S.tab === 'report') {
    head.append(el('span', '', t('landing.outputReport')), el('span', 'preview-pill', 'MP3 · .zip'));
    out.append(head, el('pre', 'preview-report', buildReport()));
  } else {
    head.append(el('span', '', t('landing.outputClips')), el('span', 'preview-pill cut', t('landing.clipsZip', { n: S.cuts.length })));
    const clips = el('div', 'preview-clips');
    if (!S.cuts.length) clips.append(el('div', 'preview-cliprow dim', t('cut.noRanges')));
    S.cuts.forEach((c, i) => {
      const row = el('div', 'preview-cliprow');
      row.append(
        el('span', 'cutrange-idx', `#${i + 1}`),
        el('span', 'preview-clipname', clipName(c)),
        el('span', 'preview-clipdur', `${Math.max(1, Math.round(c.end - c.start))}s`),
      );
      clips.append(row);
    });
    out.append(head, clips);
  }
}

function renderCutList() {
  renderRangeList($('#landing-preview .demo-cutlist'), S.cuts, {
    player: cutPlayer,
    emptyText: t('cut.noRanges'),
    removeKey: 'cut.remove',
    onRemove: c => setCuts(S.cuts.filter(o => o !== c)),
  });
}

function setMarks(list) {
  S.marks = list.slice().sort((a, b) => a.start - b.start);
  reportPlayer.marksChanged();
  renderOutput();
}

function setCuts(list) {
  S.cuts = list.slice().sort((a, b) => a.start - b.start);
  cutPlayer.marksChanged();
  renderCutList();
  renderOutput();
}

function refresh() {
  const pv = buildPreview();
  const player = S.tab === 'report' ? reportPlayer : cutPlayer;
  player.set(pv, pv ? '' : t('left.selectSome'));
  if (S.tab === 'cut') renderCutList();
  renderOutput();
}

function renderTabs() {
  const host = $('#landing-preview');
  for (const b of host.querySelectorAll('.demo-tabs button')) setOn(b, b.dataset.tab === S.tab);
  $('.demo-report', host).classList.toggle('hidden', S.tab !== 'report');
  $('.demo-cut', host).classList.toggle('hidden', S.tab !== 'cut');
}

function setTab(tab) {
  S.tab = tab;
  renderTabs();
  renderLists();
  refresh();
}

function build() {
  const host = $('#landing-preview');
  host.innerHTML = '';
  const head = el('div', 'preview-head');
  const titleWrap = el('div', 'preview-titlewrap');
  titleWrap.append(el('span', 'preview-badge'), el('span', 'preview-meta'));
  const tabs = el('div', 'seg demo-tabs');
  for (const tab of ['report', 'cut']) {
    const b = el('button');
    b.type = 'button';
    b.dataset.tab = tab;
    b.onclick = () => setTab(tab);
    tabs.append(b);
  }
  head.append(titleWrap, tabs);
  const status = el('div', 'demo-status hint');
  status.setAttribute('role', 'status');

  const cols = el('div', 'cols');
  const rc = el('div', 'col');
  rc.append(el('div', 'col-head demo-roundshead'), el('div', 'list demo-rounds'));
  const pc = el('div', 'col');
  pc.append(el('div', 'col-head demo-playershead'), el('div', 'list demo-players'));
  cols.append(rc, pc);

  const rep = el('div', 'demo-report');
  const repPlayer = el('div', 'player');
  rep.append(repPlayer);
  const cut = el('div', 'demo-cut hidden');
  const cutPlayerBox = el('div', 'player');
  const cutList = el('div', 'cutranges');
  cutList.append(el('div', 'cutranges-head demo-cuthead'), el('div', 'cutranges-list demo-cutlist'));
  cut.append(cutPlayerBox, cutList);

  const cursor = el('div', 'demo-cursor hidden');
  cursor.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 2l13 7.5-5.6 1.4L8 17z" fill="currentColor" stroke="var(--bg)" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  host.append(head, status, cols, rep, cut, el('div', 'preview-output'), cursor);

  reportPlayer = makePlayer(repPlayer, { lookup, marks: { list: () => S.marks, set: setMarks } });
  cutPlayer = makePlayer(cutPlayerBox, { lookup, cuts: { list: () => S.cuts, set: setCuts } });
  built = true;
}

// Fixed labels, filled again on a language change (the sample is built once so
// its two players stay the same objects).
function retitle() {
  const host = $('#landing-preview');
  $('.preview-badge', host).textContent = t('landing.badge');
  $('.preview-meta', host).textContent = t('landing.matchMeta');
  for (const b of host.querySelectorAll('.demo-tabs button')) b.textContent = t(b.dataset.tab === 'report' ? 'tab.report' : 'tab.cut');
  $('.demo-roundshead', host).textContent = t('common.rounds');
  $('.demo-playershead', host).textContent = t('common.players');
  $('.demo-cuthead', host).textContent = t('cut.rangesTitle');
}

/** Render the sample on the start screen (also called on language change). */
export function renderLanding() {
  if (!$('#landing-preview')) return;
  if (!built) build();
  retitle();
  reportPlayer.redraw();
  cutPlayer.redraw();
  renderTabs();
  renderLists();
  refresh();
  renderStatus();
}

/** Redraw the sample (theme change or returning to the start screen). */
export function redrawLanding() {
  if (!built) return;
  reportPlayer.redraw();
  cutPlayer.redraw();
  if (!demoVisible()) return;
  startAttract();
}

// ---------- walkthrough (attract mode) ----------

// The walkthrough plays once per visit. It ends for good when it finishes or
// when the visitor clicks inside the sample; switching to another window or tab
// only pauses it until they come back.
let run = null;          // the walkthrough in progress: { stop: true } cancels it
let done = false;        // it already played or the visitor took over
let away = false;        // the window lost focus (alt-tab): hold still
const reducedMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

function demoVisible() {
  const empty = $('#empty');
  return !!empty && !empty.classList.contains('hidden') && !document.hidden;
}

function renderStatus() {
  const s = $('#landing-preview .demo-status');
  if (s) s.textContent = run ? t('landing.watching') : t('landing.yourTurn');
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Wait while the visitor is in another window or tab, then go on.
async function holdWhileAway(ctl) {
  while (away || !demoVisible()) {
    if (ctl.stop) throw ctl;
    await sleep(200);
  }
}

async function pause(ctl, ms) {
  let left = ms;
  while (left > 0) {
    if (ctl.stop) throw ctl;
    await holdWhileAway(ctl);
    const step = Math.min(120, left);
    await sleep(step);
    left -= step;
  }
  if (ctl.stop) throw ctl;
}

let cursorAt = null; // { x, y } inside the card, once the cursor has appeared

function pointIn(target, fx, fy) {
  const h = $('#landing-preview').getBoundingClientRect();
  const r = target.getBoundingClientRect();
  return { x: r.left - h.left + r.width * fx, y: r.top - h.top + r.height * fy };
}

function placeCursor(p) {
  const cur = $('#landing-preview .demo-cursor');
  cur.classList.remove('hidden');
  cur.style.transform = `translate(${p.x}px, ${p.y}px)`;
  cursorAt = p;
}

const easeInOut = x => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

// Glide like a hand on a mouse: a slight arc instead of a straight line, slow
// at both ends, and longer trips take a little longer.
async function moveTo(ctl, target, fx = 0.5, fy = 0.5) {
  if (!target) return;
  const to = pointIn(target, fx, fy);
  const card = $('#landing-preview').getBoundingClientRect();
  const from = cursorAt || { x: card.width * 0.92, y: card.height * 0.9 };
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  const bend = dist * 0.12;
  const ctrl = { x: (from.x + to.x) / 2 - (dy / (dist || 1)) * bend, y: (from.y + to.y) / 2 + (dx / (dist || 1)) * bend };
  const ms = Math.min(1100, 450 + dist * 1.1);
  await holdWhileAway(ctl);
  const t0 = performance.now();
  for (;;) {
    if (ctl.stop) throw ctl;
    const k = Math.min(1, (performance.now() - t0) / ms);
    const e = easeInOut(k);
    const u = 1 - e;
    placeCursor({
      x: u * u * from.x + 2 * u * e * ctrl.x + e * e * to.x,
      y: u * u * from.y + 2 * u * e * ctrl.y + e * e * to.y,
    });
    if (k >= 1) break;
    await new Promise(r => requestAnimationFrame(r));
  }
}

async function press(ctl) {
  const cur = $('#landing-preview .demo-cursor');
  cur.classList.add('press');
  await pause(ctl, 150);
  cur.classList.remove('press');
}

// Drag across a lane from fraction a to b of the preview, growing the range
// as the cursor moves, the way a real drag looks.
async function dragRange(ctl, lane, player, a, b, apply) {
  const span = player.fileSpan();
  if (!span) return;
  const dur = player.previewDuration();
  const toDemo = f => span.start + f * dur; // full-round sample: one period, no gaps
  await moveTo(ctl, lane, a);
  await pause(ctl, 250);
  await press(ctl);
  const ms = 1100;
  const t0 = performance.now();
  for (;;) {
    if (ctl.stop) throw ctl;
    const k = Math.min(1, (performance.now() - t0) / ms);
    const f = a + (b - a) * easeInOut(k);
    placeCursor(pointIn(lane, f, 0.5));
    apply({ start: toDemo(a), end: toDemo(f) });
    if (k >= 1) break;
    await pause(ctl, 30);
  }
}

// The sample opens on Round 7 ready to play; the walkthrough then plays it,
// reports the loud player and marks the moment, so the report fills in.
async function walkthrough(ctl) {
  const host = $('#landing-preview');
  const q = sel => $(sel, host);
  await pause(ctl, START_DELAY_MS);

  await moveTo(ctl, q('.demo-report .play'));
  await pause(ctl, 250);
  await press(ctl);
  for (let i = 1; i <= 30; i++) { reportPlayer.seekTo(i * 0.4); await pause(ctl, 70); }
  await pause(ctl, 400);

  await moveTo(ctl, q('.demo-players [data-player="s3"] .flag'));
  await pause(ctl, 300);
  await press(ctl);
  S.reported.add('s3');
  renderLists();
  refresh();
  await pause(ctl, 900);

  const base = [...S.marks];
  await dragRange(ctl, q('.demo-report .marklane'), reportPlayer, 0.29, 0.66, m => setMarks([...base, m]));
  await pause(ctl, 1500);
}

async function startAttract() {
  if (run || done || !built || !demoVisible()) return;
  if (reducedMotion()) {
    done = true;
    showStatic();
    renderStatus();
    return;
  }
  const ctl = { stop: false };
  run = ctl;
  renderStatus();
  try {
    await walkthrough(ctl);
  } catch (e) {
    if (e !== ctl) throw e;
  } finally {
    done = true;
    run = null;
    const cur = $('#landing-preview .demo-cursor');
    if (cur) cur.classList.add('hidden');
    renderStatus();
  }
}

function stopWalkthrough() {
  done = true;
  if (run) run.stop = true;
}

/** End the walkthrough for good, e.g. when a demo is opened. */
export const stopLanding = stopWalkthrough;

// Reduced motion: no walkthrough, just a filled-in sample to try.
function showStatic() {
  resetState();
  S.periods.add(2);
  S.reported.add('s3');
  setTab('report');
  const sp = reportPlayer.fileSpan();
  if (sp) setMarks([{ start: sp.start + 11, end: sp.start + 25 }]);
}

function takeOver(e) {
  if (e.isTrusted) stopWalkthrough();
}

function startWhenShown() {
  if (!done && !run) startAttract();
}

/** Wire static start-screen controls and the walkthrough hand-over. */
export function initLanding() {
  const dropOpen = $('#drop-open');
  if (dropOpen) dropOpen.onclick = () => $('#open').click();

  const host = $('#landing-preview');
  if (!host) return;
  for (const type of ['pointerdown', 'keydown']) host.addEventListener(type, takeOver, true);
  // Alt-tab or another browser tab only pauses it (see holdWhileAway).
  window.addEventListener('blur', () => { away = true; });
  window.addEventListener('focus', () => { away = false; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) startWhenShown(); });
}
