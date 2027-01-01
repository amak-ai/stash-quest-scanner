import { activeQuests, needsByItem, hideoutNeeds, withPrerequisites, judge, tally, prefer } from './needs.js';
import { StashCounter } from './counter.js';
import { readTasks, nameMatcher, QuestScan } from './quest-reader.js';
import { kappaPlan } from './kappa.js';
import { lootKey } from './lootkeys.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
const link = (text, href) => (/^https:\/\//.test(href) ? el('a', { href, target: '_blank', rel: 'noopener' }, text) : text);
const COLORS = { keep: '#7ddc6f', fir: '#ff9440', loot: '#ffe14d', check: '#6fb8f2', key: '#c58af9', build: '#ff7eb6', junk: '#e2604f', past: '#c3cbcd', extra: '#7ddc6f' };

/* ---------- saved settings ---------- */
const KEY = 'stash-quest-scanner';
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// Progress per game mode: anything of the wrong kind is dropped, so a damaged or foreign entry cannot stop the page.
const perMode = (v, good) => (isObj(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => good(x))) : {});
const PROGRESS = { done: Array.isArray, handed: Array.isArray, profile: isObj, built: isObj };
const readSaved = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return isObj(v) ? v : {}; } catch { return {}; } };
const saved = readSaved(), DEFAULTS = { mode: 'regular', level: 0, faction: 'Any', kappa: false, keys: true, inverse: false, showdone: false, showpast: true, lootkeys: true, maybe: false, hideon: true, gear: false, fps: 2, betaSeen: false };
const state = { ...DEFAULTS };
for (const [k, v] of Object.entries(DEFAULTS)) if (typeof saved[k] === typeof v || (k === 'fps' && Number(saved[k]))) state[k] = saved[k];
if (![1, 2, 4].includes(Number(state.fps))) state.fps = DEFAULTS.fps;
if (!['Any', 'USEC', 'BEAR'].includes(state.faction)) state.faction = DEFAULTS.faction;
state.level = Math.max(0, state.level) || 0;
for (const [k, good] of Object.entries(PROGRESS)) state[k] = perMode(saved[k], good);
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode */ } };
const doneSet = () => new Set(state.done[state.mode] || []);

/* ---------- data ---------- */
let items, data, stations = [], quests = [], needs = new Map(), past = new Map(), any = new Map(), all = new Map(), loot = new Map(), boxes = [], spare = new Set();
const worker = new Worker('worker.js', { type: 'module' });
let ready = false, busy = false, stream = null, counter = null, last = null, pip = null, stopFrames = null;

// on the public site there is nothing the visitor can run
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const FIX = LOCAL ? 'Run "npm run update-data" in the project folder, then reload this page.' : 'Reload the page. If that does not help, try again in a few minutes.';
const canShare = !!navigator.mediaDevices?.getDisplayMedia;
const count = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

// Goals whose items are unknown would stop the page, and can appear while an update is being published.
function dropUnknown(q, known) {
  for (const [mode, list] of Object.entries(q.modes)) q.modes[mode] = list.map((t) => ({ ...t, needs: t.needs.map((n) => ({ ...n, items: n.items.filter((id) => known.has(id)) })).filter((n) => n.items.length) }));
  for (const list of Object.values(q.hideout ?? {})) for (const s of list) for (const l of s.levels) l.needs = l.needs.filter((r) => known.has(r.item));
}

const mirror = (text) => { const n = pip?.document.getElementById('pipstatus'); if (n) n.textContent = text; };
const say = (text, bad = false) => { $('status').textContent = text; $('status').classList.toggle('bad', bad); if (!qscan) mirror(text); };

async function load() {
  try {
    const get = async (f, kind, v = '') => { const r = await fetch(`data/${f}${v}`, { cache: 'no-cache' }); if (!r.ok) throw new Error('missing'); return r[kind](); };
    // the three files belong together: the address of the other two changes with every update, so that no cache
    // on the way can mix an old list with new pictures, which would name items wrongly
    const q = await get('quests.json', 'json'), v = `?v=${encodeURIComponent(q.built)}`;
    const [i, prints] = await Promise.all([get('items.json', 'json', v), get('prints.bin', 'arrayBuffer', v)]);
    dropUnknown(q, new Set(i.map((it) => it.id)));
    items = i; data = q;
    $('built').textContent = `Quest data from ${new Date(q.built).toLocaleDateString()}.`;
    const w = q.wiki, wc = $('wikicheck');
    wc.firstElementChild.textContent = w ? `Checked against the wiki (${w.quests} quests): ${count(w.addedQuests.length, 'quest')} and ${count(w.addedItems.length, 'quest item')} added from there${w.saved ? `. The wiki could not be read completely at the last update, so a copy from ${w.saved} was used` : ''}` : 'The wiki could not be reached at the last update, so quests come from tarkov.dev only';
    wc.lastElementChild.textContent = w ? `Added quests: ${w.addedQuests.join(', ') || 'none'}. Added items: ${w.addedItems.join(', ') || 'none'}.` : 'The next update tries again.';
    for (const o of $('mode').options) o.disabled = !data.modes[o.value];
    if (!Object.hasOwn(data.modes, state.mode)) state.mode = 'regular';
    $('mode').value = state.mode;
    refresh();
    worker.postMessage({ type: 'init', items: items.map(({ short, w, h }) => ({ short, w, h })), prints }, [prints]);
  } catch (e) {
    console.error(e);
    say(`The item data could not be loaded. ${FIX}`, true);
  }
}

// Lists are built anew after every change, which would throw keyboard users back to the top of the page.
function refresh(store = true) {
  const focused = document.activeElement, id = focused?.id, rows = [...document.querySelectorAll('#quests input')], at = rows.indexOf(focused);
  render(store);
  if (!id || focused.isConnected) return;
  const again = $(id) ?? (at < 0 ? null : [...document.querySelectorAll('#quests input')].at(Math.min(at, document.querySelectorAll('#quests input').length - 1)));
  again?.focus({ preventScroll: !!$(id) });
}

