// The Weight Tracker's tests
import { test, expect, trackerTests, stored } from './.site/tests/kit/common.mjs';

let n = 0;
async function add(page, note) {
	await page.click('label:has(input[value="log"])');
	await page.fill('#date', `2026-0${1 + (n % 9)}-1${n++ % 9}`);  // a new day each time
	await page.fill('#weight', '80.5');
	if (!(await page.locator('#notes').isVisible())) await page.click('#more-details');
	await page.fill('#notes', note);
	await page.click('#save');
	await expect(page.locator('#toast-text')).toBeVisible();
}
const notes = async page => Object.values((await stored(page, 'weight-tracker'))?.entries || {}).map(e => e.notes);

trackerTests({ name: 'Weight Tracker', store: 'weight-tracker', backup: 'safety', add, labels: notes, open: () => {} });  // it stays open after saving
