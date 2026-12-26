# Weight Tracker

Track your weight, BMI and goal, with charts, trends and imports from Apple Health and Google Health. Saves on the device first, then to its own Google Sheet.

Live at **[raiwet.ca/weight-tracker](https://raiwet.ca/weight-tracker/)**, served by GitHub Pages from `docs/`.

## Before relying on it

- **It isn't medical advice.** See a doctor about anything that worries you.
- **BMI is a rough guide.** It uses only height and weight, so it reads high for muscular people. The usual range of 18.5 to 24.9 is for adults, and it's less reliable for some groups, like older people. It isn't meant for children or for pregnancy.
- **The date you'd reach a goal assumes the last four weeks carry on in a straight line.** Weight rarely does.
- **Day to day, weight moves with water and food.** The line is the average of each day and the six before it.
- **An import with no units is a guess** at kg or lb, from the file's BMI or your settings. Check a few entries after.
- **What's only on the device can be lost.** An iPhone's or iPad's browser can erase it after about a week without a visit, unless the tool's on the Home Screen, which keeps a separate copy of its own. Connect a Sheet, or save a backup.
- **Anyone with the Sheet's address and key, or its connection link, can read and change what's in it.** Treat them like a password.

## Files

| File | What it is |
| --- | --- |
| `docs/index.html` | The page |
| `docs/assets/css/style.css` | This tool's own styles |
| `docs/assets/js/weights.js` | Weights as data: Sheet rows, averages, trends and goals |
| `docs/assets/js/app.js` | The page itself |
| `docs/assets/svg/icon.svg`, `docs/assets/png/icon.png` | Its icon (the PNG is for home screens) |

## Shared files

It also loads files shared by all the tools from the main site (raiwet.github.io), by
dated release. This one uses **2026-12-25-2**:

- `/projects/assets/css/2026-12-25-2/tool.css` and `scroll.css`: the base look and scroll bars
- `/projects/assets/js/2026-12-25-2/look.js`: the site's look when opened from raiwet.ca
- `/projects/assets/js/2026-12-25-2/sheet-script.gs`: the script its Google Sheet runs

To move it to a newer release, change `2026-12-25-2` in `docs/index.html` and check the
tool still looks and works right. Details are in the main site's
`docs/projects/assets/js/README.md`.

Your data is saved in the browser on raiwet.ca, so it isn't affected by which repo
serves the page.

## Tests

The tests check that it opens without errors, saves on the device (in the browser's database), syncs to a Sheet and on to a second device, restores from a backup and an earlier copy, and works offline. They run on GitHub after every push.

To run them on your own computer (needs Node):

```
cd tests
git clone https://github.com/raiwet/raiwet.github.io .site
npm ci
npx playwright install chromium
npx playwright test
```
