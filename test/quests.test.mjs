import test from 'node:test';
import { lootKey } from '../public/lootkeys.js';
import assert from 'node:assert/strict';
import { nameMatcher, splitStatus, QuestScan } from '../public/quest-reader.js';
import { buildQuests, withoutPicture } from '../scripts/quests.mjs';
import { activeQuests, withPrerequisites } from '../public/needs.js';
import { kappaPlan } from '../public/kappa.js';
import { parseStory, parseWiki, mergeWiki } from '../scripts/wiki.mjs';

test('quest names survive small reading errors, but part numbers must agree', () => {
  const m = nameMatcher(['Chemical - Part 1', 'Chemical - Part 2', 'Debut', 'Bad Rep Evidence'].map((name) => ({ id: name, name })));
  assert.deepEqual(m('Bad Rep Evldence'), ['Bad Rep Evidence']);
  assert.deepEqual(m('Chemlcal — Part 2'), ['Chemical - Part 2']);
  assert.equal(m('Chemical - Part 3'), null);
  assert.equal(m('Chemical - Part'), null);
  assert.equal(m('Elimination'), null);
});

test('a status word only counts when it stands apart', () => {
  const w = (text, x0, x1) => ({ text, x0, x1, y0: 0, y1: 20 });
  assert.equal(splitStatus([w('Debut', 0, 60), w('active!', 400, 470)]).status, 'open');
  assert.equal(splitStatus([w('Getting', 0, 60), w('ready', 68, 110)]).status, null);
});

test('the second look removes running quests', () => {
  const s = new QuestScan(), look = (show, ids, more = {}) => ({ show, locked: false, selected: 'Prapor', traders: {}, quests: ids.map((id) => ({ ids: [id], status: null })), ...more });
  s.add(look(true, ['a', 'b', 'c']));
  assert.deepEqual(s.unchecked(), ['Prapor']);
  s.add(look(false, ['c']));
  assert.deepEqual(s.finished(), ['a', 'b']);
  assert.deepEqual(s.unchecked(), []);
  assert.equal(s.add(look(true, ['z'], { locked: true })), 'locked');
  assert.deepEqual(s.finished(), ['a', 'b']);
});

test('Kappa plan follows the prerequisites of Collector', () => {
  const q = (id, req) => ({ id, name: id, req, needs: [] });
  const p = kappaPlan([q('a', []), q('b', ['a']), q('c', ['b']), q('x', []), q('Collector', ['c'])], new Set(['a']));
  assert.deepEqual(p.chains[0].list.map((e) => `${e.q.id}:${e.state}`), ['a:done', 'b:next', 'c:later']);
  assert.equal(p.left, 2);
  assert.equal(kappaPlan([q('a', [])], new Set()), null);
});

test('wiki: reads the table and adds only what is missing', () => {
  const text = `<li class="wds-tabs__tab">[[File:A.png|link=|class=wds-tabs__tab-label|Prapor]]</li>\n<li class="wds-tabs__tab">[[File:B.png|link=|class=wds-tabs__tab-label|Therapist]]</li>
<div class="wds-tab__content wds-is-current">\n{| class="wikitable"\n|-\n!Quest\n!Objectives\n!Rewards\n|-\n| [[Known]]\n|\n* Find 3 [[Wires]]s [[Found in raid|<font>in raid</font>]]\n** (''Optional'') Find 1 [[Bolts]]\n* Hand over the [[Wires|items]]\n* Eliminate 5 [[Bolts]]\n|\n* 1× [[Bolts]]\n|-\n| [[New One]]\n|\n* Stash a [[Bolts]] in the [[Wires|room]] behind the [[Room key|locked door]]\n* Stash a [[bolts]] on [[Woods]]\n* Hand over 2 found [[Found in raid|x]] [[Quest folder]] to [[Prapor]]\n|\n* 5 [[EXP]]\n|}</div><div class="wds-tab__content">\n{|\n|-\n!Quest\n|-\n| [[Third|Third Name]]\n|\n* Eliminate 5 [[Scavs]]\n|\n* x\n|}</div>\n==Operational Tasks==`;
  const w = parseWiki(text);
  assert.deepEqual(w.map((q) => [q.name, q.trader]), [['Known', 'Prapor'], ['New One', 'Prapor'], ['Third Name', 'Therapist']]);
  assert.ok(w[1].links.includes('Wires'));
  assert.deepEqual(w[0].needs, [{ kind: 'give', item: 'Wires', n: 3, fir: true }]);
  const modes = { regular: [{ id: '1', name: 'Known', trader: 'Prapor', needs: [] }, { id: '3', name: 'Third Name', trader: 'Therapist', needs: [] }] };
  const r = mergeWiki(modes, w, [{ id: 'w', name: 'Wires' }, { id: 'b', name: 'Bolts' }, { id: 'k', name: 'Room Key', key: true }]);
  assert.deepEqual(r.addedQuests, ['New One']);
  assert.deepEqual(r.addedItems, ['Known: Wires']);
  assert.deepEqual(modes.regular[2].needs.map((n) => [n.items[0], n.n, n.kind]), [['b', 2, 'plant'], ['k', 1, 'key']]);
});

