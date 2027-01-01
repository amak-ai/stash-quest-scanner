// Which quests want which item, given the player's progress and filters.
export function activeQuests(quests, o) {
  const seen = new Set();
  const open = quests.filter((q) => q.needs.length && !o.done.has(q.id) && (!o.kappa || q.kappa) && (!o.level || q.level <= o.level) && (q.faction === 'Any' || o.faction === 'Any' || q.faction === o.faction));
  // the BEAR and USEC versions of a quest ask for the same things: count them once
  return open.filter((q) => {
    if (q.faction === 'Any') return true;
    const k = `${q.name}|${q.needs.map((n) => `${n.kind} ${n.n} ${n.fir} ${[...n.items].sort()}`).sort().join('|')}`;
    return !seen.has(k) && seen.add(k);
  });
}

// Money is handed over in amounts, and stack sizes are not read, so marking it would say nothing.
const MONEY = new Set(['5449016a4bdc2d6f028b456f', '5696686a4bdc2da3298b456a', '569668774bdc2da2298b4568']);

export function needsByItem(quests, o, hideout = []) {
  const map = new Map();
  for (const q of quests) for (const n of q.needs) {
    if ((!o.keys && n.kind === 'key') || (!o.gear && n.kind === 'gear') || o.given?.has(n.id)) continue;
    for (const id of new Set(n.items)) if (!MONEY.has(id)) (map.get(id) ?? map.set(id, []).get(id)).push({ q, n });
  }
  for (const { q, n, item } of hideout) if (!MONEY.has(item)) (map.get(item) ?? map.set(item, []).get(item)).push({ q, n });
  return map;
}

// Completing a quest implies everything before it is complete too.
export function withPrerequisites(id, quests) {
  const byId = new Map(quests.map((q) => [q.id, q])), out = new Set(), todo = [id];
  while (todo.length) {
    const k = todo.pop(), q = byId.get(k);
    if (out.has(k)) continue;
    out.add(k);
    todo.push(...(q?.req ?? []));
    // ticking one faction's version ticks the other as well
    if (q?.faction && q.faction !== 'Any') todo.push(...quests.filter((t) => t.name === q.name && t.faction !== 'Any').map((t) => t.id));
  }
  return out;
}

const idsOf = (it) => (it.base ? [it.id, it.base] : [it.id]);

// Hideout levels above the ones already built, in the same shape as quest needs.
export function hideoutNeeds(stations, built) {
  const out = [];
  for (const s of stations) for (const l of s.levels) {
    if (l.level <= (built[s.id] || 0)) continue;
    const q = { id: `${s.id}-${l.level}`, name: `${s.name} level ${l.level}`, trader: '', wiki: 'https://escapefromtarkov.fandom.com/wiki/Hideout' };
    for (const r of l.needs) out.push({ q, item: r.item, n: { kind: 'build', n: r.n, fir: r.fir, items: [r.item], text: 'Hideout' } });
  }
  return out;
}

// Some items look exactly alike, such as the Secure and the Encrypted flash drive. Of those, name the one
// that matters most: wanted now, then wanted by a finished quest, then by any other quest.
export function prefer(m, items, ...maps) {
  if (!m || !m.also.length) return m;
  const rank = (i) => { const k = maps.findIndex((map) => idsOf(items[i]).some((id) => map.has(id))); return k < 0 ? maps.length : k; };
  const all = [m.i, ...m.also], best = all.reduce((a, b) => (rank(b) < rank(a) ? b : a));
  return best === m.i ? m : { ...m, i: best, also: all.filter((i) => i !== best) };
}

// keep: a quest wants it as it is; key: opens something a quest needs; build: the hideout wants it;
// fir: wanted, but only found in raid and this one is not; check: cannot be sure
export function judge(m, items, needs) {
  const own = idsOf(items[m.i]).flatMap((id) => needs.get(id) || []);
  if (own.length) {
    if (m.also.length) return 'check';
    const fits = (kind) => own.some(({ n }) => kind(n.kind) && (!n.fir || m.fir === true));
    if (fits((k) => k !== 'key' && k !== 'build')) return 'keep';
    if (fits((k) => k === 'key')) return 'key';
    if (fits((k) => k === 'build')) return 'build';
    return m.fir === null ? 'check' : 'fir';
  }
  return m.also.some((i) => idsOf(items[i]).some((id) => needs.has(id))) ? 'check' : null;
}

const doubt = (m) => (m.also?.length ? 1 : 0);

