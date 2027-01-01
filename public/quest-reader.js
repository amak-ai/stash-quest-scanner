// Reads the TASKS screen of a trader. Positions are measured on a 1440p screenshot and scaled by height.
export const TRADERS = ['Prapor', 'Therapist', 'Fence', 'Skier', 'Peacekeeper', 'Mechanic', 'Ragman', 'Jaeger', 'Ref', 'Lightkeeper', 'BTR Driver'];
const STATUS = { completed: 'done', 'active!': 'open', active: 'open', ready: 'open', 'finished!': 'open', finished: 'open', failed: 'open', locked: 'locked' };

const lum = (d, p) => (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8;

// Dark text on white, whatever the row colour: every pixel row is compared with its own median.
export function cleanText(rgba, W, H, r, gain = 2) {
  const x0 = Math.max(0, Math.round(r.x)), y0 = Math.max(0, Math.round(r.y)), w = Math.min(W - x0, Math.round(r.w)), h = Math.min(H - y0, Math.round(r.h));
  const data = new Uint8ClampedArray(w * h * 4), hist = new Uint32Array(256);
  for (let y = 0; y < h; y++) {
    hist.fill(0);
    for (let x = 0; x < w; x++) hist[lum(rgba, ((y + y0) * W + x + x0) * 4)]++;
    let med = 0;
    for (let n = 0; (n += hist[med]) < w / 2; med++);
    for (let x = 0, o = y * w * 4; x < w; x++, o += 4) {
      data[o] = data[o + 1] = data[o + 2] = 255 - Math.min(255, Math.abs(lum(rgba, ((y + y0) * W + x + x0) * 4) - med) * gain);
      data[o + 3] = 255;
    }
  }
  return { data, w, h, x: x0, y: y0 };
}

// Enlarge small print, which the text recognition otherwise misreads.
function zoom(img, k) {
  const w = img.w * k, h = img.h * k, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const fx = Math.min(img.w - 1, Math.max(0, (x + 0.5) / k - 0.5)), fy = Math.min(img.h - 1, Math.max(0, (y + 0.5) / k - 0.5));
    const xa = Math.floor(fx), ya = Math.floor(fy), xb = Math.min(img.w - 1, xa + 1), yb = Math.min(img.h - 1, ya + 1), tx = fx - xa, ty = fy - ya;
    const at = (i, j) => img.data[(j * img.w + i) * 4], o = (y * w + x) * 4;
    data[o] = data[o + 1] = data[o + 2] = (at(xa, ya) * (1 - tx) + at(xb, ya) * tx) * (1 - ty) + (at(xa, yb) * (1 - tx) + at(xb, yb) * tx) * ty;
    data[o + 3] = 255;
  }
  return { data, w, h };
}
async function smallPrint(rgba, W, H, r, ocr, k, gain) {
  const img = cleanText(rgba, W, H, r, gain);
  return textOf(await ocr(zoom(img, k), false));
}

