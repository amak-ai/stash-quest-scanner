// Detection core: finds item cells in a game frame and identifies them.
// Pure functions on RGBA buffers, so it runs in a Web Worker and in Node tests alike.

export const SLOT = 63; // size of one inventory slot at 1080p, in pixels
export const S = 14; // art samples per slot (each covers 4.5 x 4.5 px)
export const CAP_W = 60; // caption strip, sampled at 1080p resolution
export const CAP_H = 12;
const CAP_CLIP = 60; // darker than this is background, not lettering
const MAX_W = 7;
const MAX_H = 7;

/* ---------- 1. grid lines ---------- */

// Item borders are drawn in a fixed bluish grey (73,81,84). Shared video stores colour at half
// resolution, which smears the hue of a one-pixel line, so this goes by brightness and only
// loosely by colour. Near the top of the screen the menu background shines through and brightens
// the lines, so thin greyish ridges count as well.
// Result: bit 1 = may be part of a vertical line, bit 2 = may be part of a horizontal line.
export function lineMask(rgba, W, H) {
  const n = W * H, m = new Uint8Array(n), Y = new Uint8Array(n), d = 4, dy = d * W;
  for (let i = 0, p = 0; i < n; i++, p += 4) Y[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const y = Y[i];
    if (y < 70) continue;
    const u = rgba[p + 2] - y, v = rgba[p] - y;
    // wanted items have a bright cyan line right beside the grey one, and shared video smears
    // that colour over the grey line, so cyan-tinted lines count as well
    const glow = u > -16 && u < 60 && v > -90 && v < 12;
    if (!glow && (y > 160 || u < -34 || u > 26 || v < -24 || v > 20)) continue;
    const inside = i >= dy + d && i + dy + d < n;
    // evenly coloured areas (a hovered item, a grey window) are no lines, even in the right grey
    if (y <= 94) { if (!inside || !solid(Y, i, W)) m[i] = 3; continue; }
    if (!inside) continue;
    // darker on both sides, two to four pixels away: lettering of the next item can come that close
    // darker on both sides; lettering of the next item can come close on one of them
    const t = y - 14, near = (k, o) => Y[i + o * k] < t;
    const thin = (k) => (near(k, -4) && (near(k, 4) || near(k, 3))) || (near(k, 4) && near(k, -3));
    if (thin(1)) m[i] = 1;
    if (thin(W)) m[i] |= 2;
    // where lines cross, only the diagonal neighbours are darker
    if (!m[i] && Y[i - dy - d] < t && Y[i - dy + d] < t && Y[i + dy - d] < t && Y[i + dy + d] < t) m[i] = 3;
  }
  return m;
}

function solid(Y, i, W) {
  const y = Y[i], a = 4 * W;
  for (const o of [4, a, a + 4, a - 4]) if (Math.abs(Y[i + o] - y) > 3 || Math.abs(Y[i - o] - y) > 3) return false;
  return true;
}

