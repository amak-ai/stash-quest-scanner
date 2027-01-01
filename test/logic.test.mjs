// Cases found by random testing of the keep / sell, counting and quest scan rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeQuests, needsByItem, withPrerequisites, balance, tally } from '../public/needs.js';
import { StashCounter } from '../public/counter.js';
import { nameMatcher, QuestScan } from '../public/quest-reader.js';
import { kappaPlan } from '../public/kappa.js';
import { buildQuests } from '../scripts/quests.mjs';

const w = (n, o = {}) => ({ q: {}, n: { kind: 'give', n, fir: false, items: ['x'], ...o } });
const sold = (have, wants, all) => balance(have, wants, all).spare;
const [yes, no, dim] = [true, false, null].map((fir) => () => ({ fir, also: [] }));

test('an unclear mark may turn out to be found in raid, so it does not stand in for a plain one', () => {
  assert.equal(sold([no(), dim()], [w(1, { fir: true }), w(1)]).length, 0);
  assert.equal(sold([no(), dim(), dim()], [w(1, { fir: true }), w(1)]).length, 1);
});

test('"have 2" keeps two, gear and keys are shared by all quests that only use them', () => {
  const b = (have, wants) => { const r = balance(have, wants); return [r.missAny, r.spare.length]; };
  assert.deepEqual(b([no(), no(), no()], [w(2, { kind: 'have' })]), [0, 1]);
  assert.deepEqual(b([no(), no()], [w(1, { kind: 'gear' }), w(1, { kind: 'gear' })]), [0, 1]);
  assert.deepEqual(b([no(), no(), no()], [w(1), w(1, { kind: 'key' })]), [0, 1]); // one to hand over, one to open the door
});

test('lookalikes: certain ones are kept first, and what the other item is wanted for counts too', () => {
  const sure = no(), maybe = { fir: false, also: [1] };
  assert.deepEqual(sold([sure, maybe], [w(1)]), [maybe]);
  const items = [{ id: 'x', name: 'x' }, { id: 'y', name: 'y' }], needs = new Map([['x', [w(1)]], ['y', [w(1, { items: ['y'] })]]]), m = () => ({ i: 0, also: [1], fir: false });
  assert.equal(tally([m(), m()], items, needs)[0].bal.spare.length, 0);
  assert.equal(tally([m(), m(), m()], items, needs)[0].bal.spare.length, 1);
});

test('builds of one weapon are added up', () => {
  const items = [{ id: 'gun', name: 'gun' }, { id: 'p1', name: 'p1', base: 'gun' }, { id: 'p2', name: 'p2', base: 'gun' }], needs = new Map([['gun', [w(2, { items: ['gun'] })]]]);
  const f = tally([1, 2].map((i) => ({ i, also: [], fir: false })), items, needs);
  assert.deepEqual([f.length, f[0].item.id, f[0].bal.missAny], [1, 'gun', 0]);
});

test('an item listed twice counts once, and what was handed over is not asked for again', () => {
  const q = [{ id: 'q', needs: [{ id: 'n1', kind: 'give', n: 1, items: ['x', 'x'] }, { id: 'n2', kind: 'give', n: 1, items: ['y'] }] }];
  assert.equal(needsByItem(q, {}).get('x').length, 1);
  assert.equal(needsByItem(q, { given: new Set(['n2']) }).has('y'), false);
});

test('BEAR and USEC versions are only merged when they ask for the same', () => {
  const q = (id, faction, items, fir) => ({ id, name: 'Twin', faction, level: 1, needs: [{ kind: 'give', n: 1, fir, items }] }), o = { done: new Set(), faction: 'Any' };
  assert.equal(activeQuests([q('a', 'BEAR', ['x', 'y'], false), q('b', 'USEC', ['y', 'x'], false)], o).length, 1);
  assert.equal(activeQuests([q('a', 'BEAR', ['x', 'y'], false), q('b', 'USEC', ['x', 'z'], false)], o).length, 2);
  assert.equal(activeQuests([q('a', 'BEAR', ['x'], false), q('b', 'USEC', ['x'], true)], o).length, 2);
});

test('only "must be complete" ticks the earlier quest; circles and unknown quests do no harm', () => {
  const T = (id, req = []) => ({ id, name: id, objectives: [], taskRequirements: req.map(([task, ...status]) => ({ task, status })) });
  const q = buildQuests({ tasks: [T('a'), T('b'), T('c'), T('d', [['a', 'complete'], ['b', 'complete', 'failed'], ['c', 'active', 'complete'], ['gone', 'complete']])] }, {}, {}, new Set());
  assert.deepEqual([...withPrerequisites('d', q)].sort(), ['a', 'd', 'gone']);
  assert.equal(kappaPlan([...q, { id: 'k', name: 'Collector', req: ['d'], needs: [] }], new Set()).total, 4); // Kappa still lists them
  assert.equal(withPrerequisites('x', [{ id: 'x', name: 'x', req: ['y'] }, { id: 'y', name: 'y', req: ['x'] }]).size, 2);
  const twin = [{ id: 'B', name: 'T', faction: 'BEAR', req: [] }, { id: 'U', name: 'T', faction: 'USEC', req: [] }, { id: 'n', name: 'n', faction: 'Any', req: ['B'] }];
  assert.deepEqual([...withPrerequisites('n', twin)].sort(), ['B', 'U', 'n']);
});

