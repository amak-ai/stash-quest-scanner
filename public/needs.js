// Which quests want which item, given the player's progress and filters.
export function activeQuests(quests, o) {
  const seen = new Set();
  const open = quests.filter((q) => q.needs.length && !o.done.has(q.id) && (!o.kappa || q.kappa) && (!o.level || q.level <= o.level) && (q.faction === 'Any' || o.faction === 'Any' || q.faction === o.faction));
  // the BEAR and USEC versions of a quest ask for the same things: count them once
  return open.filter((q) => {
    if (q.faction === 'Any') return true;
    const k = `${q.name}|${q.needs.map((n) => `${n.kind}${n.n}${n.items[0]}`).sort()}`;
    return !seen.has(k) && seen.add(k);
  });
}

// Money is handed over in amounts, and stack sizes are not read, so marking it would say nothing.
const MONEY = new Set(['5449016a4bdc2d6f028b456f', '5696686a4bdc2da3298b456a', '569668774bdc2da2298b4568']);

export function needsByItem(quests, o, hideout = []) {
  const map = new Map();
  for (const q of quests) for (const n of q.needs) {
    if ((!o.keys && n.kind === 'key') || (!o.gear && n.kind === 'gear')) continue;
    for (const id of n.items) if (!MONEY.has(id)) (map.get(id) ?? map.set(id, []).get(id)).push({ q, n });
  }
  for (const { q, n, item } of hideout) if (!MONEY.has(item)) (map.get(item) ?? map.set(item, []).get(item)).push({ q, n });
  return map;
}

// Completing a quest implies everything before it is complete too.
export function withPrerequisites(id, quests) {
  const byId = new Map(quests.map((q) => [q.id, q])), out = new Set(), todo = [id];
  // ticking one faction's version ticks the other as well
  const start = byId.get(id);
  if (start && start.faction && start.faction !== 'Any') todo.push(...quests.filter((q) => q.name === start.name && q.faction !== 'Any').map((q) => q.id));
  while (todo.length) {
    const k = todo.pop();
    if (out.has(k)) continue;
    out.add(k);
    todo.push(...(byId.get(k)?.req ?? []));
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

// Have against need. Found in raid needs are served first and only by found in raid items; the rest takes what
// is left. wants: what the page shows; all: also what filters hide and the hideout, so that nothing still
// useful is called spare. "Any of several" goals never count as missing, but are kept back before selling.
export function balance(have, wants, all = wants) {
  const sum = (list, f) => list.filter(({ n }) => n.kind !== 'key' && f(n)).reduce((t, { n }) => t + (n.kind === 'gear' || n.kind === 'have' ? Math.min(1, n.n) : n.n), 0);
  const one = (n) => n.items.length === 1, several = (n) => n.items.length > 1;
  const fir = have.filter((m) => m.fir === true), unclear = have.filter((m) => m.fir === null), plain = have.filter((m) => m.fir === false);
  const left = (list) => {
    const F = sum(list, (n) => one(n) && n.fir), N = sum(list, (n) => one(n) && !n.fir), Af = sum(list, (n) => several(n) && n.fir), A = sum(list, (n) => several(n) && !n.fir);
    const missFir = Math.max(0, F - fir.length), rest = fir.slice(F), missAny = Math.max(0, N - plain.length - unclear.length - rest.length);
    // unclear ones might be found in raid after all, so they are not given away while such items are wanted
    const hold = F + Af > fir.length ? unclear.length : 0, free = [...plain, ...(hold ? [] : unclear), ...rest.slice(Af)];
    const spare = Math.max(0, free.length - Math.max(0, N + A - (hold ? unclear.length : 0)));
    return { missFir, missAny, spare: spare ? free.slice(-spare) : [] };
  };
  const open = left(wants), total = left(all);
  return { missFir: open.missFir, missAny: open.missAny, unclear: unclear.length, spare: total.spare, later: Math.max(0, open.spare.length - total.spare.length) };
}

// Collect matches into one entry per wanted item.
export function tally(matches, items, needs, all = needs) {
  const map = new Map();
  for (const m of matches) {
    const verdict = judge(m, items, needs);
    if (!verdict) continue;
    let i = m.i;
    if (!idsOf(items[i]).some((id) => needs.has(id))) i = m.also.find((k) => idsOf(items[k]).some((id) => needs.has(id)));
    const e = map.get(i) ?? map.set(i, { item: items[i], total: 0, fir: 0, unsure: 0, have: [], alt: new Set(), wants: idsOf(items[i]).flatMap((id) => needs.get(id) || []) }).get(i);
    e.total++;
    e.have.push(m);
    if (m.fir) e.fir++;
    if (verdict === 'check') e.unsure++;
    for (const k of [m.i, ...m.also]) if (k !== i) e.alt.add(items[k].name);
  }
  for (const e of map.values()) {
    const sum = (f) => e.wants.filter(({ n }) => n.kind !== 'key' && f(n)).reduce((a, { n }) => a + n.n, 0);
    e.needFir = sum((n) => n.fir);
    e.need = sum(() => true);
    e.bal = e.item.stack ? null : balance(e.have, e.wants, idsOf(e.item).flatMap((id) => all.get(id) || []));
    e.group = e.wants.some(({ n }) => n.kind !== 'key' && n.kind !== 'build') ? 'quest' : e.wants.some(({ n }) => n.kind === 'key') ? 'key' : 'build';
  }
  return [...map.values()].sort((a, b) => a.item.name.localeCompare(b.item.name));
}
