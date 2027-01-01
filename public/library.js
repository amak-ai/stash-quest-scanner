// Item fingerprints and matching.
import { S, SLOT, CAP_W, CAP_H, artMask, normalise, normCaption, referenceCaption, dot, rotateArt, sampleArt, sampleCaption, tickScore, lineMask, estimatePitch, findCells } from './core.js';

export const printSize = (w, h) => w * h * S * S * 3 + CAP_W * CAP_H;

// Fingerprint of a reference grid image (63 px per slot + 1), as bytes.
export function makePrint(rgba, W, H, w, h) {
  const out = new Uint8Array(printSize(w, h));
  out.set(sampleArt(rgba, W, H, 0, 0, w, h, (W - 1) / (w * SLOT)).map(Math.round));
  out.set(sampleCaption(rgba, W, H, w * SLOT, 0, 1, 0, 0, 0).map(Math.round), w * h * S * S * 3);
  return out;
}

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
  match(rgba, W, H, cell, pitch) {
    const { x, y, w, h } = cell, s = pitch / SLOT, idx = artMask(w, h);
    const base = normalise(sampleArt(rgba, W, H, x, y, w, h, s), idx);
    if (base.sd < 2.5) return null;
    const list = this.bucket(w, h);
    if (!list.length) return false;
    // dozens of keys share one picture, so keep everything close to the best, however many there are
    const all = list.map((e) => ({ e, score: dot(base.v, e.v) })).sort((a, b) => b.score - a.score);
    if (all[0].score < 0.55) return false;
    const top = all.filter((t, k) => k < 12 || t.score > all[0].score - 0.06);
    // sub-cell alignment: the border can be off by a pixel at uneven UI scales
    if (top[0].score < 0.985) {
      const R = top[0].score < 0.955 ? 3 : 1; // artwork is sometimes placed a little differently
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        if (!dx && !dy) continue;
        const v = normalise(sampleArt(rgba, W, H, x + dx * Math.max(1, s), y + dy * Math.max(1, s), w, h, s), idx).v;
        for (const t of top) t.score = Math.max(t.score, dot(v, t.e.v));
      }
      top.sort((a, b) => b.score - a.score);
    }
    // near-identical art (keys, ammo, cases): the caption decides
    let near = top.filter((t) => t.score > top[0].score - 0.05);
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
    if (a.score < 0.955 && !(a.score > 0.8 && a.cap > 0.4)) return false;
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

export class Scanner {
  constructor(lib) { this.lib = lib; this.pitch = 0; this.cache = new Map(); }

  scan(rgba, W, H) {
    const t0 = performance.now();
    const mask = lineMask(rgba, W, H);
    // the size used last, then what the game uses at this resolution, then measure it
    let pitch = 0, cells = [];
    const tries = [this.pitch, (SLOT * H) / 1080, (SLOT * W) / 1920, () => estimatePitch(mask, W, H)];
    for (let i = 0; i < tries.length; i++) {
      if (cells.length >= 6 && (i === 1 || i === 3)) break; // previous size still fits, or a standard one does
      const p = typeof tries[i] === 'function' ? tries[i]() : tries[i];
      if (p < 30 || p > 260 || tries.slice(0, i).some((q) => Math.abs(q - p) < 0.1)) continue;
      const found = findCells(rgba, W, H, p, mask);
      if (found.length > cells.length) { cells = found; pitch = p; }
    }
    if (!cells.length) return { pitch: 0, cells, ms: performance.now() - t0 };
    if (Math.abs(pitch - this.pitch) > 0.3) this.cache.clear();
    this.pitch = pitch;
    const next = new Map();
    for (const c of cells) {
      const k = `${c.x},${c.y},${c.w},${c.h}`, sig = signature(rgba, W, H, c, pitch), old = this.cache.get(k);
      const hit = old && old.sig.every((v, i) => Math.abs(v - sig[i]) < 5) ? old : { sig, m: this.lib.match(rgba, W, H, c, pitch) };
      next.set(k, hit);
      c.m = hit.m;
    }
    this.cache = next;
    // mostly unreadable cells: probably the wrong size, so look again next time
    if (cells.filter((c) => c.m).length < cells.length * 0.25) this.pitch = 0;
    return { pitch, cells, ms: performance.now() - t0 };
  }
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