function render(store) {
  if (store) save();
  if (!data) return;
  quests = data.modes[state.mode];
  $('maybebox').hidden = state.mode === 'regular';
  if (state.maybe && state.mode !== 'regular') {
    const here = new Set(quests.map((q) => q.name.toLowerCase()));
    quests = [...quests, ...data.modes.regular.filter((q) => !here.has(q.name.toLowerCase())).map((q) => ({ ...q, maybe: true }))];
  }
  stations = data.hideout?.[state.mode] || [];
  const given = new Set(state.handed[state.mode] || []); // Collector items already handed over
  needs = needsByItem(activeQuests(quests, { ...state, done: doneSet() }), { ...state, given }, state.hideon ? hideoutNeeds(stations, state.built[state.mode] || {}) : []);
  const ticked = doneSet();
  past = needsByItem(quests.filter((q) => ticked.has(q.id)), state);
  any = needsByItem(quests, { keys: true, gear: true });
  loot = new Map(state.lootkeys ? items.map((it) => [it.id, lootKey(it, state.mode)]).filter(([, v]) => v) : []);
  // what is still useful in any way, whatever the filters say
  all = needsByItem(activeQuests(quests, { done: ticked, faction: state.faction, level: 0, kappa: false }), { keys: true, gear: true, given }, hideoutNeeds(stations, state.built[state.mode] || {}));
  renderQuests();
  renderKappa();
  renderHideout();
  if (last && !qscan) show(last);
}

/* ---------- scanning ---------- */
let backdrop = null, incoming = null; // the picture the current result belongs to, and the one being read

let opened = 0, waiting = null; // a screenshot opened while the scanner was still at work

function send(bitmap, still = false) {
  if (ready && busy && still) { waiting?.close(); waiting = bitmap; return; }
  if (!ready || busy) { bitmap.close(); return; }
  busy = true;
  createImageBitmap(bitmap).then((copy) => {
    incoming?.close?.();
    incoming = copy;
    worker.postMessage({ type: 'frame', frame: bitmap, still }, [bitmap]);
  }).catch(() => { bitmap.close(); idle(); });
}
function idle() {
  busy = false;
  const b = waiting;
  waiting = null;
  if (b) send(b, true);
}

worker.onerror = () => { busy = false; say('The scanner stopped unexpectedly. Reload the page.', true); };
worker.onmessage = ({ data: msg }) => {
  if (msg.type === 'ready') { ready = true; for (const id of ['share', 'file', 'qscan', 'qfiles']) $(id).disabled = false; canShare ? say('Ready.') : say('This browser cannot share a window. Open this page in Chrome, Edge or Firefox on your gaming PC, or open a screenshot of your stash here.', true); }
  else if (msg.type === 'error') say(`The item data does not fit together. ${FIX}`, true);
  else if (msg.type === 'failed') { idle(); say(`This picture could not be read (${msg.message}).`, true); }
  else if (msg.type === 'tick') tick();
  else if (msg.type === 'result') {
    // on a shared screen everything else passes by as well: keep the last stash
    if (wholeScreen && stream && !msg.still && last && !msg.cells.some((c) => c.m)) { incoming?.close?.(); incoming = null; if (!qscan) say('No stash on the screen right now. This is the last one seen.'); return idle(); }
    last = msg;
    backdrop?.close?.();
    backdrop = incoming;
    incoming = null;
    if (counter && !counter.finished && !msg.still) counter.add(msg.cells, msg.pitch);
    busy = false;
    show(msg);
    idle();
  }
};

let grab = null, picking = false;
// With one screen the picture stops in two ways: a minimised game sends nothing, and with the whole screen shared
// this page covers the game. Both keep the last result and say so, instead of passing off an old picture as new.
let lastFrame = 0, wholeScreen = false, held = false;
function hold() {
  // with a second screen the page does not cover the game
  if (wholeScreen && document.hasFocus() && !screen.isExtended) return 'Paused while you look at this page. This is the last stash seen before you switched. Go back to the game to continue.';
  const age = Math.round((performance.now() - lastFrame) / 1000), muted = stream.getVideoTracks()[0]?.muted;
  if (!lastFrame || age < (muted ? 2 : 10)) return '';
  const fix = wholeScreen ? '' : ' Set Tarkov to Borderless, or press Stop sharing and share your entire screen instead.';
  return muted ? `The game sends no picture, probably because it is minimised. What you see here is ${age} seconds old.${fix}` : `The picture has not changed for ${age} seconds. If you did change something in the game, it is minimised or covered.${fix}`;
}
const reading = () => !!qscan && $('view-scan').hidden;
async function tick() {
  if (!stream || busy || !grab) return;
  const why = hold();
  if (why) { held = true; if (reading()) { qscan.status = why; renderScan(); } else say(why); return; }
  if (held) { held = false; if (!reading()) say('The picture is back.'); }
  const f = await grab().catch(() => null); // no picture at this moment, the next one will do
  if (!f) return;
  if (!stream || busy) return f.close();
  // on the Scan page the stash is scanned, even while a quest scan is still open on the other page
  reading() ? readFrame(f) : send(f);
}

async function share() {
  if (!canShare) return say('This browser cannot share a window. Use Chrome, Edge or Firefox on a PC.', true);
  if (picking || stream) return; // the picker is already open
  picking = true;
  try { await startSharing(); }
  catch (e) { stop(); say(`Sharing failed: ${e.message}`, true); }
  finally { picking = false; }
}

async function startSharing() {
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 10 }, width: { ideal: 7680 }, height: { ideal: 4320 } }, audio: false, selfBrowserSurface: 'exclude' });
  } catch (e) {
    stream = null;
    return say(e.name === 'NotAllowedError' ? 'No window was shared.' : `Sharing failed: ${e.message}`, true);
  }
  const track = stream.getVideoTracks()[0];
  const mine = stream;
  track.addEventListener('ended', () => { if (stream === mine) stop(); });
  wholeScreen = track.getSettings?.().displaySurface === 'monitor';
  lastFrame = held = 0;
  if ('MediaStreamTrackProcessor' in window) {
    // keeps delivering frames while the game covers this page
    const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
    let latest = null, alive = true;
    (async () => { while (alive) { const { value, done } = await reader.read(); if (done) break; latest?.close(); latest = value; lastFrame = performance.now(); } latest?.close(); })().catch(() => {});
    stopFrames = () => { alive = false; };
    grab = async () => { if (!latest) return null; const f = latest.clone(); try { return await createImageBitmap(f); } finally { f.close(); } };
  } else {
    const video = el('video', { srcObject: stream, muted: true, playsInline: true });
    stopFrames = () => { video.srcObject = null; };
    const seen = () => { lastFrame = performance.now(); if (video.srcObject) video.requestVideoFrameCallback?.(seen); };
    video.requestVideoFrameCallback?.(seen);
    await video.play();
    if (stream !== mine) return;
    grab = async () => (video.videoWidth ? createImageBitmap(video) : null);
  }
  worker.postMessage({ type: 'rate', fps: Number(state.fps) });
  $('share').textContent = 'Stop sharing';
  $('count').hidden = false;
  $('box').hidden = !counter;
  say('Open your stash in the game.');
}

