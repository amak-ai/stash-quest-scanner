// Downloads items, quests and icons from tarkov.dev and writes public/data/.
// Run it again after a game update. Icons are cached in .cache/, so later runs are quick.
import fs from 'node:fs/promises';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { makePrint } from '../public/library.js';
import { SLOT } from '../public/core.js';
import { buildQuests, buildHideout, withoutPicture, SCHEMA } from './quests.mjs';
import { WIKI_URL, STORY_URL, parseWiki, parseStory, mergeWiki } from './wiki.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://json.tarkov.dev/';
const MODES = ['regular', 'pve', 'pvp-season'];
const UA = { 'user-agent': 'stash-quest-scanner (data build)' };

const CACHE = path.join(ROOT, '.cache');
const SNAPSHOT = path.join(ROOT, 'scripts', 'wiki-snapshot.json');
const DAY = 24 * 3600e3, KEEP_DAYS = 14;
const wait = (ms) => new Promise((f) => setTimeout(f, ms));

// read() turns the answer into the result; if that fails (an error page instead of JSON), the request is tried again too
async function get(url, read, { tries = 4, timeout = 60000, headers = {} } = {}) {
  for (let i = 1; ; i++) {
    let pause = 800 * i;
    try {
      const r = await fetch(url, { headers: { ...UA, ...headers }, signal: AbortSignal.timeout(timeout) });
      if (r.ok || r.status === 304) return await read(r);
      if (r.status === 429) pause = Math.min(30, Number(r.headers.get('retry-after')) || 5) * 1000;
      throw Object.assign(new Error(`${r.status} for ${url}`), { status: r.status });
    } catch (e) {
      if (i === tries || e.status === 404) throw Object.assign(e, { unreachable: true });
    }
    await wait(pause);
  }
}

const asJson = (r) => r.json().catch((e) => { throw new Error(`no usable JSON from ${r.url || 'the server'} (${e.message})`); });
const keepFile = async (file, body) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(`${file}.tmp`, body); await fs.rename(`${file}.tmp`, file); };
const readJson = (file) => fs.readFile(file, 'utf8').then(JSON.parse).catch(() => null);

// An empty list is an outage, not an update: publishing it would wipe a working site.
function count(p, j) {
  const d = j?.data, v = /\/items$/.test(p) ? d?.items : /\/tasks$/.test(p) ? d?.tasks : d;
  return v && typeof v === 'object' ? Object.keys(v).length : 0;
}
function filled(p, j) {
  if (!count(p, j)) throw new Error(`${p} is empty or has a new format`);
  return j;
}

const pictureFile = (item) => path.join(CACHE, path.basename(new URL(item.gridImageLink).pathname));

