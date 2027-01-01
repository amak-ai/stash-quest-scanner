// What is still missing for the Kappa container. Everything comes from the Collector quest in the
// current data, because its requirements have been changed by game updates before.
export function kappaPlan(quests, done) {
  const collector = quests.find((q) => q.name === 'Collector');
  if (!collector) return null;
  const before = (q) => [...q.req, ...(q.loose || [])];
  const byId = new Map(quests.map((q) => [q.id, q])), placed = new Set();
  const chains = before(collector).filter((id) => byId.has(id)).map((id) => {
    const list = [];
    const visit = (k) => { // earlier quests first
      const q = byId.get(k);
      if (!q || placed.has(k)) return;
      placed.add(k);
      before(q).forEach(visit);
      list.push({ q, state: done.has(k) ? 'done' : q.req.every((r) => done.has(r) || !byId.has(r)) ? 'next' : 'later' });
    };
    visit(id);
    return { goal: byId.get(id), list };
  });
  const all = chains.flatMap((c) => c.list);
  return { collector, chains, total: all.length, left: all.filter((e) => e.state !== 'done').length, finished: done.has(collector.id) };
}