function stop() {
  stream?.getTracks().forEach((t) => t.stop());
  stopFrames?.();
  stream = grab = stopFrames = null;
  worker.postMessage({ type: 'rate', fps: 0 });
  $('share').textContent = 'Share game window';
  $('count').hidden = $('box').hidden = true;
  if (counter && !counter.finished) { counter.finished = true; $('count').textContent = 'Clear count'; }
  say('Sharing stopped.');
  if (qscan) { qscan.status = 'Sharing stopped. You can still tick what was found.'; renderScan(); }
}

/* ---------- results ---------- */
function show(r) {
  for (const c of r.cells) c.m = prefer(c.m, items, needs, past, any, loot);
  const named = r.cells.filter((c) => c.m);
  const missed = r.cells.filter((c) => c.m === false).length, tail = missed ? ` ${missed} not recognised.` : '';
  if (r.still) say(r.cells.length ? `Recognised ${named.length} items in the screenshot.${tail}` : 'No inventory found in this picture. Use an uncropped, full-size screenshot of the stash.', !r.cells.length);
  else if (stream) {
    if (counter && !counter.finished) say(counter.lost ? (boxes.length ? 'Lost track of this container. Scroll it back up a little. If this is the next one, press Add a container.' : 'Lost track. Scroll back up a little, then continue more slowly.') : boxes.length ? (counter.map.size ? `Container ${boxes.length}: ${counter.map.size} items. Scroll it if it is long. Press Add a container before opening the next one.` : `Container ${boxes.length}: open it in the game now. If nothing is counted, drag its window a little sideways.`) : `Counting: ${counter.map.size} items so far. Scroll slowly from top to bottom, then press Add a container for each case you open.`, counter.lost);
    else say(named.length ? `Recognised ${named.length} items.${tail}` : 'No stash visible yet. If the picture is black, switch the game to borderless.');
  }
  const matches = counter ? [...boxes, counter].flatMap((c) => c.matches()).map((m) => prefer(m, items, needs, past, any, loot)) : r.cells.filter((c) => c.m).map((c) => c.m);
  const found = tally(matches, items, needs, all);
  spare = new Set(found.flatMap((f) => (f.group === 'key' ? [] : f.bal?.spare ?? [])));
  draw(r);
  if (matches.length) stashFir = new Set(matches.filter((m) => m.fir && !m.also.length).map((m) => items[m.i].id));
  renderList(found, !!counter, matches);
}