const online = {
  wiki: () => get(WIKI_URL, async (r) => (await asJson(r)).parse.wikitext),
  story: () => get(STORY_URL, async (r) => (await asJson(r)).query.pages.map((p) => ({ title: p.title, text: p.revisions?.[0]?.slots?.main?.content ?? '' }))),
  // PvE and season keep their last good copy for two weeks, so a short outage does not remove them from the site.
  // Normal PvP is required: without it the build fails and the site stays as it is.
  json: async (p, log = () => {}) => {
    const file = path.join(CACHE, 'api', `${p.replace('/', '-')}.json.gz`), copy = async () => JSON.parse(gunzipSync(await fs.readFile(file)));
    const age = await fs.stat(file).then((s) => Date.now() - s.mtimeMs, () => Infinity);
    try {
      const j = await get(API + p, async (r) => filled(p, await asJson(r)));
      const before = age < KEEP_DAYS * DAY ? count(p, await copy().catch(() => null)) : 0, now = count(p, j);
      if (now < before * 0.6) throw new Error(`only ${now} entries where there were ${before}`);
      await keepFile(file, gzipSync(JSON.stringify(j)));
      return j;
    } catch (e) {
      if (p.startsWith('regular/')) throw e;
      if (age > KEEP_DAYS * DAY) throw e;
      log(`${p}: ${e.message}. Using the copy from ${Math.round(age / 3600e3)} hours ago.`);
      return copy();
    }
  },
  // The "updated" time of an item changes with its price, several times a day, so it says nothing about the picture.
  // Pictures are checked again after 7 to 13 days instead, spread out so that not all are asked for on the same day.
  image: async (item) => {
    const file = pictureFile(item), stamp = `${file}.txt`;
    const old = await fs.readFile(file).catch(() => null);
    const [tag, age] = old ? await Promise.all([fs.readFile(stamp, 'utf8'), fs.stat(stamp).then((s) => Date.now() - s.mtimeMs)]).catch(() => ['', Infinity]) : ['', Infinity];
    if (age < (7 + (parseInt(item.id.slice(-6), 16) || 0) % 7) * DAY) return old;
    try {
      const headers = /^(W\/)?"/.test(tag) ? { 'if-none-match': tag } : {};
      const { buf, etag } = await get(item.gridImageLink, async (r) => (r.status === 304 ? { buf: old, etag: tag } : { buf: Buffer.from(await r.arrayBuffer()), etag: r.headers.get('etag') || '' }), { tries: 3, timeout: 15000, headers });
      if (buf !== old) await keepFile(file, buf);
      await fs.writeFile(stamp, etag);
      return buf;
    } catch (e) {
      if (old && e.status !== 404) return old;
      throw e;
    }
  },
  forget: async (item) => { await fs.rm(pictureFile(item), { force: true }); },
  // The last wiki pages that could be read: the newer of the build cache and the file in the repository.
  // The wiki may refuse the servers of GitHub, so the file made on a normal computer is what keeps its quests on the site.
  lastWiki: async () => (await Promise.all([path.join(CACHE, 'wiki.json'), SNAPSHOT].map(readJson))).filter((s) => s?.list?.length && s.story).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null,
  keepWiki: async (snap) => { for (const f of [path.join(CACHE, 'wiki.json'), ...(process.env.CI ? [] : [SNAPSHOT])]) await keepFile(f, JSON.stringify(snap)); },
};

// Reads the wiki, or falls back to the last good copy, for quests and story chapters separately.
async function readWiki(source, log) {
  const last = (await source.lastWiki?.()) ?? null, size = (l) => l.reduce((n, q) => n + q.needs.length, 0), at = new Date().toISOString();
  const read = async (what, load, old, when, least) => {
    try {
      const l = parse[what](await load());
      if (l.length < least) throw new Error(`only ${l.length} found on the page`);
      if (old?.length && size(l) < size(old) * 0.7) throw new Error(`${size(l)} items found where there were ${size(old)}, the page layout may have changed`);
      return { l, at };
    } catch (e) {
      log(`Wiki ${what}: ${e.message}. ${old?.length ? `Using the copy from ${when.slice(0, 10)}.` : 'No saved copy to use.'}`);
      return { l: old ?? [], at: old?.length ? when : null };
    }
  };
  const parse = { quests: parseWiki, story: parseStory };
  const q = await read('quests', source.wiki, last?.list, last?.at, source === online ? 100 : 0);
  const s = await read('story', source.story, last?.story, last?.storyAt, source === online ? 1 : 0);
  if (!q.l.length && !s.l.length) throw new Error('nothing could be read');
  if (q.at === at || s.at === at) await source.keepWiki?.({ note: 'Made from the Escape from Tarkov Wiki, https://escapefromtarkov.fandom.com, licence CC BY-NC-SA', at: q.at || '', list: q.l, storyAt: s.at || '', story: s.l });
  const saved = [q, s].filter((x) => x.l.length && x.at !== at).map((x) => x.at.slice(0, 10)).sort()[0] ?? null;
  return { list: q.l, story: s.l, saved };
}

