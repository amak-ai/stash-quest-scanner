// Adds up the whole stash while it is being scrolled, without counting anything twice.
// Every frame is lined up with what was already seen, using the items themselves as landmarks.
export class StashCounter {
  // stash: the finished count of the stash itself, when this one is for a container opened on top of it
  // earlier: the containers counted before; their windows may still be open, so they are left out until they are gone
  constructor(stash = null, earlier = []) {
    this.stash = stash; this.earlier = earlier.filter((b) => b !== stash && b.map.size);
    this.seen = []; this.map = new Map(); this.scroll = 0; this.phase = null; this.lost = false; this.looks = 0; this.pending = new Map();
  }

  // behind a container the stash, the worn gear and earlier containers can still be visible
  known(g, pitch) {
    const is = (b, least) => close(g.px, b.px, pitch) && alike(g.cells, b, pitch, least);
    return close(g.px, this.stash.px, pitch) || this.earlier.some((b) => is(b, 3)) || this.stash.seen.some((b) => (close(g.px, b.px, pitch) && close(g.py, b.py, pitch)) || is(b, 2));
  }

  add(cells, pitch) {
    const groups = grids(cells, pitch), box = this.stash, size = (g) => g?.cells.filter((c) => c.m).length ?? 0;
    if (this.pitch && Math.abs(this.pitch - pitch) > 0.5) return;
    const mine = this.map.size ? (g) => close(g.px, this.px, pitch) : () => true;
    const fresh = box ? groups.filter((g) => !this.known(g, pitch)) : groups;
    if (box) this.earlier = this.earlier.filter((b) => groups.some((g) => close(g.px, b.px, pitch) && alike(g.cells, b, pitch, 3)));
    const group = fresh.find(mine), main = (group?.cells ?? []).filter((c) => c.m);
    if (main.length < (box ? 1 : 3)) {
      // the window was moved, or another one is open now
      if (this.map.size) this.lost = fresh.some((g) => !mine(g) && size(g) >= (box ? 1 : 3));
      return;
    }
    this.pitch = pitch;
    if (!this.map.size) {
      this.px = group.px;
      if (!box) this.seen = groups.slice(1).map((g) => ({ px: g.px, py: g.py, map: entries(g.cells, pitch) }));
    }
    if (this.phase === null) this.phase = main[0].y;
    if (this.map.size) {
      const best = align(main, this.map, pitch, this.scroll, box ? Math.min(3, main.length, this.map.size) : 3);
      this.lost = !best || best.score <= 0;
      if (this.lost) return;
      this.scroll = best.dy;
    }
    this.looks++;
    for (const c of group.cells) if (c.m !== false) this.put(c, pitch);
  }

  put(c, pitch) {
    const row = Math.round((c.y + this.scroll - this.phase) / pitch), y = this.phase + row * pitch, k = col(c, pitch);
    const key = [0, -1, 1].map((d) => `${k + d}|${row}`).find((q) => this.map.has(q)) ?? `${k}|${row}`, old = this.map.get(key);
    // one odd reading does not overrule what was read before, two in a row do
    const again = (e, id) => { const n = e?.id === id && e.at >= this.looks - 1 ? e.n + 1 : 1; return { id, n, at: this.looks }; };
    if (!c.m) { // an empty slot: the item was moved away
      if (old && (old.other = again(old.other, 'empty')).n > 2) this.map.delete(key);
      return;
    }
    if (old && same(c, old)) { old.other = null; if (c.m.fir !== null || old.m.fir === null) old.m = c.m; return; }
    const entry = { col: old?.col ?? k, row, y, w: c.w, h: c.h, m: c.m }, id = `${c.m.i}|${c.w}|${c.h}`;
    const under = [...this.map].filter(([q, e]) => q !== key && e.row < row + c.h && e.row + e.h > row && e.col + 1 < entry.col + c.w * 4 && e.col + e.w * 4 > entry.col + 1);
    if (old) { if ((old.other = again(old.other, id)).n < 2) return; } else if (under.length) {
      const p = again(this.pending.get(key), id);
      this.pending.set(key, p);
      if (p.n < 2) return;
      this.pending.delete(key);
    }
    for (const [q] of under) this.map.delete(q);
    this.map.set(key, entry);
  }

  matches() { return [...this.map.values()].map((e) => e.m); }
}

const same = (c, e) => c.m.i === e.m.i && c.w === e.w && c.h === e.h;
const col = (c, pitch) => Math.round(c.x / (pitch / 4));
const entries = (cells, pitch) => new Map(cells.filter((c) => c.m).map((c, i) => [i, { col: col(c, pitch), y: c.y, w: c.w, h: c.h, m: c.m }]));

// How far the view has scrolled: every pair of equal items votes for a distance, the best fit wins.
function align(main, map, pitch, scroll, enough) {
  const votes = new Set(), byCol = new Map();
  for (const e of map.values()) (byCol.get(e.col) ?? byCol.set(e.col, []).get(e.col)).push(e);
  const near = (c) => { const k = col(c, pitch); return [k - 1, k, k + 1].flatMap((q) => byCol.get(q) || []); };
  for (const c of main) for (const e of near(c)) if (same(c, e)) votes.add(Math.round((e.y - c.y) / 2) * 2);
  let best = null;
  for (const dy of votes) {
    let hit = 0, miss = 0;
    for (const c of main) {
      const e = near(c).find((q) => Math.abs(q.y - c.y - dy) < pitch * 0.12);
      if (e) same(c, e) ? hit++ : miss++;
    }
    const score = hit - 2 * miss - Math.abs(dy - scroll) / (pitch * 200);
    if (hit >= enough && score > (best?.score ?? -Infinity)) best = { dy, score, hit, miss };
  }
  return best;
}
const alike = (cells, known, pitch, least) => {
  const main = cells.filter((c) => c.m), a = main.length && known.map.size ? align(main, known.map, pitch, known.scroll ?? 0, Math.min(least, main.length, known.map.size)) : null;
  return !!a && a.hit > 2 * a.miss;
};

// The stash is the largest group of cells sharing one grid; open containers sit on their own grid.
export const mainGrid = (cells, pitch) => grids(cells, pitch)[0]?.cells ?? [];

const close = (a, b, pitch) => { const d = Math.abs(a - b); return Math.min(d, pitch - d) < 3; };

function grids(cells, pitch) {
  const groups = [];
  for (const c of cells) {
    const px = c.x % pitch, py = c.y % pitch;
    let g = groups.find((q) => close(q.px, px, pitch) && close(q.py, py, pitch));
    if (!g) groups.push((g = { px, py, cells: [], area: 0 }));
    g.cells.push(c);
    g.area += c.w * c.h;
  }
  return groups.sort((a, b) => b.area - a.area);
}