function draw(r) {
  if (!backdrop) return;
  const cv = $('view'), g = cv.getContext('2d');
  $('intro').hidden = true; cv.hidden = false;
  if (cv.width !== r.W || cv.height !== r.H) { cv.width = r.W; cv.height = r.H; }
  g.drawImage(backdrop, 0, 0, r.W, r.H);
  const lw = Math.max(2, r.pitch / 20);
  g.lineWidth = lw;
  for (const c of r.cells) {
    if (c.m === false && c.w * c.h <= 2) { // larger ones are mostly weapons with parts on them, which look different every time
      // say so when an item could not be read, instead of leaving it out without a word
      const q = r.pitch * 0.3, x = c.x + lw, y = c.y + lw;
      g.fillStyle = 'rgb(0 0 0 / .75)'; g.fillRect(x, y, q, q);
      g.fillStyle = COLORS.past; g.font = `bold ${Math.round(q * 0.85)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', x + q / 2, y + q / 2 + 1);
    }
    if (!c.m) continue;
    let v = judge(c.m, items, needs);
    const rich = loot.has(items[c.m.i].id);
    if (state.inverse) v = v || rich ? null : 'junk';
    else if (!v && rich) v = c.m.also.length ? 'check' : 'loot';
    else if (!v && state.showpast && [items[c.m.i].id, items[c.m.i].base].some((id) => past.has(id))) v = 'past';
    if (!v) continue;
    if (v !== 'fir' && !c.m.also.length && spare.has(c.m)) v = 'extra';
    g.strokeStyle = COLORS[v];
    g.setLineDash(v === 'past' || v === 'extra' ? [r.pitch / 8, r.pitch / 8] : []);
    g.strokeRect(c.x + lw / 2, c.y + lw / 2, c.w * r.pitch - lw, c.h * r.pitch - lw);
    // the corner also marks a valuable key that has a quest frame
    if (rich && !state.inverse) { const q = r.pitch * 0.34; g.fillStyle = COLORS.loot; g.beginPath(); g.moveTo(c.x, c.y); g.lineTo(c.x + q, c.y); g.lineTo(c.x, c.y + q); g.fill(); }
  }
}

const KIND = { give: 'hand over', plant: 'plant', find: 'find', sell: 'sell', have: 'have', mark: 'mark', key: 'key', build: 'build', mod: 'build into weapon', gear: 'use' };

// "1 more needed" or "you can sell 1"
function advice(f, whole) {
  if (f.group === 'key') return [];
  if (!f.bal) return [el('p', { className: 'bal hold' }, 'Comes in stacks, and stack sizes are not read. Compare the number yourself.')];
  const { missFir, missAny, spare: extra, later, unclear } = f.bal, out = [], line = (cls, text) => out.push(el('p', { className: `bal ${cls}` }, text));
  if (missFir || missAny) {
    const what = missFir && missAny ? `${missFir + missAny} more needed, ${missFir} of them found in raid` : missFir ? `${missFir} more needed, found in raid` : `${missAny} more needed`;
    line('more', `${what}${unclear && missFir ? ` (mark unclear on ${unclear})` : ''}`);
  }
  const plain = extra.filter((m) => m.fir === false).length;
  if (extra.length) line('sell', `You can sell ${extra.length}${missFir && plain === extra.length ? ' (not found in raid)' : ''}${f.alt.size ? ', but check which is which first' : ''}`);
  if (later) line('hold', `Keep ${later} more: ${state.hideon ? 'quests hidden by your filters want' : 'the hideout or quests hidden by your filters want'} them`);
  if (!out.length && f.bal.shared) line('enough', 'Keep them all. They also count for a goal that accepts several items');
  else if (!out.length) line('enough', whole ? 'Enough, keep them all' : 'Enough in view, keep them all');
  return out;
}

const roubles = (n) => `${Math.round(n / 1000).toLocaleString('en')}k roubles`;
const whyLoot = (l) => `${l.marked ? 'Marked key. ' : ''}${l.where}${l.price ? `, about ${roubles(l.price)}` : ''}`;

let listHtml = null;
function renderList(found, whole, matches = []) {
  const listed = new Set(found.map((f) => f.item.id)), rich = new Map();
  for (const m of matches) { const it = items[m.i]; if (loot.has(it.id) && !listed.has(it.id)) { const e = rich.get(it.id) ?? rich.set(it.id, { item: it, n: 0, maybe: 0, alt: new Set() }).get(it.id); m.also.length ? e.maybe++ : e.n++; m.also.forEach((i) => e.alt.add(items[i].name)); } }
  const box = el('div');
  const [goods, keys, builds] = ['quest', 'key', 'build'].map((k) => found.filter((f) => f.group === k)), where = whole ? 'in the counted stash' : 'in view';
  if (goods.length || !found.length) box.append(el('h2', { className: 'listhead' }, `${goods.length} quest ${goods.length === 1 ? 'item' : 'items'} ${where}`));
  if (found.length) box.append(el('p', { className: 'scope' }, whole ? `Counted: your stash${boxes.length ? ` and ${boxes.length} ${boxes.length === 1 ? 'container' : 'containers'}` : ''}.` : `Only what is in the picture is counted. For your whole stash, ${stream ? '' : 'share the game window and '}press Count whole stash.`));
  if (!found.length && !rich.size) box.append(el('p', { className: 'empty' }, 'Nothing here is needed by your open quests or your hideout.'));
  for (const f of [...goods, ...keys, ...builds]) {
    if (f === builds[0]) box.append(el('h2', { className: 'listhead buildhead' }, `${builds.length} hideout ${builds.length === 1 ? 'item' : 'items'} ${where}`));
    if (f === keys[0]) box.append(el('h2', { className: 'listhead keyhead' }, `${keys.length} quest ${keys.length === 1 ? 'key' : 'keys'} ${where}`));
    const parts = [el('b', {}, `${f.total}`), ' here'];
    if (f.fir) parts.push(`, ${f.fir} found in raid`);
    if (f.need) parts.push(`. ${f.group === 'build' ? 'The hideout needs' : 'Needed in total:'} ${f.need}`, f.needFir ? ` (${f.needFir} found in raid)` : '');
    box.append(el('article', { className: `item is${f.group}` },
      el('img', { src: `https://assets.tarkov.dev/${f.item.id}-icon.webp`, alt: '', loading: 'lazy' }),
      el('div', {}, el('h3', {}, link(f.item.name, f.item.wiki)), el('div', { className: 'count' }, ...parts), ...advice(f, whole), loot.has(f.item.id) ? el('p', { className: 'why' }, whyLoot(loot.get(f.item.id))) : null),
      f.unsure ? el('div', { className: 'note' }, f.alt.size ? `Could also be: ${[...f.alt].slice(0, 3).join(', ')}` : 'Could not read the found in raid mark on every one.') : null,
      el('ul', { className: 'wants' }, ...sameTogether(f.wants).map(({ q, n }) => el('li', { title: n.text }, el('div', {}, link(q.name, q.wiki), q.trader ? ` (${q.trader}${q.maybe ? ', may not be in this mode' : ''})` : ''),
        el('span', {}, `${KIND[n.kind]}${n.kind === 'key' ? '' : ` ${n.n}`}${n.fir ? ', in raid' : ''}${n.items.length > 1 ? ', any of several' : ''}${n.wiki ? ', per wiki' : ''}`))))));
  }
  if (rich.size) box.append(el('h2', { className: 'listhead loothead' }, `${rich.size} valuable ${rich.size === 1 ? 'key' : 'keys'} ${where}`));
  for (const e of [...rich.values()].sort((a, b) => loot.get(b.item.id).marked - loot.get(a.item.id).marked || loot.get(b.item.id).price - loot.get(a.item.id).price)) box.append(el('article', { className: 'item isloot' },
    el('img', { src: `https://assets.tarkov.dev/${e.item.id}-icon.webp`, alt: '', loading: 'lazy' }),
    el('div', {}, el('h3', {}, link(e.item.name, e.item.wiki)), el('div', { className: 'count' }, el('b', {}, `${e.n || e.maybe}`), e.n ? ` here${e.maybe ? `, and ${e.maybe} that may be one` : ''}` : ' that may be one'), el('p', { className: 'why' }, whyLoot(loot.get(e.item.id)))),
    e.alt.size ? el('div', { className: 'note' }, `Could also be: ${[...e.alt].slice(0, 3).join(', ')}`) : null));
  const old = $('list') ?? pip?.document.getElementById('list');
  box.id = 'list';
  const scroller = old.parentElement, top = scroller.scrollTop, html = box.innerHTML;
  if (html === listHtml) return;
  listHtml = html;
  for (const img of box.querySelectorAll('img')) img.onerror = () => { img.style.visibility = 'hidden'; }; // no broken picture when the icon server is down
  old.replaceWith(box);
  scroller.scrollTop = top;
}

// "1 x Marker" four times over reads better as "4 x Marker"
function sameTogether(wants) {
  const out = new Map();
  for (const { q, n } of wants) {
    const k = [q.id, n.kind, n.fir, n.wiki, ...n.items].join(), old = out.get(k);
    if (old && n.kind !== 'key' && n.kind !== 'gear') old.n = { ...old.n, n: old.n.n + n.n };
    else if (!old) out.set(k, { q, n });
  }
  return [...out.values()];
}

// What a quest asks for: items first, then its keys on a line of their own.
function needCell(q, byId, withKeys, lead = null) {
  const text = (n) => `${byId.get(n.items[0]).name}${n.items.length > 1 ? ` or ${n.items.length - 1} more` : ''}`;
  const goods = sameTogether(q.needs.filter((n) => n.kind !== 'key' && (state.gear || n.kind !== 'gear')).map((n) => ({ q, n }))).map(({ n }) => n).map((n) => `${n.n} x ${text(n)}${n.fir ? ' (found in raid)' : ''}`).join('; ');
  const keys = withKeys ? q.needs.filter((n) => n.kind === 'key').map(text).join('; ') : '';
  return el('div', {}, lead, goods, keys ? el('div', { className: 'keys' }, `Keys: ${keys}`) : null);
}

