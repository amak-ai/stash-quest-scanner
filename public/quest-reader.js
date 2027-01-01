// Reads the TASKS screen of a trader. Positions are measured on a 1440p screenshot and scaled by height.
export const TRADERS = ['Prapor', 'Therapist', 'Fence', 'Skier', 'Peacekeeper', 'Mechanic', 'Ragman', 'Jaeger', 'Ref', 'Lightkeeper', 'BTR Driver'];
const STATUS = { completed: 'done', 'active!': 'open', active: 'open', ready: 'open', 'finished!': 'open', finished: 'open', failed: 'open', locked: 'locked' };

const lum = (d, p) => (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8;

/* ---------- finding text ---------- */
// How much each pixel stands out from its own pixel row, whatever the row colour. Short pieces of text can fill
// more than half of a pixel row; they are on one plain colour and are compared with the whole area ("flat").
function ink(rgba, W, H, r, flat, s = 1) {
  const x0 = Math.max(0, Math.round(r.x)), y0 = Math.max(0, Math.round(r.y)), w = Math.max(0, Math.min(W - x0, Math.round(r.w))), h = Math.max(0, Math.min(H - y0, Math.round(r.h)));
  const d = new Uint8Array(w * h), hist = new Uint32Array(256);
  const step = flat ? h : 1, mid = [];
  for (let y = 0; y < h; y += step) {
    hist.fill(0);
    for (let j = y; j < y + step; j++) for (let x = 0; x < w; x++) hist[d[j * w + x] = lum(rgba, ((j + y0) * W + x + x0) * 4)]++;
    let med = 0;
    for (let n = 0; (n += hist[med]) < (w * step) / 2; med++);
    for (let j = y; j < y + step; j++) mid.push(med);
  }
  // the flat strokes of a long name can fill most of a pixel row, so the rows around it have a say too
  const near = Math.max(2, Math.round(3 * s));
  for (let y = 0; y < h; y++) {
    const part = mid.slice(Math.max(0, y - near), y + near + 1).sort((a, b) => a - b), med = part[part.length >> 1];
    for (let i = y * w; i < (y + 1) * w; i++) d[i] = Math.max(0, Math.abs(d[i] - med) - 5);
  }
  return { d, w, h, x: x0, y: y0 };
}

// Stretches of true values, where holes of up to "gap" do not count: [[from, to], ...]
function spans(n, on, gap) {
  const out = [];
  for (let i = 0; i < n; i++) if (on(i)) { const l = out.at(-1); l && i - l[1] <= gap ? (l[1] = i + 1) : out.push([i, i + 1]); }
  return out;
}

// Lines of text in an area, and the parts of each line that stand clearly apart (a name and its status).
// Done here because the text recognition drops lines when it has to find them itself, above all in small pictures.
function textLines(g, size, apart = 1) {
  const lines = [], at = (x, y) => g.d[y * g.w + x] > 28;
  const rows = spans(g.h, (y) => { let n = 0; for (let x = 0; x < g.w; x++) if (at(x, y) && ++n > 1) return true; return false; }, Math.max(1, Math.round(size / 12)));
  for (const [y0, y1] of rows) {
    if (y1 - y0 < size * 0.45 || y1 - y0 > size * 1.5) continue;
    const parts = spans(g.w, (x) => { for (let y = y0; y < y1; y++) if (at(x, y)) return true; return false; }, size * apart).filter(([a, b]) => b - a > size * 0.25);
    if (parts.length) lines.push({ y0, y1, cut: y0 < 1 || y1 > g.h - 1, parts });
  }
  return lines;
}

/* ---------- reading text ---------- */
const SIZE = 32, PITCH = 56, MARGIN = 20; // letters are brought to one size, whatever the resolution
const cubic = (t) => [((2 - t) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2, ((4 - 3 * t) * t + 1) * t / 2, (t - 1) * t * t / 2];

// Puts pieces of text below each other in one picture and reads that: one word list per piece.
// pieces: { g: ink, x0, x1, y0, y1, size: height of the letters in the source, gain }
async function readPieces(pieces, ocr) {
  if (!pieces.length) return [];
  const pad = 2, zoomed = pieces.map((p) => { const k = SIZE / p.size; return { ...p, k, w: Math.ceil((p.x1 - p.x0 + 2 * pad) * k), h: Math.min(PITCH - 8, Math.ceil((p.y1 - p.y0 + 2 * pad) * k)) }; });
  const W = Math.max(...zoomed.map((p) => p.w)) + 2 * MARGIN, H = PITCH * pieces.length + MARGIN, data = new Uint8ClampedArray(W * H * 4).fill(255);
  zoomed.forEach(({ g, k, w, h, x0, y0, gain = 2 }, row) => {
    const px = (x, y) => (x < 0 || y < 0 || x >= g.w || y >= g.h ? 0 : g.d[y * g.w + x]), top = row * PITCH + Math.round((PITCH - h) / 2) + MARGIN / 2;
    const src = Math.ceil(h / k) + 4, tmp = new Float32Array(w * src), ys = y0 - pad - 1;
    for (let x = 0; x < w; x++) {
      const f = (x + 0.5) / k - 0.5 + x0 - pad, i = Math.floor(f), c = cubic(f - i);
      for (let y = 0; y < src; y++) tmp[y * w + x] = px(i - 1, y + ys) * c[0] + px(i, y + ys) * c[1] + px(i + 1, y + ys) * c[2] + px(i + 2, y + ys) * c[3];
    }
    for (let y = 0; y < h; y++) {
      const f = (y + 0.5) / k + 0.5, i = Math.floor(f), c = cubic(f - i);
      for (let x = 0; x < w; x++) {
        const v = (i > 0 ? tmp[(i - 1) * w + x] : 0) * c[0] + tmp[i * w + x] * c[1] + (i + 1 < src ? tmp[(i + 1) * w + x] : 0) * c[2] + (i + 2 < src ? tmp[(i + 2) * w + x] : 0) * c[3], o = ((top + y) * W + MARGIN + x) * 4;
        data[o] = data[o + 1] = data[o + 2] = 255 - v * gain;
      }
    }
  });
  const out = pieces.map(() => []);
  for (const w of await ocr({ data, w: W, h: H }, false)) { const i = Math.floor(((w.y0 + w.y1) / 2 - MARGIN / 2) / PITCH); if (w.text.trim()) out[i]?.push(w); }
  return out.map((ws) => ws.sort((a, b) => a.x0 - b.x0).map((w) => w.text.trim()).join(' '));
}

/* ---------- quest names ---------- */
const norm = (s) => s.replace(/\s*\[(PVP|PVE)[^\]]*\]?\s*$/i, '').toLowerCase().replace(/[‐-―]/g, '-').replace(/[’‘`]/g, "'").replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// capital I, l and 1 look the same in the game font
const alike = (s) => s.replace(/l/g, 'i');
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
// (the game draws 0 with a stroke, which is often read as 8; no two quest names differ in that alone)
const digits = (s) => (s.match(/\S*\d\S*/g) || []).join().replace(/8/g, '0');
// "Special Offer" is not a badly read "Special Order": the errors must not all sit in one word
const wordsFit = (a, b) => { const x = a.split(' '), y = b.split(' '); return x.length !== y.length || x.every((w, i) => { const max = Math.max(1, Math.floor(y[i].length / 4)); return distance(alike(w), alike(y[i]), max) <= max; }); };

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
      const d = distance(alike(t), alike(k), max);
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
// "active!" comes out as "activel" at times; no two states are that close to each other
function statusOf(text) {
  const t = text.toLowerCase().replace(/^\W+|[^\w!]+$/g, '');
  return STATUS[t] ?? STATUS[Object.keys(STATUS).find((k) => k.length > 5 && distance(t, k, 1) <= 1)] ?? null;
}

// Splits a status word off the end of a line.
export function splitStatus(ws) {
  const last = ws.at(-1), status = last ? statusOf(last.text) : null;
  // only when it stands apart from the name, so that a name ending in such a word survives
  const gap = ws.length > 1 ? last.x0 - ws.at(-2).x1 : 0;
  return status && gap > (last.y1 - last.y0) * 1.1 ? { status, rest: ws.slice(0, -1) } : { status: null, rest: ws };
}

// The two check boxes above the list sit in the same place at every size, so they tell where the game draws
// its interface and how large: title bars, black bars, wide screens and a game window on a shared desktop
// need no special case.
// Boxes are 25 units wide and 254 apart, in units of a 1440p screen.
function findBoxes(rgba, W, H) {
  const at = (x, y) => lum(rgba, (y * W + x) * 4), found = [], x1 = W - 64;
  const edge = (n, f) => { let t = 0; for (let i = 0; i < n; i++) t += f(i); return t / n; };
  for (let y = 4; y < H - 64; y++) for (let x = 4; x < x1; x++) {
    if (at(x, y) < 75) continue;
    const a = x;
    while (x < x1 && at(x, y) >= 75) x++;
    const n = x - a;
    if (n < 9 || n > 60) continue;
    const inside = at(a + (n >> 1), y + Math.round(n * 0.2)), out = at(a - 3, y + (n >> 1)), q = n >> 2;
    if (Math.abs(inside - out) > 25) continue;
    const mid = n - 2 * q, over = (v) => v - inside > 18;
    const side = (sx) => edge(mid, (i) => (over(Math.max(at(sx, y + q + i), at(sx + 1, y + q + i), at(sx - 1, y + q + i))) ? 1 : 0));
    const foot = Math.max(...[-2, -1, 0, 1, 2].map((e) => edge(mid, (i) => (over(at(a + q + i, y + n - 1 + e)) ? 1 : 0))));
    const corner = (cy) => [a, a + n - 1].every((cx) => Math.max(at(cx, cy), at(cx - 1, cy), at(cx + 1, cy), at(cx, cy + 1), at(cx, cy - 1)) - inside > 18); // letters are round
    if (foot > 0.9 && corner(y) && corner(y + n - 1) && side(a) > 0.9 && side(a + n - 1) > 0.9 && !found.some((b) => Math.abs(b.x - a) < 3 && Math.abs(b.y - y) < 4)) found.push({ x: a, y, n });
  }
  // the left side to a fraction of a pixel, because the scale is worked out from it
  const exact = (b) => { const y = b.y + (b.n >> 1), ground = at(b.x - 3, y); let t = 0, m = 0; for (let x = b.x - 2; x <= b.x + 2; x++) { const v = Math.max(0, at(x, y) - ground - 6); t += v * x; m += v; } return t / m; };
  const usual = Math.min(H / 1440, W / 2560);
  let best = null;
  for (const a of found) for (const b of found) {
    const gap = (b.x - a.x) / a.n;
    if (gap < 8.8 || gap > 11.5 || Math.abs(a.y - b.y) > 1 || Math.abs(a.n - b.n) > 2) continue;
    let s = (exact(b) - exact(a)) / 254;
    // more exact when it is one of the sizes to expect: full picture, a window with a title bar and borders,
    // or a window somewhere on a desktop
    const near = (Math.abs(H / 1440 - W / 2560) < 0.001 ? [H / 1440] : [H / 1440, W / 2560, (W - 2) / 2560, (H - 31) / 1440, ...[720, 768, 900, 1080, 1440].map((h) => h / 1440)]).sort((m, n) => Math.abs(m - s) - Math.abs(n - s))[0];
    if (Math.abs(near - s) < 2.5 / 254) s = near; // two and a half pixels off at most
    if (!best || Math.abs(s - usual) < Math.abs(best.s - usual)) best = { s, x: a.x - 35 * s, y: a.y - 433.5 * s, boxes: [a, b] };
  }
  return best;
}

// Tick in the box: true, false, or null when it cannot be told.
function ticked(rgba, W, b) {
  const q = Math.max(3, Math.round(b.n * 0.17)), v = [];
  for (let y = b.y + q; y < b.y + b.n - q; y++) for (let x = b.x + q; x < b.x + b.n - q; x++) v.push(lum(rgba, (y * W + x) * 4));
  v.sort((a, c) => a - c);
  // the tick covers about a tenth of the inside, so the brightest twentieth belongs to it
  const top = v[Math.floor(v.length * 0.95)] - v[v.length >> 2];
  return top > 32 ? true : top < 14 ? false : null;
}

export async function readTasks(rgba, W, H, ocr, match) {
  // 1. is this the task screen? find the two check boxes
  const at = findBoxes(rgba, W, H);
  if (!at) return null;
  const { s } = at, box = (x, y, w, h, flat) => ink(rgba, W, H, { x: at.x + x * s, y: at.y + y * s, w: w * s, h: h * s }, flat, s);
  const pieces = [], want = (p) => pieces.push(p) - 1;
  const whole = (g, size, apart, gain) => { const l = textLines(g, size * s, apart)[0]; return l ? want({ g, x0: l.parts[0][0], x1: l.parts.at(-1)[1], y0: l.y0, y1: l.y1, size: size * s, gain }) : -1; };
  const labels = [whole(box(66, 430, 210, 34, true), 24, 1), whole(box(320, 430, 170, 34, true), 24, 1)];

  // 2. the list, which goes on to the bottom of the picture where that is further down
  const low = at.y > 4 ? 1440 : Math.max(1440, Math.floor((H - at.y) / s - 2)), list = box(64, 482, 660, low - 80 - 482), rows = [];
  for (const l of textLines(list, 24 * s)) rows.push({ l, parts: l.parts.map(([x0, x1]) => ({ x0, x1, i: want({ g: list, x0, x1, y0: l.y0, y1: l.y1, size: 24 * s }) })) });

  // 3. the opened quest says what state it is in
  const right = at.x < 4 && at.y < 4 && W - 2560 * s > 20 * s ? (W - at.x) / s : 2560, head = box(820, 330, right - 910, 42), top = textLines(head, 32 * s)[0];
  const heading = (top?.parts ?? []).map(([x0, x1], i) => want({ g: head, x0, x1, y0: top.y0, y1: top.y1, size: (i ? 24 : 32) * s, gain: 3 }));

  // 4. trader cards, player level and game mode
  const cards = Array.from({ length: 11 }, (_, i) => ({ x: 11 + i * 166.7 })).filter((c) => at.x + (c.x + 160) * s < W);
  for (const c of cards) c.i = whole(box(c.x + 9, 198, 142, 23, true), 19, 1, 3);
  const foot = [...new Set([1440, low])].map((b) => whole(box(10, b - 78, 300, 26), 21, 1, 4));
  const text = await readPieces(pieces, ocr), get = (i) => text[i] ?? '';
  if (!/comp|plet/i.test(get(labels[0])) && !/l.?ock/i.test(get(labels[1]))) return null;
  const show = ticked(rgba, W, at.boxes[0]), locked = ticked(rgba, W, at.boxes[1]);
  if (show === null || locked === null) return null;

  const quests = [], unread = [];
  for (const { parts, l } of rows) {
    let { status, rest } = splitStatus(parts.map((p) => ({ ...p, text: get(p.i), y0: l.y0, y1: l.y1 })));
    const name = rest.map((p) => p.text).join(' ');
    if (/^(loyalty level|essential tasks|operational tasks)/i.test(name) || norm(name).length < 3) continue;
    let ids = match(name);
    if (!ids && !status) {
      // a long name leaves no gap before its status
      const words = name.split(' ');
      status = statusOf(words.pop());
      ids = status && match(words.join(' '));
    }
    if (ids) quests.push({ ids, status, text: name }); else if (!l.cut) unread.push(...(match.near?.(name) ?? []));
  }
  let opened = null;
  const state = heading.slice(1).map((i) => statusOf(get(i))).find(Boolean);
  if (state) { const ids = match(get(heading[0])); if (ids) opened = { ids, status: state }; }

  const traders = {};
  let selected = null, bright = 110;
  for (const c of cards) {
    const read = get(c.i).toLowerCase(), name = TRADERS.find((t) => distance(read, t.toLowerCase(), 2) <= (t.length > 5 ? 2 : t.length > 3 ? 1 : 0));
    if (!name) continue;
    c.name = name;
    const px = at.x + c.x * s, py = at.y;
    traders[name] = { rep: null, level: romanLevel(rgba, W, px + 6 * s, py + 78 * s, s) };
    const b = lum(rgba, (Math.round(py + 291 * s) * W + Math.round(px + 80 * s)) * 4);
    if (b > bright) { bright = b; selected = name; }
  }
  const fence = cards.find((c) => c.name === 'Fence'), n = await numbers(box, fence, [...new Set([2560, right])], s, ocr);
  if (fence) traders.Fence.rep = n.rep;
  const mode = foot.map(get).join(' ');
  return { show, locked, quests, opened, unread, selected, traders, level: n.level, mode: /PvP\s*[S5]\b/i.test(mode) ? 'pvp-season' : /PvE/i.test(mode) ? 'pve' : null };
}

// Player level and Fence reputation: each is read at four sizes, and three have to agree, or all in small pictures.
async function numbers(box, fence, rights, s, ocr) {
  const pieces = [], seen = { level: [], rep: [] }, out = { level: null, rep: null };
  const add = (g, size, kind) => {
    const l = textLines(g, size * s, 0.35)[0];
    if (!l) return;
    // a flat first stroke is the minus sign, which gets lost in reading
    const [x0, end] = l.parts[0], x1 = kind === 'level' ? end : l.parts.at(-1)[1], probe = x0 + Math.max(1, Math.round(size * s * 0.12));
    let n = 0;
    for (let y = l.y0; y < l.y1; y++) if (g.d[y * g.w + probe] > 50) n++;
    for (const k of [1, 1.2, 0.85, 1.4]) pieces.push({ g, x0, x1, y0: l.y0, y1: l.y1, size: size * s * k, gain: 3, kind, minus: n < size * s * 0.3 });
  };
  for (const r of rights) add(box(r - 234, 80, 34, 30, true), 25, 'level');
  if (fence) add(box(fence.x + 62, 236, 88, 25, true), 18, 'rep');
  (await readPieces(pieces, ocr)).forEach((t, i) => {
    // the game draws 0 with a stroke
    const { kind, minus } = pieces[i], m = t.replace(/\s/g, '').replace(/[@OØ]/g, '0').match(kind === 'level' ? /^()([1-9]\d?)$/ : /^([-–—~]?)(\d{1,2})[.,]?(\d\d)$/);
    if (!m || (kind === 'rep' && !!m[1] !== minus)) return;
    const v = kind === 'level' ? Number(m[2]) : (minus ? -1 : 1) * Number(`${m[2]}.${m[3]}`); // always two decimals
    seen[kind].push(v);
    if (seen[kind].filter((x) => x === v).length > (s < 0.7 ? 3 : 2)) out[kind] = v;
  });
  return out;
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
