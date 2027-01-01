// Item fingerprints and matching.
import { S, SLOT, CAP_W, CAP_H, artMask, normalise, normCaption, referenceCaption, dot, rotateArt, sampleArt, sampleCaption, tickScore, lineMask, softMask, estimatePitch, findCells } from './core.js';

export const printSize = (w, h) => w * h * S * S * 3 + CAP_W * CAP_H;

// Fingerprint of a reference grid image (63 px per slot + 1), as bytes.
export function makePrint(rgba, W, H, w, h) {
  const out = new Uint8Array(printSize(w, h));
  out.set(sampleArt(rgba, W, H, 0, 0, w, h, (W - 1) / (w * SLOT)).map(Math.round));
  out.set(sampleCaption(rgba, W, H, w * SLOT, 0, 1, 0, 0, 0).map(Math.round), w * h * S * S * 3);
  return out;
}

// the part of the picture that a padlock leaves free, as positions in the masked picture
const openCache = new Map();
function openPart(w, h) {
  const k = w * 10 + h;
  if (!openCache.has(k)) {
    const u = SLOT / S, out = [];
    artMask(w, h).forEach((o, n) => {
      const c = (o / 3) | 0, x = ((c % (w * S)) + 0.5) * u - (w * SLOT) / 2, y = (Math.floor(c / (w * S)) + 0.5) * u - (h * SLOT) / 2;
      if (Math.abs(x) > 10 || Math.abs(y) > 11) out.push(n);
    });
    openCache.set(k, Uint32Array.from(out));
  }
  return openCache.get(k);
}

// The padlock, 17 x 17 pixels at 1080p, brightness in steps of ten (a = black).
const LK = 17, LOCK_ALL = Uint32Array.from({ length: LK * LK }, (_, i) => i);
const LOCK = normalise(Float32Array.from('deeedccccccccddefdeedhmrvvulgddeeedddepuvuuuuphdeeedddftuuoorutpdeededemtogcccotsecdd'
  + 'ecfotlccccltsfccdecfoskbccckssfcceeiprrqppppqrrpicedjqqqqqqqqqqqqjcddjqqqqqooqqqqqjcd'
  + 'dippppoddippppicddioooonddiooooicddiooooneemooooiccdhnnnnnkkmnnnnhccdhmmmmmmmmmmmmhcd'
  + 'dhmmmmmmmmmmmmgceeddccccddddccccce', (c) => (c.charCodeAt(0) - 97) * 10), LOCK_ALL).v;

function padlock(rgba, W, H, { x, y, w, h }, s) {
  const cx = x + (w * SLOT * s) / 2, cy = y + (h * SLOT * s) / 2, R = (LK - 1) / 2, N = LK + 2, buf = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const px = Math.round(cx + (i - R - 1) * s), py = Math.round(cy + (j - R - 1) * s), p = (py * W + px) * 4;
    if (px >= 0 && py >= 0 && px < W && py < H) buf[j * N + i] = (rgba[p] + rgba[p + 1] + rgba[p + 2]) / 3;
  }
  const cut = new Float32Array(LK * LK);
  for (let oy = 0; oy < 3; oy++) for (let ox = 0; ox < 3; ox++) {
    for (let j = 0; j < LK; j++) for (let i = 0; i < LK; i++) cut[j * LK + i] = buf[(j + oy) * N + i + ox];
    const c = normalise(cut, LOCK_ALL);
    if (c.sd > 20 && dot(c.v, LOCK) > 0.75) return true;
  }
  return false;
}

// Is it certain enough to name the item? score: picture, cap: name, lead: distance to the best other item
const sure = (score, cap, lead) => score >= 0.955 || (score >= 0.8 && cap >= 0.4 && score + cap >= 1.35)
  // not a close match, for example because the game shows the item at a slightly different angle: it still counts
  // if no other item comes near and the name does not speak against it
  || (score >= 0.75 && cap >= 0.7 && lead >= 0.1) || (score >= 0.8 && cap >= 0.3 && lead >= 0.28) || (score >= 0.9 && cap >= 0.3 && lead >= 0.1);