/* ---------- quests ---------- */
let unticked = null;
function renderTotals() {
  const kinds = (f) => quests.filter((q) => q.needs.some((n) => f(n.kind))), ids = (f) => new Set(quests.flatMap((q) => q.needs.filter((n) => f(n.kind)).flatMap((n) => n.items))).size;
  const goods = (k) => k !== 'key' && k !== 'gear', key = (k) => k === 'key', done = doneSet(), miss = data.wiki?.notInMode?.[state.mode] || [];
  $('totals').textContent = `Watching ${quests.length} quests in this mode, ${quests.filter((q) => done.has(q.id)).length} of them ticked. ${kinds(goods).length} ask for items (${ids(goods)} different ones) and ${kinds(key).length} need keys (${ids(key)} different ones). The scanner knows ${items.length} items by sight.`;
  const blind = data.noPicture?.[state.mode] || [], np = $('nopicture');
  np.firstElementChild.textContent = blind.length ? `${count(blind.length, 'item')} that quests or the hideout ask for ${blind.length === 1 ? 'has' : 'have'} no usable picture yet, so the scanner cannot spot ${blind.length === 1 ? 'it' : 'them'}` : 'Every item that quests and the hideout ask for has a picture';
  np.lastElementChild.textContent = blind.length ? blind.map((b) => `${b.name} (${b.quests.slice(0, 3).join(', ')})`).join('; ') : 'Checked at the last update.';
  $('missing').hidden = !miss.length;
  $('missing').firstElementChild.textContent = `${count(miss.length, 'quest')} on the wiki ${miss.length === 1 ? 'is' : 'are'} not in this game mode, according to tarkov.dev`;
  $('missing').lastElementChild.textContent = miss.join(', ');
}

function renderQuests() {
  const ticks = (state.done[state.mode] || []).length, undo = !ticks && unticked?.mode === state.mode;
  $('untick').textContent = undo ? 'Undo: tick them again' : 'Untick all quests';
  $('untick').disabled = !ticks && !undo;
  renderTotals();
  const done = doneSet(), term = $('search').value.trim().toLowerCase(), byId = new Map(items.map((i) => [i.id, i]));
  const open = new Set(activeQuests(quests, { ...state, done }));
  const rows = quests.filter((q) => (open.has(q) || (state.showdone && done.has(q.id) && q.needs.length)))
    .filter((q) => !term || q.name.toLowerCase().includes(term) || q.needs.some((n) => n.items.length < 12 && n.items.some((i) => byId.get(i).name.toLowerCase().includes(term))))
    .sort((a, b) => a.trader.localeCompare(b.trader) || a.level - b.level || a.name.localeCompare(b.name));
  $('quests').replaceChildren(...(rows.length ? rows.map((q) => {
    const id = `q-${q.id}`, tick = el('input', { type: 'checkbox', id, checked: done.has(q.id) });
    tick.onchange = () => {
      const s = doneSet();
      if (tick.checked) for (const k of withPrerequisites(q.id, quests)) s.add(k); else for (const k of quests) if (k.id === q.id || (k.name === q.name && k.faction !== 'Any')) s.delete(k.id);
      state.done[state.mode] = [...s];
      refresh();
    };
    tick.setAttribute('aria-label', `${q.name} completed`);
    return el('div', { className: `quest${done.has(q.id) ? ' done' : ''}` }, tick,
      el('div', {}, link(q.name, q.wiki), el('small', {}, `${q.trader}${q.level ? `, level ${q.level}` : ''}${q.kappa ? ', Kappa' : ''}${q.fromWiki ? ', from the wiki' : ''}${q.maybe ? ', may not be in this mode' : ''}`)),
      needCell(q, byId, state.keys));
  }) : [el('p', { className: 'empty' }, 'No open quests match these filters.')]));
}

/* ---------- reading finished quests off the trader screens ---------- */
let qscan = null, ocrReady = null, ocrError = null;
const OCR_FAILED = `The text recognition could not be loaded. ${LOCAL ? 'Delete the folder public/ocr, run "npm run update-data", then reload the page.' : 'Reload the page and try again.'}`;

function getOcr() {
  if (ocrError) return Promise.reject(ocrError); // do not ask for the files again with every picture
  return (ocrReady ??= (async () => {
    const { createWorker } = (await import('./ocr/tesseract.esm.min.js')).default;
    const base = new URL('ocr/', location.href).href.replace(/\/$/, '');
    // a missing or damaged language file is only reported to errorHandler; without it this would wait forever
    const w = await new Promise((ok, no) => { createWorker('eng', 1, { workerPath: `${base}/worker.min.js`, corePath: base, langPath: base, workerBlobURL: false, errorHandler: no }).then(ok, no); });
    return async (img, sparse) => {
      await w.setParameters({ tessedit_pageseg_mode: sparse ? '11' : '6', user_defined_dpi: '150' });
      const c = new OffscreenCanvas(img.w, img.h);
      c.getContext('2d').putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
      const { data: d } = await w.recognize(await c.convertToBlob(), {}, { blocks: true });
      return (d.blocks || []).flatMap((b) => b.paragraphs).flatMap((q) => q.lines).flatMap((l) => l.words).map((x) => ({ text: x.text, ...x.bbox }));
    };
  })().catch((e) => { ocrReady = null; ocrError = e instanceof Error ? e : new Error(String(e)); throw ocrError; }));
}

async function readFrame(bitmap) {
  busy = true;
  const session = qscan;
  try {
    const W = bitmap.width, H = bitmap.height, c = new OffscreenCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bitmap, 0, 0);
    const px = g.getImageData(0, 0, W, H).data, ocr = await getOcr();
    let r = await readTasks(px, W, H, ocr, nameMatcher(quests));
    if (session !== qscan) return false;
    if (r?.mode && r.mode !== state.mode && data.modes[r.mode]) {
      // progress is kept per game mode, so follow the one shown in the game
      state.mode = $('mode').value = r.mode;
      session.note = `Switched to ${$('mode').selectedOptions[0].text}, as shown in the game.`;
      refresh();
      session.scan = new QuestScan(quests);
      r = await readTasks(px, W, H, ocr, nameMatcher(quests));
      if (session !== qscan) return false;
    }
    if (!r) { session.status = 'Waiting for the task list of a trader.'; return false; }
    // right after a click in the game the boxes can already be new while the list is still the old one
    const view = [r.selected, r.show, r.locked].join();
    if (stream && session.view !== view) { session.view = view; session.status = `Reading ${r.selected || 'the list'}...`; return true; }
    session.status = session.scan.add(r) === 'locked' ? 'Untick "Show locked" in the game, so that locked quests are not mistaken for finished ones.'
      : `Reading ${r.selected || 'the list'}: ${count(r.quests.length, 'quest')} in view, ${r.show ? 'with' : 'without'} completed ones.`;
    return true;
  } catch (e) {
    if (session) session.status = ocrError ? OCR_FAILED : `Reading failed: ${e?.message ?? e}`;
    return false;
  } finally { bitmap.close(); idle(); renderScan(); }
}

function startScan(status) {
  ocrError = null;
  qscan = { scan: new QuestScan(quests), off: new Set(), on: new Set(), status, note: '' };
  $('qpanel').hidden = false;
  renderScan();
}
function endScan() { qscan = null; $('qpanel').hidden = true; }