export async function build({ source = online, out = path.join(ROOT, 'public', 'data'), log = console.log } = {}) {
  log('Downloading item list...');
  // some items exist in one mode only, so the lists of all modes are put together
  const all = {}, prices = {}, en = { data: {} };
  for (const mode of MODES) {
    try {
      const [list, names] = await Promise.all([source.json(`${mode}/items`, log), source.json(`${mode}/items_en`, log)]);
      let extra = 0;
      const usable = (i) => i.width && i.height && i.gridImageLink && !/unknown-item/.test(i.gridImageLink);
      for (const [id, it] of Object.entries(list.data.items)) if (!all[id] || (!usable(all[id]) && usable(it))) { all[id] = it; extra++; }
      for (const [id, it] of Object.entries(list.data.items)) if (it.types?.includes('keys') && (it.avg24hPrice || it.lastLowPrice)) (prices[id] ??= {})[mode] = it.avg24hPrice || it.lastLowPrice;
      en.data = { ...names.data, ...en.data };
      if (mode !== 'regular') log(`${mode}: ${extra} items that normal PvP does not have`);
    } catch (e) {
      if (mode === 'regular') throw e;
      log(`${mode}: item list skipped (${e.message})`);
    }
  }
  const wanted = Object.values(all).filter((i) => i.width && i.height && i.gridImageLink && !/unknown-item/.test(i.gridImageLink));
  const unnamed = wanted.filter((i) => !en.data[i.name]).length;
  if (unnamed > wanted.length * 0.1) throw new Error(`${unnamed} of ${wanted.length} items have no name, keeping the old data`);
  log(`Reading ${wanted.length} icons (the first run downloads them, about 20 MB)...`);
  const kept = [], prints = [], failed = [], tooMany = wanted.length * 0.05;
  let next = 0, done = 0;
  const decode = async (it) => {
    const read = async () => sharp(await source.image(it)).removeAlpha().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    // a damaged picture must not stay in the cache: throw it away and download it once more
    try { return await read(); } catch (e) { if (!source.forget || e.unreachable) throw e; await source.forget(it); }
    try { return await read(); } catch (e) { if (!e.unreachable) await source.forget(it); throw e; }
  };
  const results = new Array(wanted.length);
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < wanted.length && failed.length <= tooMany) {
      const k = next++, it = wanted[k];
      try {
        const { data, info } = await decode(it);
        const w = Math.round((info.width - 1) / SLOT), h = Math.round((info.height - 1) / SLOT);
        // presets are drawn at their assembled size, so trust the picture over the item record
        if (w < 1 || h < 1 || Math.abs(info.width - 1 - w * SLOT) > 2 || Math.abs(info.height - 1 - h * SLOT) > 2) throw new Error(`odd icon size ${info.width}x${info.height}`);
        results[k] = { w, h, print: makePrint(data, info.width, info.height, w, h) };
      } catch (e) { failed.push(`${it.normalizedName}: ${e.message}`); }
      if (++done % 500 === 0) log(`  ${done} / ${wanted.length}`);
    }
  }));
  if (failed.length > tooMany) throw new Error(`${failed.length} of the first ${done} of ${wanted.length} icons failed, keeping the old data. First: ${failed[0]}`);
  wanted.forEach((it, k) => {
    const r = results[k];
    if (!r) return;
    kept.push({
      id: it.id, name: en.data[it.name] ?? it.normalizedName, short: en.data[it.shortName] ?? '', w: r.w, h: r.h, wiki: it.wikiLink || it.link || '',
      ...(it.types?.includes('keys') ? { key: true, ...(prices[it.id] ? { price: prices[it.id] } : {}) } : {}),
      ...(it.stackMaxSize > 1 ? { stack: true } : {}),
      ...(it.types?.includes('preset') && (it.properties?.baseItem || it.properties?.base_item_id) ? { base: it.properties.baseItem?.id ?? it.properties.baseItem ?? it.properties.base_item_id } : {}),
    });
    prints.push(r.print);
  });
  const known = new Set(kept.map((i) => i.id));

  const modes = {}, hideout = {}, noPicture = {};
  for (const mode of MODES) {
    try {
      const [tasks, tr, traders, ttr] = await Promise.all([`${mode}/tasks`, `${mode}/tasks_en`, `${mode}/traders`, `${mode}/traders_en`].map((p) => source.json(p, log)));
      const names = Object.fromEntries(Object.values(traders.data.traders ?? traders.data).map((t) => [t.id, ttr.data[t.name] ?? t.name]));
      modes[mode] = buildQuests(tasks.data, tr.data, names, known, new Set(kept.filter((i) => i.key).map((i) => i.id)));
      const [hd, htr] = await Promise.all([source.json(`${mode}/hideout`, log), source.json(`${mode}/hideout_en`, log)]);
      hideout[mode] = buildHideout(hd.data, htr.data, known);
      noPicture[mode] = withoutPicture(tasks.data, hd.data, tr.data, known).filter((x) => !all[x.id]?.types?.includes('quest')).map((x) => ({ name: en.data[all[x.id]?.name] ?? all[x.id]?.normalizedName ?? x.id, quests: x.quests }));
      log(`${mode}: ${hideout[mode].length} hideout stations, ${modes[mode].length} quests, ${modes[mode].filter((q) => q.needs.length).length} need items`);
    } catch (e) {
      if (mode === 'regular') throw e;
      log(`${mode}: skipped (${e.message})`);
    }
  }
  if (!modes.regular.some((q) => q.needs.length)) throw new Error('No quest items found. The tarkov.dev format may have changed.');

  let wiki = null;
  try {
    const { list, story, saved } = await readWiki(source, log);
    log(`Story chapters read: ${story.length}`);
    wiki = mergeWiki(modes, [...list, ...story], kept);
    wiki.story = story.length;
    if (saved) wiki.saved = saved;
    log(`Wiki check: ${wiki.quests} quests compared.`);
    log(`  Quests added from the wiki: ${wiki.addedQuests.join(', ') || 'none'}`);
    log(`  Quest items added from the wiki: ${wiki.addedItems.join(', ') || 'none'}`);
  } catch (e) { log(`Wiki check skipped (${e.message}). Quests come from tarkov.dev only.`); }

  await keepFile(path.join(out, 'prints.bin'), Buffer.concat(prints));
  await keepFile(path.join(out, 'items.json'), JSON.stringify(kept));
  await keepFile(path.join(out, 'quests.json'), JSON.stringify({ schema: SCHEMA, built: new Date().toISOString(), wiki, modes, hideout, noPicture }));
  if (failed.length) log(`${failed.length} icons could not be used, e.g. ${failed.slice(0, 3).join('; ')}`);
  log(`Done: ${kept.length} items.`);
}