// The same for pictures in which the lines do not have their usual brightness: scaled captures, HDR,
// image filters, strong compression. Any thin line that is a little brighter than both sides counts.
export function softMask(rgba, W, H) {
  const n = W * H, m = new Uint8Array(n), Y = new Uint8Array(n), a = 2 * W, b = 3 * W;
  for (let i = 0, p = 0; i < n; i++, p += 4) Y[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  for (let y = 3; y < H - 3; y++) for (let x = 3, i = y * W + 3; x < W - 3; x++, i++) {
    const t = Y[i] - 6;
    if (t < 10) continue;
    const u = rgba[i * 4 + 2] - Y[i], v = rgba[i * 4] - Y[i];
    if (u < -20 || u > 70 || v < -95 || v > 16) continue;
    if ((Y[i - 2] < t || Y[i - 3] < t) && (Y[i + 2] < t || Y[i + 3] < t)) m[i] = 1;
    if ((Y[i - a] < t || Y[i - b] < t) && (Y[i + a] < t || Y[i + b] < t)) m[i] |= 2;
    if (!m[i] && Y[i - b - 3] < t && Y[i - b + 3] < t && Y[i + b - 3] < t && Y[i + b + 3] < t) m[i] = 3;
  }
  return m;
}

// Keep only pixels belonging to straight runs of at least minLen (one-pixel gaps allowed).
function longRuns(mask, W, H, minLen, vertical) {
  const bit = vertical ? 1 : 2;
  const out = new Uint8Array(W * H);
  const outer = vertical ? W : H, inner = vertical ? H : W;
  const so = vertical ? 1 : W, si = vertical ? W : 1;
  for (let o = 0; o < outer; o++) {
    let start = -1, last = -1;
    for (let i = 0; i <= inner; i++) {
      const on = i < inner && mask[o * so + i * si] & bit;
      if (on) { if (start < 0) start = i; last = i; }
      else if (start >= 0 && (i - last > 2 || i === inner)) {
        if (last + 1 - start >= minLen) for (let k = start; k <= last; k++) out[o * so + k * si] = 1;
        start = -1;
      }
    }
  }
  return out;
}

// Slot size in pixels. Read off the spacing of the vertical lines, so it works for any
// resolution, UI scale or downscaled capture.
export function estimatePitch(mask, W, H) {
  const v = longRuns(mask, W, H, 34, true);
  const sum = new Float32Array(W + 8);
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) sum[x + 4] += v[i];
  // solid grey areas fill whole ranges of columns; only narrow peaks are lines
  const prof = new Float32Array(W);
  let total = 0;
  for (let x = 0; x < W; x++) total += prof[x] = Math.min(H * 0.5, Math.max(0, sum[x + 4] - Math.max(sum[x], sum[x + 8])));
  if (total < 60) return 0;
  const cache = new Map();
  const acc = (lag) => {
    if (!cache.has(lag)) {
      let s = 0;
      for (let x = 0; x + lag < W; x++) if (prof[x]) s += Math.min(prof[x], prof[x + lag]);
      cache.set(lag, s);
    }
    return cache.get(lag);
  };
  let best = 0, bestScore = 0;
  for (let p = 36; p <= 150; p += 0.25) {
    let s = 0;
    for (let n = 1; n <= 5; n++) {
      const q = n * p, f = Math.floor(q), t = q - f;
      s += (acc(f) * (1 - t) + acc(f + 1) * t) / n;
    }
    if (s > bestScore * 1.02) { bestScore = s; best = p; }
  }
  return best;
}

/* ---------- 2. item rectangles ---------- */

