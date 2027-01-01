# Stash Quest Scanner

**Use it here: https://amak-ai.github.io/stash-quest-scanner/** (Chrome or Edge on a PC). Found a problem? Press **Report a problem** on the page, then [open an issue](https://github.com/amak-ai/stash-quest-scanner/issues/new?template=problem.md) and drop both files in.

Share your Escape from Tarkov window with this page and it frames the items your open quests need, with links to the wiki. The picture stays in your browser.

## Run it on Windows

1. Install [Node.js](https://nodejs.org) 20 or newer.
2. Unzip the folder and double-click `start.bat`. The first start downloads the item icons from tarkov.dev.
3. In Tarkov, switch to borderless. In the browser, press **Share game window** and pick the game.

On other systems: `npm install`, `npm run update-data`, `npm start`, then open http://localhost:5173.

After a game update, run `npm run update-data` again. Icons are checked for changes every one to two weeks; delete the `.cache` folder to fetch all of them now.

## Put it online

1. Run `npm run update-data` once on your own computer. This also writes `scripts/wiki-snapshot.json`, a copy of the wiki's quest list. Commit that file: the wiki may refuse GitHub's servers, and the site then uses the copy.
2. Create a GitHub repository. On a free plan it has to be public. Choose **Settings > Pages > Source: GitHub Actions** before the first push, otherwise the first run fails and has to be started again.
3. Push the folder with git or GitHub Desktop to the `main` branch. Uploading in the browser skips `.gitignore` and may leave out the `.github` folder.

`.github/workflows/deploy.yml` then publishes the site and refreshes the quest data daily. If an update fails, the site stays as it was and GitHub sends you an email. Runs are listed in the **Actions** tab.

GitHub switches the daily update off after 60 days without activity in the repository. Press **Actions > Deploy > Enable workflow** to turn it on again. Updating the wiki copy every month or two avoids this.

## Scan finished quests

Under **My quests**, press **Scan finished quests**, then open Traders > Tasks in the game. Scroll through each trader once with **Show completed** ticked and once without. The game does not label finished quests in the list, so the difference between the two looks tells them apart. Nothing is ticked until you confirm.

**Kappa** lists what is still missing for Collector. It is worked out from the current requirements of that quest.

## What the frames mean

- Green: keep it for a quest.
- Purple: a key that a quest needs. It does not have to be handed over.
- Pink: a hideout level you have not built yet needs it. Set your levels on the **Hideout** page.
- Orange: it only counts if found in raid, and this one is not.
- Gold: a key with good loot behind the door, such as the marked keys, or one that sells for a lot.
- Dashed green: more than you need, can be sold.
- Blue: check it yourself. Either several items look alike, or the checkmark is not readable, which happens on white items.

Point at any item in the picture to see what it was read as, and why it is framed or not.

## Limits

- Needs 1080p or higher, and works best with the game in English, because item names help to tell lookalikes apart.
- Modified weapons and loaded magazines look different from their reference icons and are often skipped.
- Items cut off at the edge of the stash window are skipped until you scroll them into view.
- Operational (daily and weekly) tasks are random per player, so they cannot be listed.
- A few story steps that the wiki describes without naming an item, such as "building materials", are not covered.
- Goals that accept more than 150 different items are left out.
- The quest scan needs the game in English and the list view of the task screen. Rows whose name is not a known quest, such as operational tasks, are ignored.

## How it works

`scripts/build-data.mjs` turns the tarkov.dev icons into small fingerprints, because browsers may show those icons but not read their pixels. `public/core.js` finds the cells by their border lines, `public/library.js` compares each one with the fingerprints, `public/counter.js` lines up frames while you scroll, and `public/needs.js` decides what your quests want. `public/quest-reader.js` reads the task screen with Tesseract.js, which is served by the site itself. `scripts/wiki.mjs` compares the quests with the wiki and adds what is missing.

Unofficial fan tool, not affiliated with Battlestate Games. Data and icons: tarkov.dev. Second quest source: Escape from Tarkov Wiki (CC BY-NC-SA, so the data taken from it may not be used commercially). Licences of the parts the site serves: `scripts/NOTICE.txt`.