/* ---------- counting ---------- */
const P = 84, cell = (x, y, i, o = {}) => ({ x, y, w: 1, h: 1, m: i === null ? null : { i, fir: false, also: [] }, ...o });
const block = (x, y, cols, rows, from) => Array.from({ length: cols * rows }, (_, i) => cell(x + (i % cols) * P, y + Math.floor(i / cols) * P, from + i));
const stash = block(1687, 116, 10, 4, 0), gear = block(1220, 999, 2, 3, 500);

test('the container counted before is left out while its window is still open', () => {
  const first = new StashCounter(), a = block(600, 133, 5, 5, 1000), b = block(655, 400, 3, 2, 2000);
  first.add([...stash, ...gear], P);
  const one = new StashCounter(first, [first]); one.add([...stash, ...a], P);
  assert.equal(one.map.size, 25);
  const two = new StashCounter(first, [first, one]);
  two.add([...stash, ...a], P); two.add([...stash, ...a, ...b], P);
  assert.deepEqual(two.matches().map((m) => m.i).sort(), b.map((c) => c.m.i).sort());
  // the same things at the same place again, after the first window was closed
  const three = new StashCounter(first, [first, one]);
  three.add([...stash, ...a], P); three.add(stash, P); three.add([...stash, ...a], P);
  assert.equal(three.map.size, 25);
});

test('worn gear that was scrolled is not taken for a container', () => {
  const first = new StashCounter(); first.add([...stash, ...gear], P);
  const box = new StashCounter(first, [first]);
  box.add([...stash, ...gear.map((c) => ({ ...c, y: c.y - 30 }))], P);
  assert.equal(box.map.size, 0);
});

test('one odd reading changes nothing, and a moved item is not counted twice', () => {
  const c = new StashCounter(), at = (k, o) => stash.map((q, i) => (i === k ? { ...q, ...o } : q));
  c.add(stash, P); c.add(at(7, { m: { i: 999, fir: false, also: [] } }), P); c.add(stash, P);
  assert.ok(!c.matches().some((m) => m.i === 999));
  c.add(at(7, { m: false }), P);
  assert.equal(c.map.size, 40);
  const moved = [...at(7, { m: null }), cell(1687, 116 + 4 * P, 7)];
  for (let i = 0; i < 3; i++) c.add(moved, P);
  assert.equal(c.matches().filter((m) => m.i === 7).length, 1);
  c.add([...stash, cell(1687, 116 + 4 * P, 7)], P); // a large item read in two sizes is one item
  const big = [...stash.slice(0, 30), { ...cell(1687, 116 + 5 * P, 77), w: 2, h: 2 }], piece = [...stash.slice(0, 30), cell(1687 + P, 116 + 5 * P, 78)];
  c.add(big, P); c.add(piece, P); c.add(big, P);
  assert.ok(!c.matches().some((m) => m.i === 78));
});

/* ---------- quest scan ---------- */
const Q = (id, trader, req = [], more = {}) => ({ id, name: id, trader, faction: 'Any', req, needs: [], ...more });
const look = (show, selected, ids, more = {}) => ({ show, selected, locked: false, traders: {}, quests: ids.map((id) => ({ ids: [id].flat(), status: null })), ...more });

test('quest names: a letter in the number and one wrong word are not accepted', () => {
  const m = nameMatcher(['Gunsmith - Part 1', 'Gunsmith - Part 14', 'Special Order'].map((name) => ({ id: name, name })));
  assert.equal(m('Gunsmith - Part 1o'), null);
  assert.equal(m('Gunsmith - Part i4'), null);
  assert.equal(m('Special Offer'), null);
  assert.deepEqual(m('Speclal Ordcr'), ['Special Order']);
  assert.deepEqual(m.near('Gunsmith - Part 1o'), ['Gunsmith - Part 1', 'Gunsmith - Part 14']);
});

test('quests that may still be running are not ticked by themselves', () => {
  const quests = [Q('a', 'Prapor'), Q('b', 'Prapor', ['a']), Q('c', 'Prapor', ['b']), Q('t', 'Skier'), Q('u', 'Skier', ['t'])];
  const s = new QuestScan(quests);
  s.add(look(true, 'Prapor', ['a', 'b', 'c'])); s.add(look(true, null, ['t', 'u']));
  assert.deepEqual([...s.doubtful()].sort(), ['a', 'b', 'c', 't', 'u']); // no second look, not even known which trader
  s.add(look(false, 'Prapor', [], { unread: ['b'] }));
  assert.deepEqual([...s.doubtful()].sort(), ['b', 't', 'u']); // an unreadable row may be b
  s.add(look(false, 'Skier', ['u']));
  assert.deepEqual([...s.doubtful()], ['b']);
  s.add(look(false, 'Prapor', ['c']));
  assert.deepEqual([...s.doubtful()], []); // c runs, so b is finished
  assert.deepEqual(s.finished().sort(), ['a', 'b', 't']);
});

test('quests that share a name are left to the player', () => {
  const s = new QuestScan([Q('before', 'Ref'), Q('1', 'Ref', ['before']), Q('2', 'Ref', ['1'])]);
  s.add(look(true, 'Ref', [['1', '2']])); s.add(look(false, 'Ref', []));
  assert.deepEqual([...s.doubtful()].sort(), ['1', '2']);
  s.add(look(false, 'Ref', [['1', '2']]));
  assert.deepEqual(s.started(), []);
  const f = new QuestScan([Q('B', 'Ref', [], { faction: 'BEAR' }), Q('U', 'Ref', [], { faction: 'USEC' })]);
  f.add(look(true, 'Ref', [['B', 'U']])); f.add(look(false, 'Ref', []));
  assert.deepEqual([...f.doubtful()], []);
});
