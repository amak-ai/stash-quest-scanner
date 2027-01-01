// Second source: the quest table of the Escape from Tarkov Wiki, to catch anything the main data lacks.
export const WIKI_URL = 'https://escapefromtarkov.fandom.com/api.php?action=parse&page=Quests&prop=wikitext&format=json&formatversion=2';
export const STORY_URL = 'https://escapefromtarkov.fandom.com/api.php?action=query&generator=categorymembers&gcmtitle=Category:Story_chapters&gcmlimit=50&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2';
const TRADERS = ['Prapor', 'Therapist', 'Fence', 'Skier', 'Peacekeeper', 'Mechanic', 'Ragman', 'Jaeger', 'Ref', 'Lightkeeper', 'BTR Driver'];
const key = (s) => s.toLowerCase().replace(/&nbsp;/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const FIR = /found in raid/i;

export function parseWiki(text) {
  const tabs = [...text.matchAll(/wds-tabs__tab-label\|([^\]]+)\]\]/g)].map((m) => m[1].trim());
  const order = tabs.length ? tabs : TRADERS;
  const start = text.search(/wds-tab__content/), end = text.search(/==\s*Operational Tasks\s*==/);
  const quests = [];
  text.slice(Math.max(0, start), end < 0 ? undefined : end).split(/wds-tab__content/).slice(1).forEach((part, i) => {
    for (const row of part.split(/\n\|-[^\n]*\n/)) {
      const m = row.match(/^\|\s*\[\[([^\]|#]+)(?:\|([^\]]+))?\]\][^\n]*\n\|([\s\S]*?)(?:\n\|(?!\})|$)/);
      if (m) quests.push({ name: (m[2] || m[1]).trim(), page: m[1].trim(), trader: order[i] || '', needs: needsOf(m[3]), links: [...new Set([...m[3].matchAll(/\[\[([^\]|#]+)/g)].map((l) => l[1].trim()))] });
    }
  });
  return quests;
}

// "* Hand over 3 [[Item|items]]" and similar lines. Optional steps ("**") are left out.
function needsOf(cell) {
  const out = new Map();
  for (const line of cell.split('\n')) {
    const verb = line.match(/^\*\s*(hand over|find|stash|hide|plant|install|place|locate and mark|mark)\b/i)?.[1].toLowerCase();
    if (!verb) continue;
    const links = [...line.matchAll(/\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]/g)].filter((m) => !FIR.test(m[1]));
    if (!links.length) continue; // only the first link is the item, later ones are places and people
    const n = Number(line.slice(0, links[0].index).replace(/\[\[.*?\]\]/g, '').match(/\b(\d{1,3})\b/)?.[1] || 1);
    const kind = /mark/.test(verb) ? 'mark' : /hand|find/.test(verb) ? 'give' : 'plant', k = `${kind}|${key(links[0][1])}`, old = out.get(k);
    // finding and handing over are one need; planting one here and one there adds up
    out.set(k, { kind, item: links[0][1].trim(), n: old ? (kind === 'give' ? Math.max(old.n, n) : old.n + n) : n, fir: old?.fir || FIR.test(line) });
  }
  return [...out.values()];
}

// Story chapters each have a page of their own; the main data does not carry them.
export function parseStory(pages) {
  const out = [];
  for (const { title, text } of pages) {
    const part = text.split(/\n==\s*Objectives\s*==[^\n]*\n/)[1]?.split(/\n==[^=]/)[0];
    if (!part) continue;
    const found = new Map(), links = new Set();
    for (const line of part.split('\n')) {
      if (!/^\*/.test(line)) continue;
      const all = [...line.matchAll(/\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]/g)].filter((m) => !FIR.test(m[1]) && !/^File:/i.test(m[1]));
      all.forEach((m) => links.add(m[1].trim()));
      const verb = line.match(/^\*+\s*(?:\(''Optional''\)|\(Optional\)|''\(Optional\)'')?\s*(hand over|find|obtain|collect|stash|plant|hide|install|leave|bring|deliver|use)\b/i)?.[1].toLowerCase();
      if (!verb || !all.length) continue;
      const n = Number(line.slice(0, all[0].index).replace(/\[\[.*?\]\]/g, '').replace(/(\d),(\d)/g, '$1$2').match(/\b(\d+)\b/)?.[1] || 1), k = key(all[0][1]), old = found.get(k);
      // an optional sub-step must not make the hand-over stricter than it is
      const must = !/optional/i.test(line), says = FIR.test(line), fir = old ? (old.must === must ? old.fir || says : must ? says : old.fir) : says;
      found.set(k, { kind: old?.kind === 'give' || /hand|deliver|bring/.test(verb) ? 'give' : /stash|plant|hide|install|leave/.test(verb) ? 'plant' : 'find', item: all[0][1].trim(), n: Math.max(old?.n || 0, n), must: old?.must || must, fir });
    }
    // some keys are only named in the item tables of the guide
    for (const m of text.matchAll(/\n\|[^\n[]*\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]\s*\n\|\s*[\d,]+\s*(?=\n)/g)) links.add(m[1].trim());
    out.push({ name: title.replace(/ \(story chapter\)$/, ''), page: title, trader: 'Story', needs: [...found.values()].map(({ must, ...n }) => n), links: [...links] });
  }
  return out;
}

// Adds what is missing to every mode. Returns what was added.
export function mergeWiki(modes, wiki, items) {
  const byName = new Map(items.filter((i) => !i.base).map((i) => [key(i.name), i.id]));
  const dogtags = items.filter((i) => /^Dogtag (BEAR|USEC)$/i.test(i.name)).map((i) => i.id);
  const resolve = (name) => (/^dogtags?$/i.test(name) ? dogtags : [byName.get(key(name))].filter(Boolean));
  const keys = new Set(items.filter((i) => i.key).map((i) => i.id));
  const anywhere = new Set(Object.values(modes).flat().map((q) => key(q.name)));
  const report = { quests: wiki.length, notInMode: {}, addedQuests: [], addedItems: [], notOnWiki: 0 };
  const names = new Set(wiki.flatMap((q) => [key(q.name), key(q.page)]));
  report.notOnWiki = (modes.regular || []).filter((q) => !q.trader.startsWith('Story') && !names.has(key(q.name))).length;
  for (const w of wiki) {
    const needs = w.needs.map((n, i) => ({ id: `wiki-${key(w.page)}-${i}`, kind: n.kind, n: n.n, fir: n.fir, opt: false, items: resolve(n.item), text: 'According to the wiki', wiki: true })).filter((n) => n.items.length);
    const seenKeys = needs.filter((n) => keys.has(n.items[0]) && n.kind === 'find');
    seenKeys.forEach((n) => { n.kind = 'key'; });
    // the table links the key wherever a step mentions a locked room
    for (const id of new Set(w.links.map((l) => byName.get(key(l))))) if (keys.has(id) && !needs.some((n) => n.items.includes(id))) needs.push({ id: `wiki-${key(w.page)}-${id}`, kind: 'key', n: 1, fir: false, opt: false, items: [id], text: 'Key mentioned on the wiki', wiki: true });
    if (!anywhere.has(key(w.name)) && !anywhere.has(key(w.page))) {
      report.addedQuests.push(w.name);
      for (const list of Object.values(modes)) list.push({ id: `wiki-${key(w.page).replace(/ /g, '-')}`, name: w.name, trader: w.trader, level: 0, kappa: false, faction: 'Any', wiki: `https://escapefromtarkov.fandom.com/wiki/${encodeURIComponent(w.page.replace(/ /g, '_'))}`, req: [], needs, fromWiki: true });
      continue;
    }
    for (const list of Object.values(modes)) for (const q of list) {
      if (key(q.name) !== key(w.name) && key(q.name) !== key(w.page)) continue;
      for (const n of needs) {
        // items the main data already lists for this quest, also as one of several choices, are left alone
        if (q.needs.some((o) => n.items.some((i) => o.items.includes(i)))) continue;
        q.needs.push(n);
        const label = `${q.name}: ${items.find((i) => i.id === n.items[0]).name}`;
        if (!report.addedItems.includes(label)) report.addedItems.push(label);
      }
    }
  }
  for (const [mode, list] of Object.entries(modes)) {
    const here = new Set(list.map((q) => key(q.name)));
    report.notInMode[mode] = wiki.filter((w) => !here.has(key(w.name)) && !here.has(key(w.page))).map((w) => `${w.name} (${w.trader})`);
  }
  return report;
}
