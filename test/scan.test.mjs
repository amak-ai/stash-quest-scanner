// Draws a made-up stash the way the game does and checks that it is read back correctly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Library, Scanner, makePrint } from '../public/library.js';
import { StashCounter } from '../public/counter.js';
import { buildQuests } from '../scripts/quests.mjs';
import { buildHideout } from '../scripts/quests.mjs';
import { hideoutNeeds, activeQuests, needsByItem, withPrerequisites, judge, tally, prefer, balance } from '../public/needs.js';

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const LINE = [73, 81, 84];
class Img {
  constructor(W, H) { this.W = W; this.H = H; this.d = new Uint8ClampedArray(W * H * 4).fill(16); }
  rect(x, y, w, h, c) { for (let j = Math.max(0, y); j < Math.min(this.H, y + h); j++) for (let i = Math.max(0, x); i < Math.min(this.W, x + w); i++) this.d.set([...c, 255], (j * this.W + i) * 4); }
}
const items = Array.from({ length: 60 }, (_, i) => ({ id: `i${i}`, name: `Item ${i}`, short: `I${i}`, w: 1 + (i % 2), h: 1 + (i % 3 === 0 ? 1 : 0), wiki: '', blobs: Array.from({ length: 9 }, () => [rnd(), rnd(), rnd(), rnd(), [rnd() * 255, rnd() * 255, rnd() * 255]]) }));
function drawItem(img, it, x, y, k) {
  const W = it.w * 63 * k, H = it.h * 63 * k, t = Math.round(k);
  img.rect(x, y, W + t, H + t, [22, 30, 35]);
  for (const [a, b, c, d, col] of it.blobs) img.rect(Math.round(x + (6 + a * 25) * k), Math.round(y + (16 + b * 15) * k), Math.round((8 + c * 20) * k), Math.round((6 + d * 12) * k), col.map(Math.round));
  img.rect(x, y, W + t, t, LINE); img.rect(x, y + H, W + t, t, LINE); img.rect(x, y, t, H + t, LINE); img.rect(x + W, y, t, H + t, LINE);
}
const prints = items.map((it) => { const g = new Img(it.w * 63 + 1, it.h * 63 + 1); drawItem(g, it, 0, 0, 1); return makePrint(g.d, g.W, g.H, it.w, it.h); });
const lib = new Library(items, new Uint8Array(Buffer.concat(prints)));

function stash(k, rows = 10) {
  const img = new Img(1920 * k, 1080 * k), placed = [];
  for (let r = 0; r < rows; r += 2) for (let c = 0; c + 2 <= 10; c += 2) { const it = items[Math.floor(rnd() * items.length)]; drawItem(img, it, (1264 + c * 63) * k, (90 + r * 63) * k, k); placed.push(it.id); }
  return { img, placed };
}

for (const k of [1, 2]) test(`reads a full stash at ${1080 * k}p`, () => {
  const { img, placed } = stash(k);
  const r = new Scanner(lib).scan(img.d, img.W, img.H);
  assert.ok(Math.abs(r.pitch - 63 * k) < 0.5);
  assert.deepEqual(r.cells.map((c) => c.m && items[c.m.i].id).filter(Boolean).sort(), placed.sort());
});

const names = (r) => r.cells.map((c) => c.m && items[c.m.i].id).filter(Boolean).sort();

test('a darkened picture, a title bar and odd sizes do not matter', () => {
  const { img, placed } = stash(1);
  const dark = { ...img, d: img.d.map((v, i) => (i % 4 === 3 ? v : v * 0.7)) };
  assert.deepEqual(names(new Scanner(lib).scan(dark.d, dark.W, dark.H)), [...placed].sort());
  const W = img.W + 16, H = img.H + 39, win = new Uint8ClampedArray(W * H * 4).fill(243);
  for (let y = 0; y < img.H; y++) win.set(img.d.subarray(y * img.W * 4, (y + 1) * img.W * 4), ((y + 31) * W + 8) * 4);
  const r = new Scanner(lib).scan(win, W, H);
  assert.ok(Math.abs(r.pitch - 63) < 0.1);
  assert.deepEqual(names(r), [...placed].sort());
});

