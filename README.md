# Weight Tracker

Track your weight, BMI and goal, with charts, trends and imports from Apple Health and Google Health. Saves on the device first, then to its own Google Sheet.

Live at **[raiwet.ca/weight-tracker](https://raiwet.ca/weight-tracker/)**, served by GitHub Pages from `docs/`.

## Files

| File | What it is |
| --- | --- |
| `docs/index.html` | The page |
| `docs/style.css` | This tool's own styles |
| `docs/weights.js` | Weights as data: Sheet rows, averages, trends and goals |
| `docs/app.js` | The page itself |
| `docs/icon.svg`, `docs/icon.png` | Its icon (the PNG is for home screens) |

## Shared files

It also loads files shared by all the tools from the main site (raiwet.github.io),
scripts from `/assets/js/project/` and styles from `/assets/css/project/`:

- `/assets/css/project/tool.css` and `scroll.css`: the base look and scroll bars
- `/assets/js/project/look.js`: the site's look when opened from raiwet.ca
- `/assets/js/project/sheet-script.gs`: the script its Google Sheet runs

A change to a shared file reaches every tool at once. Details are in the main site's
`docs/assets/js/project/README.md`.

Your data is saved in the browser on raiwet.ca, so it isn't affected by which repo
serves the page.

## Tests

The tests check that it opens without errors, saves (with a second copy on the device), syncs to a Sheet and on to a second device, restores from a backup and an earlier copy, and works offline. They run on GitHub after every push.

To run them on your own computer (needs Node):

```
git clone https://github.com/raiwet/raiwet.github.io .site
npm ci
npx playwright install chromium
npx playwright test
```
