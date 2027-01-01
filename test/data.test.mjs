import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { build } from '../scripts/build-data.mjs';
import { buildQuests } from '../scripts/quests.mjs';
import { withPrerequisites } from '../public/needs.js';
import { kappaPlan } from '../public/kappa.js';

const task = (id, more) => ({ id, name: `${id} name`, trader: 't', objectives: [], ...more });

test('keys named at a step, several keys for one map, and things to use', () => {
  const [a, b] = buildQuests({ tasks: [
    task('a', { neededKeys: [{ keys: ['k1', 'k2'] }], objectives: [{ id: 'o', type: 'findItem', items: ['k1'], count: 1 }, { id: 'p', type: 'visit', requiredKeys: [['k2'], ['k3']] }] }),
    task('b', { objectives: [{ id: 'u', type: 'useItem', useAny: ['x'], count: 1 }] }),
  ] }, {}, {}, new Set(['k1', 'k2', 'k3', 'x']), new Set(['k1', 'k2', 'k3']));
  assert.deepEqual(a.needs.map((n) => [n.kind, ...n.items]), [['key', 'k1'], ['key', 'k2'], ['key', 'k3']]);
  assert.deepEqual(b.needs.map((n) => [n.kind, ...n.items]), [['gear', 'x']]);
});

test('a quest that only had to be started is not ticked with the next one', () => {
  const list = buildQuests({ tasks: [
    task('a'), task('b'), task('c', { taskRequirements: [{ task: 'a', status: ['active', 'complete'] }, { task: 'b', status: ['complete'] }] }),
    task('Collector', { taskRequirements: [{ task: 'c', status: ['complete'] }] }),
  ] }, { 'Collector name': 'Collector' }, {}, new Set());
  assert.deepEqual([...withPrerequisites('c', list)].sort(), ['b', 'c']);
  assert.deepEqual(kappaPlan(list, new Set()).chains[0].list.map((e) => e.q.id), ['b', 'a', 'c']);
});

test('the build survives a wiki outage, heals damaged pictures and refuses nameless items', async () => {
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'sqs-')), good = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#456' } }).webp().toBuffer();
  const items = Object.fromEntries(['a', 'b'].map((id) => [id, { id, name: `${id} Name`, shortName: `${id} Short`, normalizedName: id, width: 1, height: 1, gridImageLink: `https://x/${id}.webp` }]));
  const api = { items: { items }, items_en: { 'a Name': 'Bolts', 'b Name': 'Nuts' }, tasks: { tasks: { q: task('q', { objectives: [{ id: 'o', type: 'giveItem', items: ['a'], count: 1 }] }) } }, tasks_en: { 'q name': 'First' }, traders: {}, traders_en: {}, hideout: {}, hideout_en: {} };
  const broken = new Set(['b']), down = async () => { throw new Error('403'); };
  const source = {
    json: async (p) => ({ data: api[p.split('/')[1]] }), image: async (i) => (broken.has(i.id) ? Buffer.from('<html>') : good), forget: async (i) => { broken.delete(i.id); }, wiki: down, story: down,
    lastWiki: async () => ({ at: '2026-12-01T00:00:00Z', storyAt: '2026-12-02T00:00:00Z', list: [{ name: 'Second', page: 'Second', trader: 'Prapor', needs: [{ kind: 'give', item: 'Nuts', n: 2, fir: false }], links: [] }], story: [] }),
  };
  try {
    await build({ source, out, log: () => {} });
    const q = JSON.parse(await fs.readFile(path.join(out, 'quests.json'), 'utf8'));
    assert.deepEqual(q.modes.regular.map((x) => x.name), ['First', 'Second']);
    assert.equal(q.wiki.saved, '2026-12-01');
    assert.equal(JSON.parse(await fs.readFile(path.join(out, 'items.json'), 'utf8')).length, 2);
    api.items_en = {};
    await assert.rejects(build({ source, out, log: () => {} }), /no name/);
  } finally { await fs.rm(out, { recursive: true, force: true }); }
});

test('published files get a new address with every version', async () => {
  const { stamp } = await import('../scripts/stamp.mjs'), fs = await import('node:fs');
  for (const f of fs.readdirSync('public').filter((n) => /\.(js|html)$/.test(n))) {
    const out = stamp(fs.readFileSync(`public/${f}`, 'utf8'), 'abc');
    assert.equal(/(from|Worker\(|src=|href=)\s*['"](\.\/)?[\w-]+\.(js|css)['"]/.test(out), false, f);
  }
});