function renderScan() {
  if (!qscan) return;
  const { scan, off, on } = qscan, doubt = scan.doubtful(), ticked = (q) => on.has(q.id) || (!off.has(q.id) && !doubt.has(q.id)), byId = new Map(quests.map((q) => [q.id, q]));
  $('qstatus').textContent = [qscan.note, qscan.status].filter(Boolean).join(' ');
  mirror($('qstatus').textContent);
  $('qtraders').replaceChildren(...[...scan.passes].map(([t, p]) => el('li', {}, `${t}: ${p.show && p.open ? `both looks done, ${scan.running.get(t)?.size || 0} running quests seen. If you have more, scroll through once more without completed ones` : p.show ? 'now untick "Show completed"' : 'now tick "Show completed"'}`)));
  const found = scan.finished().map((id) => byId.get(id)).filter(Boolean).sort((a, b) => a.trader.localeCompare(b.trader) || a.name.localeCompare(b.name));
  const chosen = found.filter(ticked);
  $('qhead').textContent = found.length ? `${count(found.length, 'finished quest')} found` : 'No finished quests found yet';
  $('qfound').replaceChildren(...found.map((q) => {
    const box = el('input', { type: 'checkbox', checked: ticked(q) });
    box.onchange = () => { off[box.checked ? 'delete' : 'add'](q.id); on[box.checked ? 'add' : 'delete'](q.id); renderScan(); };
    return el('label', {}, box, ` ${q.name}`);
  }));
  const open = scan.unchecked(), unsure = found.filter((q) => doubt.has(q.id)).length;
  $('qwarn').textContent = [unsure ? `${unsure} of them may still be running and are not ticked. Tick the ones you have finished.` : '', open.length && found.length ? `Not compared with running quests yet: ${open.join(', ')}.` : ''].filter(Boolean).join(' ');
  $('qapply').textContent = `Tick ${count(chosen.length, 'quest')}`;
  $('qapply').disabled = !chosen.length && !scan.open.size;
}

function applyScan() {
  const { scan, off, on } = qscan, doubt = scan.doubtful(), s = doneSet(), before = s.size;
  const running = new Set([...scan.open, ...off]);
  for (const id of scan.finished()) if (on.has(id) || (!off.has(id) && !doubt.has(id))) for (const k of withPrerequisites(id, quests)) s.add(k);
  // a running quest proves that everything before it is finished
  for (const id of scan.started()) for (const k of withPrerequisites(id, quests)) if (k !== id) s.add(k);
  for (const id of running) s.delete(id);
  state.done[state.mode] = [...s];
  const p = (state.profile[state.mode] ??= {}), seen = scan.profile;
  if (seen.level) p.level = seen.level;
  if (seen.traders.Fence?.rep != null) p.fence = seen.traders.Fence.rep;
  p.ll = { ...p.ll, ...Object.fromEntries(Object.entries(seen.traders).filter(([, t]) => t.level).map(([k, t]) => [k, t.level])) };
  endScan();
  refresh();
  say(`${count(s.size - before, 'more quest', 'more quests')} ticked.`);
}

// goes on with what was already found, for example in screenshots
const begin = (status) => { if (!qscan) return startScan(status); ocrError = null; qscan.status = status; renderScan(); };
$('qscan').onclick = async () => {
  if (picking || (qscan && stream)) return;
  if (!stream) { await share(); if (!stream) { begin(canShare ? 'No window is shared. Press Scan finished quests to try again, or open task screenshots.' : 'This browser cannot share a window. Use Chrome, Edge or Firefox on a PC, or open task screenshots.'); return; } }
  begin('Loading text recognition...');
  getOcr().then(() => { if (qscan) { qscan.status = 'Waiting for the task list of a trader.'; renderScan(); } }, () => { if (qscan) { qscan.status = OCR_FAILED; renderScan(); } });
};
$('qfiles').onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  if (stream) stop();
  if (!qscan) startScan('');
  const session = qscan; // Cancel and a new scan must not get the pictures of the old one
  let ok = 0;
  for (const [i, f] of files.entries()) {
    qscan.status = `Reading screenshot ${i + 1} of ${files.length}...`; renderScan();
    try { if (await readFrame(await createImageBitmap(f))) ok++; } catch { /* not a picture */ }
    if (qscan !== session) return;
    if (ocrError) return;
  }
  if (ok < files.length) qscan.status = `${files.length - ok} of ${count(files.length, 'screenshot')} ${files.length - ok === 1 ? 'shows' : 'show'} no readable task list. Use uncropped, full-screen pictures.`;
  renderScan();
};
$('qapply').onclick = applyScan;
$('qcancel').onclick = endScan;

/* ---------- Kappa ---------- */
let stashFir = new Set(); // Collector items seen in the stash with a found in raid mark