test('a few items stay found from frame to frame', () => {
  const img = new Img(1920, 1080), s = new Scanner(lib);
  for (let k = 0; k < 3; k++) drawItem(img, items[k * 2], 1264 + k * 126, 90, 1);
  for (let k = 0; k < 9; k++) assert.equal(names(s.scan(img.d, 1920, 1080)).length, 3);
});

test('an area in the grey of the lines is no grid and does not stall the scan', () => {
  const r = new Scanner(lib).scan(new Uint8ClampedArray(1920 * 1080 * 4).fill(82), 1920, 1080);
  assert.equal(r.cells.length, 0);
  assert.ok(r.ms < 3000);
});

function halveColour({ d, W, H }) {
  const lum = (p) => 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
    const px = [0, 4, W * 4, W * 4 + 4].map((o) => (y * W + x) * 4 + o), l = px.map(lum), mean = (f) => px.reduce((a, p, i) => a + f(p, i), 0) / 4;
    const diff = [0, 1, 2].map((c) => mean((p, i) => d[p + c] - l[i]));
    px.forEach((p, i) => { for (let c = 0; c < 3; c++) d[p + c] = l[i] + diff[c]; });
  }
}

test('highlighted items and their neighbours are found', () => {
  // the game keeps the grey border of wanted items and draws a bright cyan line right inside it, plus a
  // hexagon at the bottom left; shared video then averages the colour (not the brightness) of 2 x 2 pixels
  for (const k of [1, 2]) {
    const img = new Img(1920 * k, 1080 * k), placed = [];
    for (let r = 0; r < 8; r += 2) for (let c = 0; c < 10; c += 2) {
      const it = items[(r * 5 + c * 3) % items.length], x = (1264 + c * 63) * k, y = (90 + r * 63) * k, W = it.w * 63 * k, H = it.h * 63 * k;
      drawItem(img, it, x, y, k);
      placed.push(it.id);
      if ((r + c) % 4) continue;
      img.rect(x + 7 * k, y + H - 15 * k, 9 * k, 9 * k, [170, 200, 205]);
      for (const [e, col] of [[2, [35, 60, 68]], [1, [140, 245, 250]]]) {
        const a = e * k, w = W + k - 2 * a, h = H + k - 2 * a;
        img.rect(x + a, y + a, w, k, col); img.rect(x + a, y + a + h - k, w, k, col); img.rect(x + a, y + a, k, h, col); img.rect(x + a + w - k, y + a, k, h, col);
      }
    }
    halveColour(img);
    const r = new Scanner(lib).scan(img.d, img.W, img.H);
    assert.deepEqual(r.cells.map((c) => c.m && items[c.m.i].id).filter(Boolean).sort(), placed.sort());
  }
});

test('an empty picture gives nothing', () => { const g = new Img(1920, 1080); assert.equal(new Scanner(lib).scan(g.d, 1920, 1080).cells.length, 0); });

test('counting while scrolling counts each item once', () => {
  const all = Array.from({ length: 40 }, (_, i) => ({ x: 1264 + (i % 5) * 126, y: Math.floor(i / 5) * 126, w: 1, h: 1, m: { i: (i * 7) % 23, fir: false, also: [] } }));
  const c = new StashCounter();
  for (const s of [0, 60, 150, 300, 420, 200, 0]) c.add(all.map((q) => ({ ...q, y: q.y - s })).filter((q) => q.y >= 0 && q.y < 600), 63);
  assert.equal(c.map.size, 40);
});

test('hideout: only levels above the built one count, quests come first', () => {
  const h = buildHideout({ s: { id: 's', name: 'k', levels: [1, 2].map((level) => ({ level, itemRequirements: [{ item: 'i3', count: 5 * level, attributes: { foundInRaid: level === 2 } }, { item: 'zz', count: 1 }] })) } }, { k: 'Farm' }, new Set(['i3']));
  assert.deepEqual(hideoutNeeds(h, { s: 1 }).map((x) => [x.q.name, x.n.n, x.n.fir]), [['Farm level 2', 10, true]]);
  const n = needsByItem([], { keys: true }, hideoutNeeds(h, {})), m = (fir) => ({ i: 3, fir, also: [] });
  assert.equal(judge(m(false), items, n), 'build');
  assert.equal(judge(m(false), items, needsByItem([], {}, hideoutNeeds(h, { s: 1 }))), 'fir');
  n.get('i3').push({ q: {}, n: { kind: 'give', n: 1, fir: true } });
  assert.equal(judge(m(false), items, n), 'build');
  assert.equal(judge(m(true), items, n), 'keep');
});