// Have against need. Found in raid needs are served first and only by found in raid items; the rest takes what
// is left. wants: what the page shows; all: also what filters hide and the hideout, so that nothing still
// useful is called spare. "Any of several" goals never count as missing, but are kept back before selling.
// shown: wants plus what the lookalikes are wanted for, because any of them could be one of those.
export function balance(have, wants, all = wants, shown = wants) {
  const reused = (n) => n.kind === 'key' || n.kind === 'gear';
  const sum = (list, f) => list.filter(({ n }) => !reused(n) && f(n)).reduce((t, { n }) => t + n.n, 0);
  const one = (n) => n.items.length === 1, several = (n) => n.items.length > 1;
  // of lookalikes the certain ones are kept first
  have = [...have].sort((a, b) => doubt(a) - doubt(b));
  const fir = have.filter((m) => m.fir === true), unclear = have.filter((m) => m.fir === null), plain = have.filter((m) => m.fir === false);
  const left = (list) => {
    // one copy serves every goal that only uses it: gear is asked for, a second key is just not sold
    const gear = list.some(({ n }) => n.kind === 'gear' && one(n)) ? 1 : 0, use = !gear && list.some(({ n }) => reused(n)) ? 1 : 0;
    const F = sum(list, (n) => one(n) && n.fir), N = sum(list, (n) => one(n) && !n.fir) + gear, Af = sum(list, (n) => several(n) && n.fir), A = sum(list, (n) => several(n) && !n.fir) + use;
    const missFir = Math.max(0, F - fir.length), rest = fir.slice(F), missAny = Math.max(0, N - plain.length - unclear.length - rest.length);
    // unclear ones might be found in raid after all, so as many as such items are wanted do not count for the rest
    // (a lookalike with a mark may turn out to be the other item)
    const short = Math.max(0, F + Af - fir.filter((m) => !doubt(m)).length), hold = short > 0;
    const free = [...plain, ...(hold ? [] : unclear), ...rest.slice(Af)].sort((a, b) => doubt(a) - doubt(b));
    const spare = Math.max(0, free.length - Math.max(0, N + A - (hold ? Math.max(0, unclear.filter((m) => !doubt(m)).length - short) : 0)));
    return { missFir, missAny, spare: spare ? free.slice(-spare) : [] };
  };
  const open = left(wants), total = left(all), seen = shown === wants ? open : left(shown);
  return { missFir: open.missFir, missAny: open.missAny, unclear: unclear.length, spare: total.spare, later: Math.max(0, seen.spare.length - total.spare.length), shared: wants.some(({ n }) => several(n) && !reused(n)) };
}

// Collect matches into one entry per wanted item.
export function tally(matches, items, needs, all = needs) {
  const map = new Map(), at = new Map(items.map((it, i) => [it.id, i]));
  const wantsOf = (from, ...list) => list.flatMap((i) => idsOf(items[i])).flatMap((id) => from.get(id) || []).filter((w, k, l) => l.findIndex((v) => v.n === w.n && v.q === w.q) === k);
  for (const m of matches) {
    const verdict = judge(m, items, needs);
    if (!verdict) continue;
    let i = m.i;
    if (!idsOf(items[i]).some((id) => needs.has(id))) i = m.also.find((k) => idsOf(items[k]).some((id) => needs.has(id)));
    // every build of a weapon counts as that weapon, unless something asks for this very build
    const { id, base } = items[i];
    if (base && at.has(base) && !needs.has(id) && !all.has(id)) i = at.get(base);
    const e = map.get(i) ?? map.set(i, { item: items[i], i, total: 0, fir: 0, unsure: 0, have: [], alt: new Set(), also: new Set(), wants: wantsOf(needs, i) }).get(i);
    e.total++;
    e.have.push(m);
    if (m.fir) e.fir++;
    if (verdict === 'check') e.unsure++;
    for (const k of [m.i, ...m.also]) if (k !== i && items[k].base !== items[i].id) { e.alt.add(items[k].name); e.also.add(k); }
  }
  for (const e of map.values()) {
    const sum = (f) => e.wants.filter(({ n }) => n.kind !== 'key' && f(n)).reduce((a, { n }) => a + n.n, 0);
    e.needFir = sum((n) => n.fir);
    e.need = sum(() => true);
    e.bal = e.item.stack ? null : balance(e.have, e.wants, wantsOf(all, e.i, ...e.also), wantsOf(needs, e.i, ...e.also));
    e.group = e.wants.some(({ n }) => n.kind !== 'key' && n.kind !== 'build') ? 'quest' : e.wants.some(({ n }) => n.kind === 'key') ? 'key' : 'build';
  }
  return [...map.values()].sort((a, b) => a.item.name.localeCompare(b.item.name));
}