const sureLocked = (score, cap, lead) => score >= 0.97 || (score >= 0.55 && cap >= 0.75) || (score >= 0.55 && cap >= 0.45 && lead >= 0.12)
  || (score >= 0.8 && cap >= 0.2 && lead >= 0.18) || (score >= 0.57 && cap >= 0.25 && lead >= 0.2);

export class Library {
  // items: [{id, short, w, h}], bytes: all prints back to back, in the same order
  constructor(items, bytes) {
    this.items = items;
    this.bytes = bytes;
    this.offsets = [];
    this.byShape = new Map();
    let o = 0;
    items.forEach((it, i) => {
      this.offsets.push(o);
      o += printSize(it.w, it.h);
      const add = (w, h, rot) => {
        const k = `${w}x${h}`;
        if (!this.byShape.has(k)) this.byShape.set(k, []);
        this.byShape.get(k).push({ i, rot });
      };
      add(it.w, it.h, false);
      if (it.w !== it.h) add(it.h, it.w, true);
    });
    if (o !== bytes.length) throw new Error('Fingerprint file does not match the item list. Run "npm run update-data" again.');
    this.buckets = new Map();
  }

  bucket(w, h) {
    const k = `${w}x${h}`;
    if (!this.buckets.has(k)) {
      const idx = artMask(w, h);
      this.buckets.set(k, (this.byShape.get(k) || []).map(({ i, rot }) => {
        const it = this.items[i], o = this.offsets[i], n = it.w * it.h * S * S * 3;
        let art = Float32Array.from(this.bytes.subarray(o, o + n));
        if (rot) art = rotateArt(art, it.w, it.h);
        return { i, rot, v: normalise(art, idx).v, cap: null, capAt: o + n };
      }));
    }
    return this.buckets.get(k);
  }

  caption(e) {
    return (e.cap ??= referenceCaption(this.bytes.subarray(e.capAt, e.capAt + CAP_W * CAP_H)));
  }

  // Is a the better answer than b beyond doubt? Names that differ in one digit look alike as a whole,
  // so the caption is judged only on what tells the two names apart: 1 = exactly a, -1 = exactly b.
  clearly(a, b) {
    if (a.score - b.score > 0.04) return true;
    const ca = this.caption(a.e), cb = this.caption(b.e), same = dot(ca, cb);
    if (same > 0.995) return false;
    return (a.cap - b.cap) / (1 - same) > 0.2;
  }

  // Identify one cell. Returns null for empty slots and false for anything we cannot name with confidence.
  // The game darkens a locked item, draws stripes over it and puts a padlock in the middle.
  match(rgba, W, H, cell, pitch) {
    const lock = padlock(rgba, W, H, cell, pitch / SLOT);
    return (lock && this.compare(rgba, W, H, cell, pitch, true)) || this.compare(rgba, W, H, cell, pitch, false);
  }