function renderKappa() {
  const done = doneSet(), plan = kappaPlan(quests, done), box = $('kappa-body');
  if (!plan) return box.replaceChildren(el('p', {}, 'The Collector quest is not in the data for this mode.'));
  const p = (state.profile[state.mode] ??= {}), handed = new Set(state.handed[state.mode] || []), byId = new Map(items.map((i) => [i.id, i]));
  const { collector } = plan, reqs = [];
  const reqHead = el('h2'), reqTitle = () => { reqHead.textContent = `Level and traders: ${reqs.filter((r) => r.ok).length} of ${reqs.length}`; };
  const input = (label, value, goal, set, step = 1) => {
    const n = el('input', { type: 'number', step, value: value ?? '' }), text = el('span'), r = { node: el('label', {}, n, text) };
    const mark = (v) => { r.ok = v != null && v >= goal; text.className = r.ok ? 'ok' : ''; text.textContent = `${label} ${goal}${r.ok ? ' (done)' : ''}`; };
    // changed in place: building the page anew here would swallow the click that left this box
    n.onchange = () => { const v = n.value === '' ? undefined : Number(n.value); set(v); save(); mark(v); reqTitle(); };
    mark(value);
    reqs.push(r);
  };
  if (collector.level) input('PMC level', p.level, collector.level, (v) => { p.level = v; });
  for (const r of collector.traders || []) {
    if (r.type === 'reputation' && r.name === 'Fence') input('Fence reputation', p.fence, r.value, (v) => { p.fence = v; }, 0.01);
    else if (r.type === 'level') input(`${r.name} loyalty`, p.ll?.[r.name], r.value, (v) => { p.ll = { ...p.ll, [r.name]: v }; });
  }
  reqTitle();
  const setDone = (id, on) => { const s = doneSet(); if (on) for (const k of withPrerequisites(id, quests)) s.add(k); else s.delete(id); state.done[state.mode] = [...s]; refresh(); };
  const wanted = collector.needs.filter((n) => n.kind !== 'key');
  box.replaceChildren(
    el('h2', {}, plan.finished ? 'Collector is finished' : plan.left ? `${plan.left} quests left before you can start Collector` : 'All quests for Collector are done'),
    el('progress', { max: plan.total || 1, value: plan.total - plan.left, ariaLabel: 'Quests done' }),
    el('p', { className: 'state' }, `${plan.total - plan.left} of ${plan.total} required quests done. `, link('Collector', collector.wiki), ' from Fence rewards the Kappa container. This list follows the current game data and changes with it.'),
    el('section', {}, reqHead, el('p', { className: 'state' }, 'Filled in when you scan your quests. Correct anything that was read wrongly.'), el('div', { className: 'reqs' }, ...reqs.map((r) => r.node))),
    ...plan.chains.map((c) => {
      const left = c.list.filter((e) => e.state !== 'done').length;
      return el('section', {}, el('h2', {}, `${c.goal.name}: ${left ? `${left} left` : 'done'}`), ...c.list.map(({ q, state: st }) => {
        const tick = el('input', { type: 'checkbox', id: `k-${q.id}`, checked: st === 'done', ariaLabel: `${q.name} completed` });
        tick.onchange = () => setDone(q.id, tick.checked);
        return el('div', { className: `quest${st === 'done' ? ' done' : ''}` }, tick, el('div', {}, link(q.name, q.wiki), el('small', {}, `${q.trader}${q.level ? `, level ${q.level}` : ''}`)),
          needCell(q, byId, true, st === 'next' ? el('span', { className: 'state next' }, 'Next in this chain. ') : null));
      }));
    }),
    el('section', {}, el('h2', {}, `Items for Collector: ${wanted.filter((n) => handed.has(n.id)).length} of ${wanted.length} handed over`),
      el('p', { className: 'state' }, 'All of them must be found in raid. Items seen in your last stash scan are marked.'),
      el('div', { className: 'items' }, ...wanted.map((n) => {
        const it = byId.get(n.items[0]), tick = el('input', { type: 'checkbox', id: `h-${n.id}`, checked: handed.has(n.id), ariaLabel: `${it.name} handed over` });
        tick.onchange = () => { tick.checked ? handed.add(n.id) : handed.delete(n.id); state.handed[state.mode] = [...handed]; refresh(); };
        return el('div', {}, el('label', {}, tick, ' '), link(it.name, it.wiki), n.items.some((i) => stashFir.has(i)) ? el('small', {}, ' in your stash') : null);
      }))));
}

/* ---------- hideout ---------- */
function renderHideout() {
  const built = (state.built[state.mode] ??= {}), byId = new Map(items.map((i) => [i.id, i]));
  $('stations').replaceChildren(...(stations.length ? stations.map((s) => {
    const pick = el('select', { id: `s-${s.id}`, ariaLabel: `${s.name} level built` }), now = built[s.id] || 0, next = s.levels.find((l) => l.level > now);
    pick.append(...[0, ...s.levels.map((l) => l.level)].map((l) => el('option', { value: l, selected: l === now }, l ? `Level ${l}` : 'Not built')));
    pick.onchange = () => { built[s.id] = Number(pick.value); refresh(); };
    const text = next?.needs.map((r) => `${r.n.toLocaleString()} x ${byId.get(r.item).name}${r.fir ? ' (found in raid)' : ''}`).join('; ');
    return el('div', { className: 'station' }, el('b', {}, s.name), pick, el('div', { className: 'state' }, next ? `Level ${next.level}: ${text || 'no items'}` : 'Fully built'));
  }) : [el('p', { className: 'empty' }, LOCAL ? 'No hideout data yet. Restart the program to download it.' : 'There is no hideout data for this mode at the moment.')]));
}

/* ---------- why is this item framed, or not? ---------- */
function explain(c) {
  if (c.m === null) return 'Empty slot.';
  if (!c.m) return 'Not recognised. If this happens to ordinary items, a screenshot of it helps to fix the scanner.';
  const it = items[c.m.i], ids = [it.id, it.base].filter(Boolean), parts = [];
  const fir = c.m.fir ? 'found in raid' : c.m.fir === null ? 'found in raid mark unclear' : 'not found in raid';
  const want = (n) => `${n.kind === 'key' ? '' : ` ${n.n}`}${n.fir ? ' found in raid' : ''}`;
  const open = ids.flatMap((id) => needs.get(id) || []);
  if (open.length) parts.push(`Needed for ${open.map(({ q, n }) => `${q.name} (${KIND[n.kind]}${want(n)})`).join(', ')}.`);
  const done = doneSet(), shown = new Set(open.map(({ q }) => q.id)), other = quests.filter((q) => !shown.has(q.id) && q.needs.some((n) => n.items.some((i) => ids.includes(i))));
  const ticked = other.filter((q) => done.has(q.id)), hidden = other.filter((q) => !done.has(q.id));
  if (ticked.length) parts.push(`Not counted, because you ticked them as finished: ${ticked.map((q) => q.name).join(', ')}.`);
  if (hidden.length) parts.push(`Hidden by your filters on the My quests page: ${hidden.map((q) => q.name).join(', ')}.`);
  const build = hideoutNeeds(stations, {}).filter((h) => ids.includes(h.item) && !shown.has(h.q.id)).map((h) => h.q.name);
  if (build.length) parts.push(`${state.hideon ? 'Hideout levels you already built' : 'Hideout items are switched off'}: ${build.join(', ')}.`);
  if (loot.has(it.id)) parts.push(`Valuable: ${whyLoot(loot.get(it.id))}.`);
  if (!parts.length) parts.push('No quest or hideout level needs it.');
  const also = c.m.also.length ? ` It could also be ${c.m.also.slice(0, 3).map((i) => items[i].name).join(', ')}.` : '';
  return `${it.name}, ${fir}.${also} ${parts.join(' ')}`;
}
$('view').onmousemove = (e) => {
  if (!last?.pitch) return;
  const box = $('view').getBoundingClientRect(), x = ((e.clientX - box.left) / box.width) * last.W, y = ((e.clientY - box.top) / box.height) * last.H;
  const c = last.cells.find((q) => x >= q.x && y >= q.y && x < q.x + q.w * last.pitch && y < q.y + q.h * last.pitch);
  if (c) $('cellinfo').textContent = explain(c);
};