test('quests: find plus hand over is one need, done quests drop out', () => {
  const task = (id, req, objectives) => ({ id, name: `${id} name`, trader: 't', objectives, taskRequirements: req.map((x) => ({ task: x, status: ['complete'] })) });
  const give = { id: 'o', type: 'giveItem', items: ['i1'], count: 3, foundInRaid: true, description: 'd' };
  const q = buildQuests({ tasks: { a: task('a', [], [give, { ...give, type: 'findItem' }]), b: task('b', ['a'], [{ ...give, items: ['i2'], foundInRaid: false }]) } }, { 'a name': 'First' }, { t: 'Prapor' }, new Set(['i1', 'i2']));
  assert.equal(q[0].name, 'First');
  assert.equal(q[0].needs.length, 1);
  assert.deepEqual([...withPrerequisites('b', q)].sort(), ['a', 'b']);
  const opt = { done: new Set(), faction: 'Any', keys: true };
  const n = needsByItem(activeQuests(q, opt), opt);
  assert.equal(judge({ i: 1, fir: true, also: [] }, items, n), 'keep');
  assert.equal(judge({ i: 1, fir: false, also: [] }, items, n), 'fir');
  assert.equal(judge({ i: 1, fir: null, also: [] }, items, n), 'check');
  assert.equal(judge({ i: 2, fir: false, also: [] }, items, n), 'keep');
  assert.equal(judge({ i: 5, fir: false, also: [] }, items, n), null);
  const k = new Map([['i7', [{ q: {}, n: { kind: 'key', n: 1, fir: false } }]]]);
  assert.equal(judge({ i: 7, fir: false, also: [] }, items, k), 'key');
  k.get('i7').push({ q: {}, n: { kind: 'give', n: 1, fir: true } });
  assert.equal(judge({ i: 7, fir: false, also: [] }, items, k), 'key');
  assert.equal(judge({ i: 7, fir: true, also: [] }, items, k), 'keep');
  assert.equal(tally([{ i: 1, fir: true, also: [] }], items, n)[0].needFir, 3);
  assert.equal(activeQuests(q, { ...opt, done: new Set(['a']) }).length, 1);
});

test('of two items that look alike, the one a quest wants is named', () => {
  const its = [{ id: 'secure' }, { id: 'encrypted' }], want = new Map([['secure', [{ q: {}, n: { kind: 'give', n: 2, fir: true } }]]]), none = new Map();
  const read = { i: 1, also: [0], fir: true };
  for (const maps of [[want, none], [none, want]]) assert.deepEqual(prefer(read, its, ...maps), { i: 0, also: [1], fir: true });
  assert.equal(prefer(read, its, none, none), read);
  assert.equal(prefer(null, its, want), null);
  assert.equal(prefer(false, its, want), false);
});

test('have against need: what is missing and what can be sold', () => {
  const w = (n, o = {}) => ({ q: {}, n: { kind: 'give', n, fir: false, items: ['x'], ...o } }), many = (k, fir) => Array.from({ length: k }, () => ({ fir }));
  const b = (have, wants, all) => { const r = balance(have, wants, all); return [r.missFir, r.missAny, r.spare.length, r.later]; };
  const two = [w(2, { fir: true })];
  assert.deepEqual(b(many(1, true), two), [1, 0, 0, 0]);
  assert.deepEqual(b(many(2, true), two), [0, 0, 0, 0]);
  assert.deepEqual(b(many(3, true), two), [0, 0, 1, 0]);
  assert.deepEqual(b(many(3, false), two), [2, 0, 3, 0]); // none of them counts
  assert.deepEqual(b([...many(1, true), ...many(2, null)], two), [1, 0, 0, 0]); // unclear marks are not sold
  assert.deepEqual(b([...many(3, true), ...many(1, false)], [w(2, { fir: true }), w(1)]), [0, 0, 1, 0]);
  assert.equal(balance([...many(3, true), ...many(1, false)], [w(2, { fir: true }), w(1)]).spare[0].fir, true);
  assert.deepEqual(b(many(5, false), [w(2)], [w(2), w(2, { kind: 'build' })]), [0, 0, 1, 2]); // the hideout wants two of the three
  assert.deepEqual(b(many(4, false), [w(2), w(10, { items: ['x', 'y'] })]), [0, 0, 0, 0]); // "any 10 foods" keeps them
  assert.deepEqual(b(many(4, true), [w(3, { fir: true, items: ['x', 'y'] })]), [0, 0, 1, 0]);
});

