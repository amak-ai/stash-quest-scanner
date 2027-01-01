// Turns the tarkov.dev JSON into the small quest file the site needs.
const MAX_ALTERNATIVES = 150; // "any weapon" would mark half the stash

const list = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : []);

// tarkov.dev marks quests that exist in one mode only, e.g. "Easy Money - Part 1 [PVP ZONE]"
export const plainName = (s) => s.replace(/\s*\[(PVP|PVE)[^\]]*\]\s*$/i, '').trim();

const fromSlug = (s) => s?.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
const idOf = (x) => x?.id ?? x;

export function objectiveItems(obj) {
  if (['giveItem', 'findItem', 'plantItem', 'sellItem', 'haveItem'].includes(obj.type)) return obj.items?.length ? obj.items : obj.item ? [obj.item] : [];
  if (obj.type === 'mark' && obj.markerItem) return [obj.markerItem];
  return [];
}

// Hideout stations with what each level still costs.
export function buildHideout(data, tr, known) {
  return list(data).map((s) => ({
    id: s.id, name: tr[s.name] ?? s.normalizedName ?? s.name,
    levels: list(s.levels).map((l) => ({
      level: l.level,
      needs: list(l.itemRequirements).map((r) => ({ item: r.item?.id ?? r.item, n: r.count ?? r.quantity ?? 1, fir: String(r.attributes?.foundInRaid) === 'true' })).filter((r) => known.has(r.item)),
    })).sort((a, b) => a.level - b.level),
  })).filter((s) => s.levels.some((l) => l.needs.length)).sort((a, b) => a.name.localeCompare(b.name));
}

export const SCHEMA = 9; // raise when the shape of quests.json changes

// Items a quest or hideout level asks for that the scanner has no picture of, so nothing goes missing unnoticed.
export function withoutPicture(data, hideout, tr, known) {
  const out = new Map();
  const miss = (id, who) => { if (id && !known.has(id)) (out.get(id) ?? out.set(id, new Set()).get(id)).add(who); };
  const tasks = [...list(data.tasks), ...list(data.story).flatMap((c) => list(c.tasks))];
  for (const t of tasks) {
    const who = plainName(tr[t.name] ?? t.name ?? '');
    for (const o of list(t.objectives)) for (const i of objectiveItems(o)) miss(idOf(i), who);
    for (const k of list(t.neededKeys)) for (const i of list(k.keys)) miss(idOf(i), who);
    for (const o of list(t.objectives)) for (const k of list(o.requiredKeys)) for (const i of Array.isArray(k) ? k : [k]) miss(idOf(i), who);
  }
  for (const s of list(hideout)) for (const l of list(s.levels)) for (const r of list(l.itemRequirements)) miss(idOf(r.item), 'Hideout');
  return [...out].map(([id, who]) => ({ id, quests: [...who] }));
}

export function buildQuests(data, tr, traders, known, keyIds = new Set()) {
  const t = (k) => tr[k] ?? k ?? '';
  const out = [];
  const add = (task, story) => {
    const needs = [];
    const objs = list(task.objectives);
    const handedIn = new Set(objs.filter((o) => o.type === 'giveItem').map((o) => objectiveItems(o).join()));
    for (const o of objs) {
      const items = objectiveItems(o);
      // "find X" followed by "hand over X" is one requirement, not two
      if (o.type === 'findItem' && handedIn.has(items.join())) continue;
      const usable = items.filter((i) => known.has(i));
      if (!usable.length || items.length > MAX_ALTERNATIVES) continue;
      if (o.type === 'sellItem' && items.length > 20) continue; // "sell any backpacks" is no reason to keep one
      // looking for a key without handing it over means using it
      const isKey = o.type === 'findItem' && usable.every((i) => keyIds.has(i));
      needs.push({ id: o.id, kind: isKey ? 'key' : o.type.replace('Item', ''), n: o.count || 1, fir: !!o.foundInRaid, opt: !!o.optional, items: usable, text: t(o.description) });
    }
    for (const o of objs) {
      const n = (id, items, kind, text) => { const u = [...new Set(items.map(idOf))].filter((i) => known.has(i)); if (u.length && u.length <= 30) needs.push({ id: `${o.id}-${id}`, kind, n: 1, fir: false, opt: !!o.optional, items: u, text }); };
      if (o.type === 'buildWeapon') {
        n('gun', [o.item], 'mod', 'Weapon to modify and hand over');
        list(o.containsAll).forEach((p, i) => n(`part${i}`, [p], 'mod', 'Part the weapon must have'));
      } else if (o.type === 'shoot' || o.type === 'extract') {
        // weapons and clothing a kill quest insists on; long lists such as "any AK" are left out
        if (list(o.usingWeapon).length) n('weapon', list(o.usingWeapon), 'gear', 'Weapon to use');
        list(o.usingWeaponMods).forEach((g, i) => n(`mod${i}`, list(g), 'gear', 'Attachment to use'));
        list(o.wearing).forEach((g, i) => n(`wear${i}`, list(g), 'gear', 'To wear'));
      } else if (o.type === 'useItem') n('use', list(o.useAny), 'gear', t(o.description) || 'Item to use');
    }
    // newer records name the keys at the step, as a list of alternatives; the list per map is being phased out
    const keyLists = [...list(task.neededKeys).map((k) => list(k.keys)), ...objs.flatMap((o) => list(o.requiredKeys).map((k) => (Array.isArray(k) ? k : [k])))];
    for (const [i, k] of keyLists.entries()) {
      const items = [...new Set(k.map(idOf))].filter((x) => known.has(x) && !needs.some((q) => q.kind === 'key' && q.items.includes(x)));
      if (items.length) needs.push({ id: `${task.id}-key${i}`, kind: 'key', n: 1, fir: false, opt: false, items, text: 'Key used in this quest' });
    }
    const loose = list(task.taskRequirements).filter((r) => list(r.status).includes('complete') && list(r.status).length > 1).map((r) => idOf(r.task)).filter(Boolean);
    out.push({
      id: task.id, name: plainName(tr[task.name] ?? fromSlug(task.normalizedName) ?? task.name ?? ''), trader: story || traders[task.trader] || '', level: task.minPlayerLevel || 0,
      kappa: !!task.kappaRequired, faction: task.factionName || 'Any', wiki: task.wikiLink || '',
      // only "must be complete" proves that the earlier quest is finished; "complete or failed" and "active or complete" do not
      req: list(task.taskRequirements).filter((r) => list(r.status).join() === 'complete').map((r) => idOf(r.task)).filter(Boolean),
      ...(loose.length ? { loose } : {}), needs,
      ...(list(task.traderRequirements).length ? { traders: list(task.traderRequirements).map((r) => ({ name: traders[r.trader ?? r.trader_id] || r.name || '', type: r.requirementType, value: r.value ?? r.level })) } : {}),
    });
  };
  for (const task of list(data.tasks)) add(task);
  for (const chapter of list(data.story)) for (const task of list(chapter.tasks)) add({ wikiLink: chapter.wikiLink, ...task }, `Story: ${t(chapter.name)}`);
  return out;
}