export function findCells(rgba, W, H, pitch, mask = lineMask(rgba, W, H)) {
  const minLen = Math.floor(pitch * 0.8);
  const V = longRuns(mask, W, H, minLen, true);
  const Hz = longRuns(mask, W, H, minLen, false);
  // prefix sums along each line direction, tolerant to +-1 px across it
  const pv = new Uint16Array((H + 1) * W);
  const ph = new Uint16Array(H * (W + 1));
  for (let y = 0; y < H; y++) {
    const r = y * W, q = y * (W + 1);
    for (let x = 0; x < W; x++) {
      const i = r + x;
      pv[i + W] = pv[i] + (V[i] | (x > 0 ? V[i - 1] : 0) | (x + 1 < W ? V[i + 1] : 0));
      ph[q + x + 1] = ph[q + x] + (Hz[i] | (y > 0 ? Hz[i - W] : 0) | (y + 1 < H ? Hz[i + W] : 0));
    }
  }
  const tol = 0.86;
  const vOk = (x, y0, y1) => {
    x = Math.round(x); y0 = Math.round(y0); y1 = Math.round(y1);
    return x >= 0 && x < W && y0 >= 0 && y1 <= H && pv[y1 * W + x] - pv[y0 * W + x] >= (y1 - y0) * tol;
  };
  const hOk = (y, x0, x1) => {
    y = Math.round(y); x0 = Math.round(x0); x1 = Math.round(x1);
    return y >= 0 && y < H && x0 >= 0 && x1 <= W && ph[y * (W + 1) + x1] - ph[y * (W + 1) + x0] >= (x1 - x0) * tol;
  };
  const cells = [];
  for (let y = 0; y < H - minLen; y++) {
    for (let x = 0; x < W - minLen; x++) {
      const i = y * W + x;
      if (!V[i] || !Hz[i]) continue;
      if (!hOk(y, x, x + pitch) || !vOk(x, y, y + pitch)) continue;
      let found = null;
      for (let area = 1; area <= MAX_W * MAX_H && !found; area++) {
        for (let h = 1; h <= MAX_H; h++) {
          if (area % h) continue;
          const w = area / h;
          if (w > MAX_W) continue;
          const x1 = x + w * pitch, y1 = y + h * pitch;
          if (hOk(y, x, x1) && vOk(x, y, y1) && vOk(x1, y, y1) && hOk(y1, x, x1)) {
            // how many of the four edges sit exactly on a line: used to pick between 1 px neighbours
            let fit = 0;
            for (let k = 1; k < 8; k++) {
              const px = Math.round(x + ((x1 - x) * k) / 8), py = Math.round(y + ((y1 - y) * k) / 8);
              fit += Hz[y * W + px] + V[py * W + x] + (Hz[Math.round(y1) * W + px] || 0) + (V[py * W + Math.round(x1)] || 0);
            }
            found = { x, y, w, h, fit };
            break;
          }
        }
      }
      if (found) cells.push(found);
    }
  }
  // lines are 1-3 px thick, so each item yields a few candidates: keep the best placed, smallest one
  cells.sort((a, b) => a.w * a.h - b.w * b.h || b.fit - a.fit || a.y - b.y || a.x - b.x);
  const kept = [];
  for (const c of cells) {
    const hit = kept.some((k) => {
      const ox = Math.min(c.x + c.w * pitch, k.x + k.w * pitch) - Math.max(c.x, k.x);
      const oy = Math.min(c.y + c.h * pitch, k.y + k.h * pitch) - Math.max(c.y, k.y);
      return ox > pitch * 0.3 && oy > pitch * 0.3;
    });
    if (!hit) kept.push(c);
  }
  return addNeighbours(kept, W, H, pitch, mask);
}

// Items whose border is partly hidden by their own artwork: the cells already found give away where the
// border has to be, so there a broken line is proof enough.
function addNeighbours(cells, W, H, pitch, mask, tol = 0.62) {
  const memo = new Map();
  // share of a one-slot piece of border that is there
  const edge = (x, y, bit) => {
    x = Math.round(x); y = Math.round(y);
    const k = (y * W + x) * 2 + (bit - 1);
    if (memo.has(k)) return memo.get(k);
    const L = Math.round(pitch), side = bit === 1 ? 1 : W, step = bit === 1 ? W : 1;
    let n = 0;
    if (x >= 1 && y >= 1 && (bit === 1 ? x + 1 < W && y + L <= H : y + 1 < H && x + L <= W)) {
      for (let q = 0, i = y * W + x; q < L; q++, i += step) if ((mask[i] | mask[i - side] | mask[i + side]) & bit) n++;
    }
    memo.set(k, n / L);
    return n / L;
  };
  const free = (x, y, w, h) => !cells.some((k) => Math.min(x + w * pitch, k.x + k.w * pitch) - Math.max(x, k.x) > pitch * 0.3 && Math.min(y + h * pitch, k.y + k.h * pitch) - Math.max(y, k.y) > pitch * 0.3);
  const around = (X, Y) => {
    for (let area = 1; area <= MAX_W * MAX_H; area++) for (let h = 1; h <= MAX_H; h++) {
      const w = area / h;
      if (area % h || w > MAX_W) continue;
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const x = X - i * pitch, y = Y - j * pitch;
        let ok = true;
        for (let k = 0; ok && k < h; k++) ok = edge(x, y + k * pitch, 1) >= tol && edge(x + w * pitch, y + k * pitch, 1) >= tol;
        for (let k = 0; ok && k < w; k++) ok = edge(x + k * pitch, y, 2) >= tol && edge(x + k * pitch, y + h * pitch, 2) >= tol;
        if (ok && free(x, y, w, h)) return { x: Math.round(x), y: Math.round(y), w, h };
      }
    }
    return null;
  };
  const seen = new Set();
  for (let n = 0; n < cells.length && n < 2000; n++) {
    const c = cells[n], next = [];
    for (let k = 0; k < c.w; k++) next.push([k, -1], [k, c.h]);
    for (let k = 0; k < c.h; k++) next.push([-1, k], [c.w, k]);
    for (const [i, j] of next) {
      const x = c.x + i * pitch, y = c.y + j * pitch, key = `${Math.round(x / 4)},${Math.round(y / 4)}`;
      if (x < -2 || y < -2 || x + pitch > W + 2 || y + pitch > H + 2 || seen.has(key)) continue;
      seen.add(key);
      if (!free(x, y, 1, 1)) continue;
      const add = around(x, y);
      if (add) cells.push(add);
    }
  }
  return cells;
}

