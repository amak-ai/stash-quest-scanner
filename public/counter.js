// Adds up the whole stash while it is being scrolled, without counting anything twice.
// Every frame is lined up with what was already seen, using the items themselves as landmarks.
export class StashCounter {
  // stash: the finished count of the stash itself, when this one is for a container opened on top of it
  constructor(stash = null) { this.stash = stash; this.seen = []; this.map = new Map(); this.scroll = 0; this.phase = null; this.lost = false; }

  add(cells, pitch) {
    const groups = grids(cells, pitch), box = this.stash;
    // behind a container the stash and the worn gear are still visible: leave out what was there before
    const group = box ? groups.find((g) => !close(g.px, box.px, pitch) && !box.seen.some((q) => close(g.px, q.px, pitch) && close(g.py, q.py, pitch))) : groups[0];
    const main = (group?.cells ?? []).filter((c) => c.m);
    if (this.pitch && Math.abs(this.pitch - pitch) > 0.5) return;
    if (main.length < (box ? 1 : 3)) return;
    this.pitch = pitch;
    if (!box && !this.map.size) { this.px = group.px; this.seen = groups.slice(1).map(({ px, py }) => ({ px, py })); }
    const col = (c) => Math.round(c.x / (pitch / 4));
    if (this.phase === null) this.phase = main[0].y;
    if (this.map.size) {
      const enough = box ? Math.min(3, main.length, this.map.size) : 3;
      const votes = new Map(), byCol = new Map();
      for (const e of this.map.values()) (byCol.get(e.col) ?? byCol.set(e.col, []).get(e.col)).push(e);
      const near = (k) => [k - 1, k, k + 1].flatMap((q) => byCol.get(q) || []);
      for (const c of main) for (const e of near(col(c))) if (same(c, e)) {
        const dy = Math.round((e.y - c.y) / 2);
        votes.set(dy, (votes.get(dy) || 0) + 1);
      }
      let best = null, bestScore = -Infinity;
      for (const [k] of votes) {
        const dy = k * 2;
        let hit = 0, miss = 0;
        for (const c of main) {
          const e = near(col(c)).find((q) => Math.abs(q.y - c.y - dy) < pitch * 0.12);
          if (e) same(c, e) ? hit++ : miss++;
        }
        const score = hit - 2 * miss - Math.abs(dy - this.scroll) / (pitch * 200);
        if (hit >= enough && score > bestScore) { bestScore = score; best = dy; }
      }
      this.lost = best === null || bestScore <= 0;
      if (this.lost) return;
      this.scroll = best;
    }
    for (const c of main) {
      const row = Math.round((c.y + this.scroll - this.phase) / pitch), y = this.phase + row * pitch;
      const near = [-1, 0, 1].map((d) => `${col(c) + d}|${row}`).find((k) => this.map.has(k)), key = near ?? `${col(c)}|${row}`;
      const old = this.map.get(key);
      this.map.set(key, { col: old?.col ?? col(c), y, w: c.w, h: c.h, m: old && same(c, old) && c.m.fir === null ? old.m : c.m });
    }
  }

  matches() { return [...this.map.values()].map((e) => e.m); }
}

const same = (c, e) => c.m.i === e.m.i && c.w === e.w && c.h === e.h;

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