  compare(rgba, W, H, cell, pitch, lock) {
    const { x, y, w, h } = cell, s = pitch / SLOT, idx = artMask(w, h);
    const open = lock && openPart(w, h);
    const art = (v) => (lock ? normalise(v, open).v : v);
    const base = normalise(sampleArt(rgba, W, H, x, y, w, h, s), idx);
    base.v = art(base.v);
    if (base.sd < 2.5) return null;
    const list = this.bucket(w, h);
    if (!list.length) return false;
    // dozens of keys share one picture, so keep everything close to the best, however many there are
    const all = list.map((e) => ({ e, v: lock ? (e.open ??= art(e.v)) : e.v })).map((t) => ({ ...t, score: dot(base.v, t.v) })).sort((a, b) => b.score - a.score);
    if (all[0].score < (lock ? 0.35 : 0.55)) return false;
    const top = all.filter((t, k) => k < 12 || t.score > all[0].score - 0.06);
    // sub-cell alignment: the border can be off by a pixel at uneven UI scales
    if (top[0].score < 0.985) {
      const R = top[0].score < 0.955 ? 3 : 1; // artwork is sometimes placed a little differently
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        if (!dx && !dy) continue;
        const v = art(normalise(sampleArt(rgba, W, H, x + dx * Math.max(1, s), y + dy * Math.max(1, s), w, h, s), idx).v);
        for (const t of top) t.score = Math.max(t.score, dot(v, t.v));
      }
      top.sort((a, b) => b.score - a.score);
    }
    // near-identical art (keys, ammo, cases): the caption decides
    // a practically perfect picture is not overruled by the name of one that fits clearly less
    const near = top.filter((t) => t.score > top[0].score - (top[0].score > 0.975 ? 0.025 : 0.05));
    const caps = [];
    const fine = near.length > 1 ? 0.25 : 0.5; // one digit can be all that differs
    for (let dy = -1; dy <= 1; dy += fine) for (let dx = -1; dx <= 1; dx += fine) caps.push(normCaption(sampleCaption(rgba, W, H, x + w * pitch, y, s, dx, dy)));
    for (const t of near) {
      const c = this.caption(t.e);
      t.cap = -1;
      for (const v of caps) t.cap = Math.max(t.cap, dot(v, c));
      t.total = t.score + 0.25 * Math.max(0, t.cap);
    }
    near.sort((a, b) => b.total - a.total);
    const a = near[0];
    let other = 0; // how well the best other item fits
    for (const t of all) if (t.e.i !== a.e.i && t.score > other) other = t.score;
    if (!(lock ? sureLocked : sure)(a.score, a.cap, a.score - other)) return false;
    const tick = tickScore(rgba, W, H, x + w * pitch, y + h * pitch, s);
    return {
      i: a.e.i, score: a.score, cap: a.cap,
      // other items this could just as well be
      also: near.filter((t) => t !== a && !this.clearly(a, t)).slice(0, 8).map((t) => t.e.i),
      // null = cannot tell: the tick is nearly invisible on white items
      fir: tick > 0.58 ? true : cornerBright(rgba, W, H, x + w * pitch, y + h * pitch, s) ? null : false,
      tick,
    };
  }
}

function cornerBright(rgba, W, H, xRight, yBottom, s) {
  let n = 0, t = 0;
  for (let j = 5; j < 19; j++) for (let i = 4; i < 17; i++) {
    const x = Math.round(xRight - i * s), y = Math.round(yBottom - j * s);
    if (x < 0 || y < 0 || x >= W || y >= H) continue;
    n++;
    if (rgba[(y * W + x) * 4 + 1] > 105) t++;
  }
  return t > n * 0.04;
}

const ENOUGH = 6; // cells that make a result trustworthy

export class Scanner {
  constructor(lib) { this.lib = lib; this.pitch = 0; this.soft = 0; this.cache = new Map(); this.idle = 0; }

  scan(rgba, W, H) {
    const t0 = performance.now(), hard = lineMask(rgba, W, H);
    let r = null;
    if (this.pitch) {
      r = this.read(rgba, W, H, findCells(rgba, W, H, this.pitch, this.mask(hard, rgba, W, H)), this.pitch);
      // few or mostly unreadable cells: maybe the size or the picture has changed, so have another look,
      // but not every time, because there may simply be just a few items
      if (r.cells.length < ENOUGH || !readable(r)) r.poor = !r.named || ++this.idle % 6 === 1;
      else this.idle = 0;
    }
    if (!r || r.poor) r = this.calibrate(rgba, W, H, hard, r);
    if (!r.cells.length) return { pitch: 0, cells: [], ms: performance.now() - t0 };
    this.cache = r.cache;
    return { pitch: r.pitch, cells: r.cells, ms: performance.now() - t0 };
  }

  // 0 = lines of the usual brightness, 1 = faint ones as well, 2 = only by being brighter than their surroundings
  mask(hard, rgba, W, H) {
    if (!this.soft) return hard;
    const m = softMask(rgba, W, H);
    if (this.soft === 1) for (let i = 0; i < m.length; i++) m[i] |= hard[i];
    return m;
  }