// The text recognition files are served by the site itself, so nothing is loaded from elsewhere.
async function copyOcr() {
  const out = path.join(ROOT, 'public', 'ocr'), mod = path.join(ROOT, 'node_modules');
  if (await fs.stat(path.join(out, 'eng.traineddata.gz')).catch(() => null)) return;
  await fs.mkdir(out, { recursive: true });
  for (const f of ['tesseract.js/dist/tesseract.esm.min.js', 'tesseract.js/dist/worker.min.js', ...['', 'simd-', 'relaxedsimd-'].map((v) => `tesseract.js-core/tesseract-core-${v}lstm.wasm.js`), '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz']) await fs.copyFile(path.join(mod, f), path.join(out, path.basename(f)));
  await fs.copyFile(path.join(mod, 'tesseract.js/LICENSE.md'), path.join(out, 'LICENSE.md'));
  await fs.copyFile(path.join(ROOT, 'scripts', 'NOTICE.txt'), path.join(out, 'NOTICE.txt'));
}

async function main() {
  await copyOcr();
  const data = path.join(ROOT, 'public', 'data'), old = await readJson(path.join(data, 'quests.json'));
  const whole = (await Promise.all(['items.json', 'prints.bin'].map((f) => fs.stat(path.join(data, f)).catch(() => null)))).every(Boolean);
  const usable = whole && old?.schema === SCHEMA;
  if (process.argv.includes('--if-needed') && usable && Date.now() - new Date(old.built) < 24 * 3600e3) return;
  try { await build(); } catch (e) {
    const why = `${e.message}${e.cause ? ` (${e.cause.code || e.cause.message})` : ''}`;
    if (process.argv.includes('--if-needed') && usable) return console.log(`Could not update (${why}). Using the quest data from ${old.built.slice(0, 10)}.`);
    console.error(`\nData update failed: ${why}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