test('story chapters: item steps are read, endings and places are not items', () => {
  const [c] = parseStory([{ title: 'Falling (story chapter)', text: "intro\n==Objectives==\n* Locate the [[Plane]]\n* (''Optional'') Hand over 2,000 [[Dollars|USD]] to [[T]]\n* Hand over 3 found [[Found in raid|x]] [[Battery|Batteries]]\n===If you agree [[File:a.png|x]]===\n** (Optional) Obtain 40 [[Bitcoin]]s\n* Hand over 40 [[Bitcoin]]s to [[M]]\n\n==Guide==\n* Hand over 9 [[Nails]]" }]);
  assert.equal(c.name, 'Falling');
  assert.deepEqual(c.needs.map((n) => [n.kind, n.item, n.n, n.fir]), [['give', 'Dollars', 2000, false], ['give', 'Battery', 3, true], ['give', 'Bitcoin', 40, false]]);
});

test('gunsmith parts, optional keys, mode suffixes and faction twins', () => {
  const T = (id, name, objectives, factionName = 'Any') => ({ id, name, trader: 't', factionName, objectives });
  const known = new Set(['gun', 'part', 'k', 'x']);
  const q = buildQuests({ tasks: [
    T('1', 'Gunsmith [PVP ZONE]', [{ id: 'a', type: 'buildWeapon', item: 'gun', containsAll: ['part'] }]),
    T('2', 'Room', [{ id: 'b', type: 'findItem', items: ['k'], count: 1, optional: true }]),
    T('3', 'Twin', [{ id: 'c', type: 'giveItem', items: ['x'], count: 2 }], 'BEAR'), T('4', 'Twin', [{ id: 'd', type: 'giveItem', items: ['x'], count: 2 }], 'USEC'),
  ] }, {}, {}, known, new Set(['k']));
  assert.equal(q[0].name, 'Gunsmith');
  assert.deepEqual(q[0].needs.map((n) => [n.kind, n.items[0]]), [['mod', 'gun'], ['mod', 'part']]);
  assert.equal(q[1].needs[0].kind, 'key');
  assert.equal(activeQuests(q, { done: new Set(), faction: 'Any' }).length, 3);
  assert.equal(activeQuests(q, { done: withPrerequisites('3', q), faction: 'Any' }).length, 2);
});

test('quest and hideout items without a picture are reported by name of the quest', () => {
  const data = { tasks: { a: { name: 'n', objectives: [{ type: 'giveItem', items: ['seen', 'unseen'] }, { type: 'findQuestItem', questItem: 'special' }], neededKeys: [{ keys: ['lostkey'] }] } } };
  const r = withoutPicture(data, [{ levels: [{ itemRequirements: [{ item: 'bolt' }, { item: 'seen' }] }] }], { n: 'Errand [PVP ZONE]' }, new Set(['seen']));
  assert.deepEqual(r, [{ id: 'unseen', quests: ['Errand'] }, { id: 'lostkey', quests: ['Errand'] }, { id: 'bolt', quests: ['Hideout'] }]);
});

test('valuable keys: the fixed list, and any key that sells for a lot', () => {
  assert.equal(lootKey({ id: '5780cf7f2459777de4559322' }, 'pvp-season').marked, true);
  assert.equal(lootKey({ id: 'x', price: { regular: 900000 } }, 'pvp-season').price, 900000);
  assert.equal(lootKey({ id: 'x', price: { regular: 900000, 'pvp-season': 20000 } }, 'pvp-season'), null);
  assert.equal(lootKey({ id: 'x' }, 'regular'), null);
});
