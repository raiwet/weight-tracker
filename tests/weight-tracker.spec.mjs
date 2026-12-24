// The Weight Tracker's tests
import { test, expect, trackerTests, stored, sheet, connect } from './.site/tests/kit/common.mjs';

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

// A file, as if picked in Settings
const csv = (page, text) => page.setInputFiles('#import-file', { name: 'mine.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });

test('importing asks about days already logged, and can replace them or keep them', async ({ page }) => {
	const weights = async () => Object.values((await stored(page, 'weight-tracker')).entries).map(e => `${e.date} ${e.weight}`).sort();
	await page.goto('./');
	await csv(page, 'Date,Weight (kg)\n2026-03-01,80\n2026-03-02,79.5\n');
	await expect(page.locator('#import-text')).toContainText('Found 2 weigh-ins in mine.csv');
	await page.click('#import-go');
	await expect(page.locator('#import-text')).toContainText('Imported 2 weigh-ins.');
	const before = await weights();
	await csv(page, 'Date,Weight (kg)\n2026-03-02,70\n');
	await page.click('#import-skip');
	expect(await weights()).toEqual(before);
	await csv(page, 'Date,Weight (kg)\n2026-03-02,70\n');
	await page.click('#import-go');
	await expect(page.locator('#import-text')).toContainText('1 replaced');
	expect(await weights()).not.toEqual(before);
});

test('an Apple Health export can be imported', async ({ page }) => {
	await page.goto('./');
	const record = (day, value) => `<Record type="HKQuantityTypeIdentifierBodyMass" sourceName="Scale" unit="kg" creationDate="2026-03-0${day} 08:00:00 -0600" startDate="2026-03-0${day} 08:00:00 -0600" endDate="2026-03-0${day} 08:00:00 -0600" value="${value}"/>`;
	await page.setInputFiles('#import-file', { name: 'export.xml', mimeType: 'text/xml', buffer: Buffer.from(`<?xml version="1.0"?>\n<HealthData locale="en_CA">\n ${record(1, 80)}\n ${record(2, 79)}\n</HealthData>`) });
	await expect(page.locator('#import-text')).toContainText('Found 2 weigh-ins in your Apple Health export');
});

test('height and goal are under User, not Settings', async ({ page }) => {
	await page.goto('./');
	await page.click('#open-settings');
	await expect(page.locator('#settings #height-cm, #settings #goal')).toHaveCount(0);
	await page.locator('#settings [data-close]').click();
	await page.fill('#weight', '80');
	await expect(page.locator('#live-summary')).toContainText('Add your height under User');
	await page.click('#open-user');
	await expect(page.locator('#user')).toBeVisible();
	await page.check('#user input[name=height-unit][value=cm]', { force: true });
	await page.fill('#height-cm', '180');
	await page.click('#save-height');
	await expect(page.locator('#height-status')).not.toBeEmpty();
	await page.fill('#goal', '75');
	await page.click('#save-goal');
	await expect(page.locator('#goal-status')).toHaveText('Goal saved.');
	await page.locator('#user [data-close]').click();
	await page.fill('#weight', '81');
	await expect(page.locator('#live-summary')).toContainText('BMI 25');
	await expect(page.locator('#goal-stats')).not.toContainText('Set a goal weight');
});

test('height and goal sync to your other devices, both ways', async ({ page, device }) => {
	await sheet.reset();
	const key = await sheet.key();
	await page.goto('./');
	await connect(page, key);
	await page.click('#open-user');
	await page.fill('#height-cm', '180');
	await page.click('#save-height');
	await page.fill('#goal', '75');
	await page.click('#save-goal');
	await expect.poll(async () => JSON.stringify(await sheet.dump()), { timeout: 15000 }).toContain('75');
	// A second device gets them when it connects
	const other = await device();
	await other.goto('./');
	await connect(other, key);
	await other.click('#open-user');
	await expect(other.locator('#height-cm')).toHaveValue('180');
	await expect(other.locator('#goal')).toHaveValue('75');
	// A change there reaches the first device
	await other.click('#edit-goal');
	await other.fill('#goal', '72');
	await other.click('#save-goal');
	await expect.poll(async () => JSON.stringify(await sheet.dump()), { timeout: 15000 }).toContain('72');
	await page.reload();
	await expect.poll(async () => { await page.click('#open-user'); const v = await page.locator('#goal').inputValue(); await page.locator('#user [data-close]').click(); return v; }, { timeout: 15000 }).toBe('72');
});