test('a container opened on top of the stash is counted on its own', () => {
  const P = 84, cell = (x, y, i) => ({ x, y, w: 1, h: 1, m: { i, fir: true, also: [] } });
  const stash = Array.from({ length: 30 }, (_, i) => cell(1687 + (i % 10) * P, 116 + Math.floor(i / 10) * P, i)), pouch = [0, 1, 2, 3].map((i) => cell(1220 + (i % 2) * P, 999 + (i >> 1) * P, 90 + i));
  const first = new StashCounter(); first.add([...stash, ...pouch], P);
  assert.equal(first.map.size, 30);
  const box = new StashCounter(first);
  box.add([...stash, ...pouch], P); // nothing opened yet
  assert.equal(box.map.size, 0);
  const inside = [0, 1].map((i) => cell(608 + i * P, 133, 50 + i));
  box.add([...stash.slice(0, 20), ...pouch, ...inside], P); box.add([...stash, ...pouch, ...inside], P);
  assert.deepEqual(box.matches().map((m) => m.i), [50, 51]);
});

// the padlock of the game, 17 x 17 pixels, brightness in steps of ten
const PADLOCK = 'deeedccccccccddefdeedhmrvvulgddeeedddepuvuuuuphdeeedddftuuoorutpdeededemtogcccotsecdd'
  + 'ecfotlccccltsfccdecfoskbccckssfcceeiprrqppppqrrpicedjqqqqqqqqqqqqjcddjqqqqqooqqqqqjcd'
  + 'dippppoddippppicddioooonddiooooicddiooooneemooooiccdhnnnnnkkmnnnnhccdhmmmmmmmmmmmmhcd'
  + 'dhmmmmmmmmmmmmgceeddccccddddccccce';
function lockItem(img, it, x, y, k) {
  const W = it.w * 63 * k, H = it.h * 63 * k, t = Math.round(k);
  for (let j = y + t; j < y + H; j++) for (let i = x + t; i < x + W; i++) {
    const p = (j * img.W + i) * 4, stripe = (i + j) % Math.round(12 * k) < 5 * k ? 13 : 0;
    for (let c = 0; c < 3; c++) img.d[p + c] = img.d[p + c] * 0.415 + 13 + stripe;
  }
  for (let j = 0; j < 17; j++) for (let i = 0; i < 17; i++) { const v = (PADLOCK.charCodeAt(j * 17 + i) - 97) * 10; if (v > 60) img.rect(Math.round(x + W / 2 + (i - 8) * k), Math.round(y + H / 2 + (j - 8) * k), t, t, [v, v, v]); }
}
for (const k of [1, 2]) test(`locked items with stripes and a padlock are read at ${1080 * k}p`, () => {
  const img = new Img(1920 * k, 1080 * k), want = [];
  for (let n = 0; n < 20; n++) { const it = items[n], x = (1264 + (n % 5) * 126) * k, y = (90 + Math.floor(n / 5) * 126) * k; drawItem(img, it, x, y, k); lockItem(img, it, x, y, k); want.push(it.id); }
  const got = names(new Scanner(lib).scan(img.d, img.W, img.H));
  assert.ok(got.every((id) => want.includes(id)), 'no wrong names');
  // these made-up items carry no name, which in the game settles most of the rest
  assert.ok(got.length >= 10, `${got.length} of 20`);
});