/* ---------- quest names ---------- */
const norm = (s) => s.replace(/\s*\[(PVP|PVE)[^\]]*\]?\s*$/i, '').toLowerCase().replace(/[‐-―]/g, '-').replace(/[’‘`]/g, "'").replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
// "Part 1" and "Part 2" differ by one letter, so words with a number in them have to agree exactly ("1o" is no 1)
const digits = (s) => (s.match(/\S*\d\S*/g) || []).join();
// "Special Offer" is not a badly read "Special Order": the errors must not all sit in one word
const wordsFit = (a, b) => { const x = a.split(' '), y = b.split(' '); return x.length !== y.length || x.every((w, i) => { const max = Math.max(1, Math.floor(y[i].length / 4)); return distance(w, y[i], max) <= max; }); };

export function nameMatcher(quests) {
  const names = new Map();
  for (const q of quests) { const k = norm(q.name); if (k) (names.get(k) ?? names.set(k, []).get(k)).push(q.id); }
  const match = (text) => {
    const t = norm(text);
    if (t.length < 3) return null;
    if (names.has(t)) return names.get(t);
    let best = null, bestD = 99, second = 99;
    for (const [k, ids] of names) {
      const max = Math.floor(k.length * 0.2);
      if (!max || digits(k) !== digits(t)) continue;
      const d = distance(t, k, max);
      if (d > max || !wordsFit(t, k)) continue;
      if (d < bestD) { second = bestD; bestD = d; best = ids; } else if (d < second) second = d;
    }
    if (best && second > bestD) return best;
    if (/(\.\.\.|…)\s*$/.test(text) && t.length >= 10) { const hits = [...names].filter(([k]) => k.startsWith(t)); if (hits.length === 1) return hits[0][1]; }
    return null;
  };
  // every quest that an unreadable name could stand for
  match.near = (text) => { const t = norm(text); return [...names].filter(([k]) => { const max = Math.floor(k.length * 0.35); return distance(t, k, max) <= max; }).flatMap(([, ids]) => ids); };
  return match;
}

/* ---------- the screen ---------- */
// ocr(image, sparse) -> [{ text, x0, y0, x1, y1 }] with one entry per word, relative to the image
async function words(rgba, W, H, r, ocr, sparse, gain) {
  const img = cleanText(rgba, W, H, r, gain);
  if (img.w < 20 || img.h < 8) return [];
  return (await ocr(img, sparse)).map((w) => ({ ...w, x0: w.x0 + img.x, x1: w.x1 + img.x, y0: w.y0 + img.y, y1: w.y1 + img.y })).filter((w) => w.text.trim());
}
function toRows(ws, s) {
  const rows = [];
  for (const w of [...ws].sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1)) {
    const c = (w.y0 + w.y1) / 2, r = rows.find((q) => Math.abs(q.c - c) < 14 * s);
    r ? r.words.push(w) : rows.push({ c, words: [w] });
  }
  for (const r of rows) r.words.sort((a, b) => a.x0 - b.x0);
  return rows;
}
const textOf = (ws) => ws.map((w) => w.text.trim()).join(' ');

// Splits a status word off the end of a line.
export function splitStatus(ws) {
  const last = ws.at(-1)?.text.trim().toLowerCase();
  // only when it stands apart from the name, so that a name ending in such a word survives
  const gap = ws.length > 1 ? ws.at(-1).x0 - ws.at(-2).x1 : 0, h = ws.length ? ws.at(-1).y1 - ws.at(-1).y0 : 0;
  return STATUS[last] && gap > h * 1.5 ? { status: STATUS[last], rest: ws.slice(0, -1) } : { status: null, rest: ws };
}

function ticked(rgba, W, s, textX, midY) {
  // centre of the box left of its label
  let hi = 0, n = 0;
  const cx = textX - 29.5 * s, cy = midY;
  for (let y = Math.round(cy - 8 * s); y <= cy + 8 * s; y++) for (let x = Math.round(cx - 8 * s); x <= cx + 8 * s; x++) { n++; if (lum(rgba, (y * W + x) * 4) > 95) hi++; }
  return hi / n > 0.06;
}

export async function readTasks(rgba, W, H, ocr, match) {
  const s = H / 1440;
  // 1. is this the task screen? find the two checkboxes
  const bar = toRows(await words(rgba, W, H, { x: 62 * s, y: 424 * s, w: 440 * s, h: 46 * s }, ocr, false), s);
  let show = null, locked = null, midY = 0;
  for (const r of bar) for (const [i, w] of r.words.entries()) {
    const next = r.words[i + 1]?.text.toLowerCase() || '';
    if (!/^show$/i.test(w.text.trim())) continue;
    midY = (w.y0 + w.y1) / 2;
    // the game writes this label with a Cyrillic "c", so only the end of the word is compared
    if (/mplet/.test(next)) show = ticked(rgba, W, s, w.x0, midY);
    else if (/ock/.test(next)) locked = ticked(rgba, W, s, w.x0, midY);
  }
  if (show === null) return null;

  // 2. the list
  const list = toRows(await words(rgba, W, H, { x: 64 * s, y: 484 * s, w: 660 * s, h: 876 * s }, ocr, true), s);
  const quests = [], unread = [];
  for (const r of list) {
    const { status, rest } = splitStatus(r.words), text = textOf(rest);
    if (/^(loyalty level|essential tasks|operational tasks)/i.test(text) || norm(text).length < 3) continue;
    const ids = match(text);
    if (ids) quests.push({ ids, status, text }); else unread.push(...(match.near?.(text) ?? []));
  }

  // 3. the opened quest says what state it is in
  const head = toRows(await words(rgba, W, H, { x: 820 * s, y: 330 * s, w: W - 900 * s, h: 42 * s }, ocr, true, 3), s)[0];
  let opened = null;
  if (head) {
    const st = splitStatus(head.words);
    // the location stands between the name and the state, so try ever shorter beginnings
    for (let n = st.rest.length; st.status && n > 0 && !opened; n--) { const ids = match(textOf(st.rest.slice(0, n))); if (ids) opened = { ids, status: st.status }; }
  }
  return { show, locked: !!locked, quests, opened, unread, ...(await readProfile(rgba, W, H, s, ocr)) };
}

// Trader cards, player level and game mode.
async function readProfile(rgba, W, H, s, ocr) {
  const pitch = 166.7 * s, cards = Math.min(11, Math.floor((W - 860 * s) / pitch));
  const names = await words(rgba, W, H, { x: 11 * s, y: 196 * s, w: cards * pitch, h: 27 * s }, ocr, true, 3);
  const traders = {};
  let selected = null, bright = 110;
  for (let i = 0; i < cards; i++) {
    const x = 11 * s + i * pitch, inside = (w) => (w.x0 + w.x1) / 2 > x && (w.x0 + w.x1) / 2 < x + 160 * s;
    const name = TRADERS.find((t) => names.some((w) => inside(w) && distance(w.text.trim().toLowerCase(), t.toLowerCase(), 2) <= (t.length > 5 ? 2 : 0)));
    if (!name) continue;
    traders[name] = { rep: name === 'Fence' ? await fenceRep(rgba, W, H, x, s, ocr) : null, level: romanLevel(rgba, W, x + 6 * s, 78 * s, s) };
    const b = lum(rgba, (Math.round(291 * s) * W + Math.round(x + 80 * s)) * 4);
    if (b > bright) { bright = b; selected = name; }
  }
  const lvl = (await smallPrint(rgba, W, H, { x: W - 236 * s, y: 80 * s, w: 40 * s, h: 30 * s }, ocr, Math.ceil(3 / s))).match(/^\D{0,2}(\d{1,2})\D{0,2}$/);
  const foot = textOf(await words(rgba, W, H, { x: 10 * s, y: 1362 * s, w: 300 * s, h: 26 * s }, ocr, false, 4));
  return { selected, traders, level: lvl ? Number(lvl[1]) : null, mode: /PvP\s*[S5]\b/i.test(foot) ? 'pvp-season' : /PvE/i.test(foot) ? 'pve' : null };
}

// Always written with two decimals, so the point can be put back when it is missed.
// Read at several sizes, and only trusted when two of them agree.
async function fenceRep(rgba, W, H, x, s, ocr) {
  const read = async (k) => {
    const m = (await smallPrint(rgba, W, H, { x: x + 62 * s, y: 236 * s, w: 88 * s, h: 25 * s }, ocr, k, 3)).replace(/\s/g, '').match(/^([-–—]?)(\d{1,2})[.,]?(\d\d)$/);
    return m ? (m[1] ? -1 : 1) * Number(`${m[2]}.${m[3]}`) : null;
  };
  const k = Math.ceil(2 / s), seen = [];
  for (let i = 0; i < 4; i++) {
    const v = await read(k + i);
    if (v !== null && seen.includes(v)) return v;
    seen.push(v);
  }
  return null;
}

// Loyalty badge: I, II, III or IV in dark on a light plate. Counts the strokes.
function romanLevel(rgba, W, x, y, s) {
  const runs = (fy) => {
    let n = 0, on = false;
    for (let i = Math.round(x + 4 * s); i < x + 28 * s; i++) { const dark = lum(rgba, (Math.round(fy) * W + i) * 4) < 128; if (dark && !on) n++; on = dark; }
    return n;
  };
  const plate = lum(rgba, (Math.round(y + 5 * s) * W + Math.round(x + 16 * s)) * 4);
  if (plate < 150) return null;
  const mid = runs(y + 14 * s), low = runs(y + 20 * s);
  return mid >= 1 && mid <= 3 ? (mid === 3 && low === 2 ? 4 : mid) : null;
}

/* ---------- adding up several looks ---------- */
export class QuestScan {
  // quests: all quests of the mode, to know whose they are
  constructor(quests = []) {
    this.done = new Map(); this.open = new Set(); this.passes = new Map(); this.profile = { traders: {} };
    this.byId = new Map(quests.map((q) => [q.id, q])); this.blurred = new Set(); this.twins = new Set(); this.running = new Map(); this.seenAt = new Map();
  }

  add(r) {
    for (const [k, v] of Object.entries(r.traders)) {
      const t = (this.profile.traders[k] ??= {});
      if (v.rep !== null) t.rep = v.rep;
      if (v.level !== null) t.level = v.level;
    }
    if (r.level) this.profile.level = r.level;
    if (r.mode) this.profile.mode = r.mode;
    const mark = (ids, status) => ids.forEach((id) => (status === 'done' ? this.done.set(id, true) : status === 'open' ? this.open.add(id) : 0));
    // several quests can share a name, which says nothing about which of them it is (BEAR and USEC versions are one)
    const note = (ids) => { const any = ids.filter((id) => this.byId.get(id)?.faction === 'Any').length; if (any > 1 || (any && any < ids.length)) ids.forEach((id) => this.twins.add(id)); };
    if (r.opened) { note(r.opened.ids); mark(r.opened.ids, r.opened.status); }
    if (r.locked) return 'locked'; // locked quests would be mistaken for finished ones
    if (r.selected) { const p = this.passes.get(r.selected) ?? { show: false, open: false }; p[r.show ? 'show' : 'open'] = true; this.passes.set(r.selected, p); }
    if (!r.show) for (const id of r.unread ?? []) this.blurred.add(id);
    for (const q of r.quests) {
      note(q.ids);
      if (r.selected) q.ids.forEach((id) => this.seenAt.set(id, r.selected));
      if (q.status) mark(q.ids, q.status);
      else if (!r.show) mark(q.ids, 'open');
      else q.ids.forEach((id) => this.done.has(id) || this.done.set(id, false)); // finished, unless the second pass shows it as open
      if (!r.show && r.selected) (this.running.get(r.selected) ?? this.running.set(r.selected, new Set()).get(r.selected)).add(q.ids[0]);
    }
    return 'ok';
  }

  finished() { return [...this.done.keys()].filter((id) => !this.open.has(id)); }
  // Running for certain, which proves that everything before them is finished.
  started() { return [...this.open].filter((id) => !this.twins.has(id)); }
  unchecked() { return [...this.passes].filter(([, p]) => p.show && !p.open).map(([t]) => t); }

  // Finished beyond doubt: the game says so, or a later quest could not have been started otherwise.
  proven() {
    const out = new Set([...this.done].filter(([id, sure]) => sure && !this.twins.has(id)).map(([id]) => id)), todo = [...this.started(), ...out];
    while (todo.length) for (const r of this.byId.get(todo.pop())?.req ?? []) if (!out.has(r)) { out.add(r); todo.push(r); }
    return out;
  }

  // Finished quests that may just as well be running: a wrong tick hides items that are still needed.
  doubtful() {
    const proven = this.proven();
    return new Set(this.finished().filter((id) => {
      if (this.twins.has(id)) return true;
      if (proven.has(id)) return false;
      const q = this.byId.get(id);
      return !this.passes.get(this.seenAt.get(id) ?? q?.trader)?.open || this.blurred.has(id) || (q?.req ?? []).some((k) => this.open.has(k));
    }));
  }
}