/* ---------- 3. fingerprints ---------- */

// Average colour of S x S boxes per slot. (x0,y0) is the top-left border pixel, s = pitch / 63.
export function sampleArt(rgba, W, H, x0, y0, w, h, s) {
  const cw = w * S, ch = h * S, step = (SLOT / S) * s, out = new Float32Array(cw * ch * 3);
  for (let j = 0, o = 0; j < ch; j++) {
    const ya = Math.max(0, Math.round(y0 + j * step)), yb = Math.min(H, Math.max(ya + 1, Math.round(y0 + (j + 1) * step)));
    for (let i = 0; i < cw; i++, o += 3) {
      const xa = Math.max(0, Math.round(x0 + i * step)), xb = Math.min(W, Math.max(xa + 1, Math.round(x0 + (i + 1) * step)));
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = ya; y < yb; y++) for (let x = xa, p = (y * W + xa) * 4; x < xb; x++, p += 4) { r += rgba[p]; g += rgba[p + 1]; b += rgba[p + 2]; n++; }
      if (n) { out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; }
    }
  }
  return out;
}

// Which samples to compare: skip borders, the caption, and the corner holding counts / checkmark.
const maskCache = new Map();
export function artMask(w, h) {
  const k = w * 10 + h;
  if (maskCache.has(k)) return maskCache.get(k);
  const idx = [], u = SLOT / S, FW = w * SLOT, FH = h * SLOT;
  for (let j = 0; j < h * S; j++) for (let i = 0; i < w * S; i++) {
    const cx = (i + 0.5) * u, cy = (j + 0.5) * u;
    if (cx < 4 || cy < 14 || cx > FW - 4 || cy > FH - 4) continue;
    if (cy > FH - 18 && cx > FW - 42) continue; // stack size, durability
    if (cy > FH - 34 && cx > FW - 20) continue; // checkmark sits above the count when there is one
    if (cy > FH - 17 && cx < 17) continue; // magazine badge, hexagon of highlighted items
    const o = (j * w * S + i) * 3;
    idx.push(o, o + 1, o + 2);
  }
  const a = Uint32Array.from(idx);
  maskCache.set(k, a);
  return a;
}

// Zero-mean, unit-length vector of the chosen samples; `sd` tells flat (empty) cells apart.
export function normalise(vec, idx) {
  const n = idx.length, out = new Float32Array(n);
  let m = 0;
  for (let i = 0; i < n; i++) m += (out[i] = vec[idx[i]]);
  m /= n;
  let q = 0;
  for (let i = 0; i < n; i++) { out[i] -= m; q += out[i] * out[i]; }
  const len = Math.sqrt(q) || 1;
  for (let i = 0; i < n; i++) out[i] /= len;
  return { v: out, sd: Math.sqrt(q / n), mean: m };
}

export function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

// Turn a w x h art vector by 90 degrees clockwise (the result is h x w slots).
export function rotateArt(vec, w, h) {
  const cw = w * S, ch = h * S, out = new Float32Array(vec.length);
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
    const a = (j * cw + i) * 3, b = (i * ch + (ch - 1 - j)) * 3;
    out[b] = vec[a]; out[b + 1] = vec[a + 1]; out[b + 2] = vec[a + 2];
  }
  return out;
}