/* ---------- report a problem ---------- */
const FEEDBACK = document.querySelector('meta[name="feedback"]')?.content;
$('report-open').onclick = () => $('report').showModal();
$('beta-report').onclick = $('report-open').onclick;
$('beta').hidden = !!state.betaSeen;
$('beta-hide').onclick = () => { state.betaSeen = true; $('beta').hidden = true; save(); };
$('report-close').onclick = () => $('report').close();
if (FEEDBACK) { $('report-link').href = FEEDBACK; $('report-link').hidden = false; }
const download = (blob, name) => { const a = el('a', { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
$('report-save').onclick = async () => {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const info = {
    text: $('report-text').value, version: $('version').textContent, browser: navigator.userAgent, screen: `${screen.width}x${screen.height} @${devicePixelRatio}`,
    data: data?.built, mode: state.mode, options: Object.fromEntries(['faction', 'level', 'kappa', 'keys', 'gear', 'hideon', 'inverse', 'showpast', 'lootkeys', 'maybe', 'fps'].map((k) => [k, state[k]])), ticked: state.done[state.mode] || [],
    picture: last && { w: last.W, h: last.H, slot: last.pitch, ms: Math.round(last.ms), cells: last.cells.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h, item: c.m ? items[c.m.i].name : c.m === null ? 'empty' : 'not recognised', ...(c.m ? { score: +c.m.score.toFixed(3), caption: +c.m.cap.toFixed(2), fir: c.m.fir, also: c.m.also.map((i) => items[i].name) } : {}) })) },
  };
  download(new Blob([JSON.stringify(info, null, 1)], { type: 'application/json' }), `stash-report-${stamp}.json`);
  if (backdrop) {
    const c = new OffscreenCanvas(backdrop.width, backdrop.height);
    c.getContext('2d').drawImage(backdrop, 0, 0);
    download(await c.convertToBlob({ type: 'image/png' }), `stash-report-${stamp}.png`);
  }
};

/* ---------- controls ---------- */
$('share').onclick = () => (stream ? stop() : share());
$('file').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  if (picking) return say('Close the window picker first.', true);
  if (stream) stop();
  counter = null; boxes = [];
  $('count').textContent = 'Count whole stash';
  say('Reading the screenshot...');
  const mine = ++opened; // of two files opened quickly the last one counts, whichever is decoded first
  let b;
  try { b = await createImageBitmap(f); } catch { return say('That file could not be opened as a picture.', true); }
  if (mine !== opened) return b.close();
  if (b.width * b.height > 40e6) { b.close(); return say('That picture is too large. Use a normal screenshot, up to 8K.', true); }
  send(b, true);
};
$('count').onclick = () => {
  if (counter && !counter.finished) { counter.finished = true; $('count').textContent = 'Clear count'; }
  else if (counter) { counter = null; boxes = []; $('count').textContent = 'Count whole stash'; }
  else { counter = new StashCounter(); boxes = []; $('count').textContent = 'Finish counting'; }
  $('box').hidden = !counter || !stream;
  if (last) show(last);
};
// the next container is counted on its own and added to what is there
$('box').onclick = () => {
  if (!counter?.map.size) return say(boxes.length ? 'Open the container in the game first.' : 'Scroll through your stash first.', true);
  boxes.push(counter);
  counter = new StashCounter(boxes[0], boxes);
  $('count').textContent = 'Finish counting';
  if (last) show(last);
};
if ('documentPictureInPicture' in window) {
  $('pop').hidden = false;
  $('pop').onclick = async () => {
    if (pip) return pip.close();
    try { pip = await documentPictureInPicture.requestWindow({ width: 360, height: 520 }); } catch { return; } // pressed twice, or not allowed
    pip.document.head.append(el('link', { rel: 'stylesheet', href: new URL('style.css', location.href).href }));
    pip.document.title = 'Quest items';
    pip.document.body.className = 'pip';
    pip.document.body.append(Object.assign(pip.document.createElement('p'), { id: 'pipstatus', textContent: $('status').textContent }), $('list'));
    $('pop').textContent = 'Close pop-out';
    pip.addEventListener('pagehide', () => { $('panel').append(pip.document.getElementById('list')); pip = null; $('pop').textContent = 'Pop out list'; });
  };
}
for (const [id, type] of [['mode', 'value'], ['faction', 'value'], ['fps', 'value'], ['level', 'value'], ['kappa', 'checked'], ['keys', 'checked'], ['inverse', 'checked'], ['hideon', 'checked'], ['gear', 'checked'], ['showdone', 'checked'], ['showpast', 'checked'], ['lootkeys', 'checked'], ['maybe', 'checked']]) {
  const n = $(id);
  n[type] = id === 'level' ? state.level || '' : state[id];
  n.addEventListener('input', () => {
    state[id] = id === 'level' ? Number(n.value) || 0 : n[type];
    if (id === 'fps' && stream) worker.postMessage({ type: 'rate', fps: Number(state.fps) });
    if (id === 'mode' && qscan) startScan('Game mode changed, scan again.');
    refresh();
  });
}
// one step back is kept, because ticking everything again by hand would take long
$('untick').onclick = () => {
  const now = state.done[state.mode] || [];
  if (unticked?.mode === state.mode && !now.length) { state.done[state.mode] = unticked.list; unticked = null; }
  else if (now.length) { unticked = { mode: state.mode, list: now }; state.done[state.mode] = []; }
  refresh();
};
$('search').oninput = () => items && renderQuests();
const tab = (name) => { if (name === 'kappa' && data) renderKappa(); for (const t of ['scan', 'quests', 'kappa', 'hideout']) { $(`tab-${t}`).setAttribute('aria-selected', t === name); $(`tab-${t}`).tabIndex = t === name ? 0 : -1; $(`view-${t}`).hidden = t !== name; } };
$('tab-scan').onclick = () => tab('scan');
$('tab-quests').onclick = () => tab('quests');
$('tab-kappa').onclick = () => tab('kappa');
$('tab-hideout').onclick = () => tab('hideout');
document.querySelector('[role=tablist]').onkeydown = (e) => {
  const l = [...e.currentTarget.children], i = l.indexOf(document.activeElement), to = { ArrowRight: (i + 1) % l.length, ArrowLeft: (i + l.length - 1) % l.length, Home: 0, End: l.length - 1 }[e.key];
  if (i < 0 || to === undefined) return;
  e.preventDefault();
  l[to].focus();
  l[to].click();
};
tab('scan');
// Ticks made in another tab of this page: take them over, otherwise the next save here would undo them.
window.addEventListener('storage', (e) => {
  if (e.key !== KEY || !e.newValue) return;
  const other = readSaved();
  for (const [k, good] of Object.entries(PROGRESS)) state[k] = perMode(other[k], good);
  refresh(false);
});
load();
