// Draws the frame of the TASKS screen with striped bars for text, and lets a stand-in for the text recognition
// tell them apart by their width. What is tested is everything around it: where things are, at every size.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readTasks, nameMatcher } from '../public/quest-reader.js';

const WIDTH = { 'Show completed': 184, 'Show locked': 137, Debut: 66, 'Shootout Picnic': 177, 'Belka and Strelka': 196, 'Luxurious Life': 155, 'active!': 88, completed: 117 };
const LIST = [['Debut'], ['Shootout Picnic', 'active!'], ['Belka and Strelka'], ['Luxurious Life', 'completed']];
const match = nameMatcher(LIST.map(([name]) => ({ id: name, name })));

function screen({ W, H, s, x = 0, y = 0, show = false, locked = false }) {
  const d = new Uint8ClampedArray(W * H * 4).fill(20), X = (u) => Math.round(x + u * s), Y = (u) => Math.round(y + u * s);
  const rect = (a, b, c, e, v) => { for (let j = Y(b); j < Math.max(Y(b) + 1, Y(e)); j++) for (let i = X(a); i < Math.max(X(a) + 1, X(c)); i++) d.fill(v, (j * W + i) * 4, (j * W + i) * 4 + 3); };
  const text = (t, a, b, v) => { for (let i = 0; i < WIDTH[t]; i += 6) rect(a + i, b, a + Math.min(WIDTH[t], i + 3), b + 18, v); };
  rect(11, 413, 749, 480, 33);
  for (const [on, a, label] of [[show, 35, 'Show completed'], [locked, 289, 'Show locked']]) {
    const px = 1 / s;
    rect(a, 433.5, a + 25, 459, 150); rect(a + px, 433.5 + px, a + 25 - px, 459 - px, 33);
    if (on) for (let i = 0; i < 14; i++) rect(a + 5.5 + i, 446 + (i < 5 ? i : 10 - i), a + 8.5 + i, 449 + (i < 5 ? i : 10 - i), 150);
    text(label, a + 41.5, 438, 200);
  }
  LIST.forEach(([name, status], i) => {
    const opened = i === 2, top = 555 + i * 92;
    rect(15, top, 749, top + 85, opened ? 155 : 24);
    text(name, 71, top + 33, opened ? 0 : 196);
    if (status) text(status, 712 - WIDTH[status], top + 33, 170);
  });
  return d;
}
// one line of text every 56 pixels, letters brought to 4/3 of their size on a 1440p screen
async function byWidth({ data, w, h }) {
  const out = [];
  for (let y = 10; y + 56 <= h; y += 56) {
    let a = w, b = 0;
    for (let j = y; j < y + 56; j++) for (let i = 0; i < w; i++) if (data[(j * w + i) * 4] < 110) { a = Math.min(a, i); b = Math.max(b, i); }
    const width = ((b - a + 1) * 3) / 4, [text, off] = Object.entries(WIDTH).map(([t, v]) => [t, Math.abs(v - width)]).sort((m, n) => m[1] - n[1])[0];
    if (b && off < 5) out.push({ text, x0: a, x1: b, y0: y + 15, y1: y + 40 });
  }
  return out;
}

const SCREENS = {
  '1280x720': { W: 1280, H: 720, s: 0.5 }, '1366x768': { W: 1366, H: 768, s: 768 / 1440 }, '1600x900': { W: 1600, H: 900, s: 0.625 },
  '1920x1080': { W: 1920, H: 1080, s: 0.75 }, '2560x1440': { W: 2560, H: 1440, s: 1 }, '3840x2160': { W: 3840, H: 2160, s: 1.5 },
  'wide, interface in the middle': { W: 2560, H: 1080, s: 0.75, x: 320 }, '16:10, interface at the top': { W: 1920, H: 1200, s: 0.75 }, '16:10 with black bars': { W: 1920, H: 1200, s: 0.75, y: 60 },
  '1080p window with a title bar': { W: 1922, H: 1112, s: 0.75, x: 1, y: 31 }, '1080p window on a shared 1440p desktop': { W: 2560, H: 1440, s: 0.75, x: 300, y: 150 }, '720p window on a shared 1080p desktop': { W: 1920, H: 1080, s: 0.5, x: 340, y: 210 },
};
for (const [name, at] of Object.entries(SCREENS)) test(`task list is found: ${name}`, async () => {
  for (const [show, locked] of [[true, false], [false, false], [true, true]]) {
    const r = await readTasks(screen({ ...at, show, locked }), at.W, at.H, byWidth, match);
    assert.ok(r, 'not seen');
    assert.deepEqual([r.show, r.locked], [show, locked]);
    assert.deepEqual(r.quests.map((q) => [q.text, q.status]), [['Debut', null], ['Shootout Picnic', 'open'], ['Belka and Strelka', null], ['Luxurious Life', 'done']]);
  }
});

test('a picture without the task list gives nothing, and no text recognition is started', async () => {
  let calls = 0;
  assert.equal(await readTasks(new Uint8ClampedArray(1920 * 1080 * 4).fill(30), 1920, 1080, async () => { calls++; return []; }, match), null);
  assert.equal(calls, 0);
});

test('misread letters never turn one quest of the season into another', () => {
  const list = JSON.parse(fs.readFileSync(new URL('../scripts/wiki-snapshot.json', import.meta.url))).list, m = nameMatcher(list.map((q) => ({ id: q.name, name: q.name })));
  for (const { name } of list) {
    assert.deepEqual(m(name), [name]);
    for (const bad of [name.replace(/l/g, 'I'), name.replace(/I/g, 'l'), name.replace(/0/g, '8'), name.replace(/rn/g, 'm')]) { const ids = m(bad); assert.ok(!ids || ids[0] === name, `${bad} read as ${ids}`); }
  }
  assert.deepEqual(m('II-Wisher'), ['Ill-Wisher']);
  assert.deepEqual(m('Gunsmith - AK-185'), ['Gunsmith - AK-105']);
});
