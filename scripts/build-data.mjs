// Downloads items, quests and icons from tarkov.dev and writes public/data/.
// Run it again after a game update. Icons are cached in .cache/, so later runs are quick.
import fs from 'node:fs/promises';
import path from 'node:path';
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

async function get(url, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60000) });
      if (r.ok) return r;
      if (r.status === 404 || i === tries) throw Object.assign(new Error(`${r.status} for ${url}`), { status: r.status });
    } catch (e) {
      if (i === tries || e.status === 404) throw e;
    }
    await new Promise((f) => setTimeout(f, 800 * i));
  }
}

const online = {
  wiki: async () => (await (await get(WIKI_URL)).json()).parse.wikitext,
  story: async () => (await (await get(STORY_URL)).json()).query.pages.map((p) => ({ title: p.title, text: p.revisions?.[0]?.slots?.main?.content ?? '' })),
  json: async (p) => (await get(API + p)).json(),
  image: async (item) => {
    const file = path.join(ROOT, '.cache', path.basename(new URL(item.gridImageLink).pathname));
    const stamp = `${file}.txt`;
    const have = await fs.readFile(stamp, 'utf8').catch(() => '');
    if (have === String(item.updated)) return fs.readFile(file);
    const buf = Buffer.from(await (await get(item.gridImageLink)).arrayBuffer());
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, buf);
    await fs.writeFile(stamp, String(item.updated));
    return buf;
  },
};

export async function build({ source = online, out = path.join(ROOT, 'public', 'data'), log = console.log } = {}) {
  log('Downloading item list...');
  // some items exist in one mode only, so the lists of all modes are put together
  const all = {}, prices = {}, en = { data: {} };
  for (const mode of MODES) {
    try {
      const [list, names] = await Promise.all([source.json(`${mode}/items`), source.json(`${mode}/items_en`)]);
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
  log(`Reading ${wanted.length} icons (the first run downloads them, about 20 MB)...`);
  const kept = [], prints = [], failed = [];
  let next = 0, done = 0;
  const results = new Array(wanted.length);
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (next < wanted.length) {
      const k = next++, it = wanted[k];
      try {
        const { data, info } = await sharp(await source.image(it)).removeAlpha().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const w = Math.round((info.width - 1) / SLOT), h = Math.round((info.height - 1) / SLOT);
        // presets are drawn at their assembled size, so trust the picture over the item record
        if (w < 1 || h < 1 || Math.abs(info.width - 1 - w * SLOT) > 2 || Math.abs(info.height - 1 - h * SLOT) > 2) throw new Error(`odd icon size ${info.width}x${info.height}`);
        results[k] = { w, h, print: makePrint(data, info.width, info.height, w, h) };
      } catch (e) { failed.push(`${it.normalizedName}: ${e.message}`); }
      if (++done % 500 === 0) log(`  ${done} / ${wanted.length}`);
    }
  }));
  if (failed.length > wanted.length * 0.05) throw new Error(`${failed.length} of ${wanted.length} icons failed, keeping the old data. First: ${failed[0]}`);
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
      const [tasks, tr, traders, ttr] = await Promise.all([`${mode}/tasks`, `${mode}/tasks_en`, `${mode}/traders`, `${mode}/traders_en`].map(source.json));
      const names = Object.fromEntries(Object.values(traders.data.traders ?? traders.data).map((t) => [t.id, ttr.data[t.name] ?? t.name]));
      modes[mode] = buildQuests(tasks.data, tr.data, names, known, new Set(kept.filter((i) => i.key).map((i) => i.id)));
      const [hd, htr] = await Promise.all([source.json(`${mode}/hideout`), source.json(`${mode}/hideout_en`)]);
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
    const list = parseWiki(await source.wiki());
    if (list.length < 100 && source === online) throw new Error(`only ${list.length} quests found on the page`);
    let story = [];
    try { story = parseStory(await source.story()); } catch (e) { log(`Story chapters skipped (${e.message}).`); }
    log(`Story chapters read: ${story.length}`);
    wiki = mergeWiki(modes, [...list, ...story], kept);
    wiki.story = story.length;
    log(`Wiki check: ${wiki.quests} quests compared.`);
    log(`  Quests added from the wiki: ${wiki.addedQuests.join(', ') || 'none'}`);
    log(`  Quest items added from the wiki: ${wiki.addedItems.join(', ') || 'none'}`);
  } catch (e) { log(`Wiki check skipped (${e.message}). Quests come from tarkov.dev only.`); }

  await fs.mkdir(out, { recursive: true });
  await fs.writeFile(path.join(out, 'prints.bin'), Buffer.concat(prints));
  await fs.writeFile(path.join(out, 'items.json'), JSON.stringify(kept));
  await fs.writeFile(path.join(out, 'quests.json'), JSON.stringify({ schema: SCHEMA, built: new Date().toISOString(), wiki, modes, hideout, noPicture }));
  if (failed.length) log(`${failed.length} icons could not be used, e.g. ${failed.slice(0, 3).join('; ')}`);
  log(`Done: ${kept.length} items.`);
}

// The text recognition files are served by the site itself, so nothing is loaded from elsewhere.
async function copyOcr() {
  const out = path.join(ROOT, 'public', 'ocr'), mod = path.join(ROOT, 'node_modules');
  if (await fs.stat(path.join(out, 'eng.traineddata.gz')).catch(() => null)) return;
  await fs.mkdir(out, { recursive: true });
  for (const f of ['tesseract.js/dist/tesseract.esm.min.js', 'tesseract.js/dist/worker.min.js', 'tesseract.js/LICENSE.md', ...['', 'simd-', 'relaxedsimd-'].map((v) => `tesseract.js-core/tesseract-core-${v}lstm.wasm.js`), '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz']) await fs.copyFile(path.join(mod, f), path.join(out, path.basename(f)));
}

async function main() {
  await copyOcr();
  const old = await fs.readFile(path.join(ROOT, 'public', 'data', 'quests.json'), 'utf8').then(JSON.parse).catch(() => null);
  const usable = old?.schema === SCHEMA;
  if (process.argv.includes('--if-needed') && usable && Date.now() - new Date(old.built) < 24 * 3600e3) return;
  try { await build(); } catch (e) {
    const why = `${e.message}${e.cause ? ` (${e.cause.code || e.cause.message})` : ''}`;
    if (process.argv.includes('--if-needed') && usable) return console.log(`Could not update (${why}). Using the quest data from ${old.built.slice(0, 10)}.`);
    console.error(`\nData update failed: ${why}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