  // Find the slot size: what the game uses at this resolution, or else measured from the lines. Normal
  // lines are looked for first. If that leaves items out, fainter ones are tried too; while no inventory
  // is open that is done only now and then, to keep the load low.
  calibrate(rgba, W, H, hard, old) {
    const usual = [(SLOT * H) / 1080, (SLOT * W) / 1920], ok = (p) => p >= 30 && p <= 260;
    let best = old || { cells: [], named: 0, cache: new Map(), pitch: 0 }, soft = old ? this.soft : 0;
    const attempt = (mask, isSoft, measured = estimatePitch(mask, W, H)) => {
      const tries = [];
      // the exact size if the measured one agrees with it, otherwise the measured one first
      const near = usual.find((p) => Math.abs(p - measured) < 0.2);
      for (const p of near ? [near] : [measured, ...usual]) if (ok(p) && !tries.some((q) => Math.abs(q - p) < 0.1)) tries.push(p);
      for (let p of tries) {
        let cells = findCells(rgba, W, H, p, mask);
        if (p === measured && p !== near) {
          const fine = refinePitch(cells, p);
          if (Math.abs(fine - p) > 0.03) cells = findCells(rgba, W, H, p = fine, mask);
        }
        if (isSoft === 1 && cells.length <= best.cells.length + 2) continue;
        const r = this.read(rgba, W, H, cells, p);
        if (r.named > best.named || (r.named === best.named && !best.cells.length)) { best = r; soft = isSoft; }
        if (best.named >= ENOUGH && p === measured) break;
      }
    };
    attempt(hard, 0);
    if (old || this.idle++ % 6 === 0) {
      const faint = softMask(rgba, W, H), both = faint.map((v, i) => v | hard[i]);
      attempt(both, 1);
      // washed out pictures: nearly everything has the brightness of lines, so only the thin ones count
      if (best.cells.filter((c) => c.m === false).length > best.cells.length * 0.4) attempt(faint, 2);
      // a small piece of a screenshot: too few lines to measure, so try the sizes people have
      if (best.named < ENOUGH) for (const p of [63, 84, 126]) if (best.pitch !== p) attempt(hard, 0, p);
    }
    this.pitch = best.named && readable(best) ? best.pitch : 0;
    this.soft = soft;
    if (!this.pitch && old) this.idle = 1;
    return best;
  }

  read(rgba, W, H, cells, pitch) {
    const cache = new Map();
    let named = 0;
    for (const c of cells) {
      const k = `${c.x},${c.y},${c.w},${c.h}`, sig = signature(rgba, W, H, c, pitch), old = this.cache.get(k);
      const hit = old && Math.abs(old.pitch - pitch) < 0.3 && old.sig.every((v, i) => Math.abs(v - sig[i]) < 5) ? old : { sig, pitch, m: this.lib.match(rgba, W, H, c, pitch) };
      cache.set(k, hit);
      this.cache.set(k, hit); // a second try in the same frame need not look at the same cell again
      if ((c.m = hit.m)) named++;
    }
    return { cells, pitch, cache, named };
  }
}

// empty slots say nothing, but a quarter of the rest should have a name
function readable(r) {
  return r.named >= r.cells.filter((c) => c.m !== null).length * 0.25;
}

// Cells of one grid lie whole slots apart, so far apart ones give the slot size very exactly.
function refinePitch(cells, pitch) {
  let a = 0, b = 0;
  for (const c of cells.slice(0, 150)) for (const k of cells.slice(0, 150)) for (const d of [c.x - k.x, c.y - k.y]) {
    const n = Math.round(d / pitch);
    if (n < 1 || n > 14 || Math.abs(d - n * pitch) > 1 + n * 0.13) continue;
    a += n * d; b += n * n;
  }
  return b ? a / b : pitch;
}

// Cheap sparse sample to notice that a cell has not changed since the last frame.
function signature(rgba, W, H, c, pitch) {
  const out = [], n = 9;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = Math.min(W - 1, Math.round(c.x + ((i + 0.5) / n) * c.w * pitch)), y = Math.min(H - 1, Math.round(c.y + ((j + 0.5) / n) * c.h * pitch));
    out.push(rgba[(y * W + x) * 4 + 1]);
  }
  return out;
}