// Whiteness of the caption strip (right aligned, one sample per 1080p pixel).
export function sampleCaption(rgba, W, H, xRight, y0, s, dx = 0, dy = 0, clip = CAP_CLIP) {
  // exact area average, because at 1440p a caption pixel covers one and a third screen pixels
  const out = new Float32Array(CAP_W * CAP_H);
  for (let j = 0; j < CAP_H; j++) {
    const y1 = Math.max(0, y0 + (j + 2 + dy) * s), y2 = Math.min(H, y0 + (j + 3 + dy) * s);
    for (let i = 0; i < CAP_W; i++) {
      const x1 = Math.max(0, xRight + (i - CAP_W - 1 + dx) * s), x2 = Math.min(W, xRight + (i - CAP_W + dx) * s);
      let t = 0, n = 0;
      for (let y = Math.floor(y1); y < y2; y++) {
        const wy = Math.min(y + 1, y2) - Math.max(y, y1);
        for (let x = Math.floor(x1); x < x2; x++) {
          const q = wy * (Math.min(x + 1, x2) - Math.max(x, x1)), p = (y * W + x) * 4;
          t += q * Math.max(0, Math.min(rgba[p], rgba[p + 1], rgba[p + 2]) - clip);
          n += q;
        }
      }
      out[j * CAP_W + i] = n > 0 ? t / n : 0;
    }
  }
  return out;
}
const allIdx = Uint32Array.from({ length: CAP_W * CAP_H }, (_, i) => i);
export const normCaption = (v) => normalise(v, allIdx).v;

// Reference captions are pixel sharp; soften them the way scaling softens the captured ones.
export function referenceCaption(bytes) {
  const v = Float32Array.from(bytes, (q) => Math.max(0, q - CAP_CLIP)), h = new Float32Array(v.length), o = new Float32Array(v.length), k = 0.2;
  const at = (a, x, y) => a[Math.max(0, Math.min(CAP_H - 1, y)) * CAP_W + Math.max(0, Math.min(CAP_W - 1, x))];
  for (let y = 0, i = 0; y < CAP_H; y++) for (let x = 0; x < CAP_W; x++, i++) h[i] = at(v, x, y) * (1 - 2 * k) + k * (at(v, x - 1, y) + at(v, x + 1, y));
  for (let y = 0, i = 0; y < CAP_H; y++) for (let x = 0; x < CAP_W; x++, i++) o[i] = at(h, x, y) * (1 - 2 * k) + k * (at(h, x, y - 1) + at(h, x, y + 1));
  return normCaption(o);
}

/* ---------- 4. found-in-raid checkmark ---------- */

// Shape of the circled tick at 1080p, brightness 0-9.
const TW = 14, TH = 12;
const TICK = normalise(Float32Array.from((
  '00000000000000' + '00000268851012' + '00004974488489' + '00029300005994' + '00076120017960' + '00093693179870' +
  '00092289893580' + '00076028940860' + '00039301305920' + '00006974479400' + '00000379972000' + '00000000000000'
), Number), Uint32Array.from({ length: TW * TH }, (_, i) => i)).v;

export function tickScore(rgba, W, H, xRight, yBottom, s) {
  const n = TW * TH, R = 32, buf = new Float32Array(R * R);
  for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
    const xa = Math.max(0, Math.round(xRight + (i - R) * s)), xb = Math.min(W, Math.max(xa + 1, Math.round(xRight + (i + 1 - R) * s)));
    const ya = Math.max(0, Math.round(yBottom + (j - R) * s)), yb = Math.min(H, Math.max(ya + 1, Math.round(yBottom + (j + 1 - R) * s)));
    let t = 0, c = 0;
    for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) { const p = (y * W + x) * 4; t += rgba[p] + rgba[p + 1] + rgba[p + 2]; c++; }
    buf[j * R + i] = c ? t / (3 * c) : 0;
  }
  let best = -1;
  for (let oy = 0; oy <= R - TH; oy++) for (let ox = 0; ox <= R - TW; ox++) {
    let m = 0, q = 0, d = 0;
    for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) { const b = buf[(oy + y) * R + ox + x]; m += b; q += b * b; d += b * TICK[y * TW + x]; }
    const len = Math.sqrt(Math.max(1e-6, q - (m * m) / n));
    if (len > 150) best = Math.max(best, d / len);
  }
  return best;
}
