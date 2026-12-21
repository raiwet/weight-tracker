// ═════════════════════════════════════════════
// Weights as data: Sheet rows, averages, trends and goals. Nothing here touches the page.
// ═════════════════════════════════════════════
const B = (function () {
	const KG_PER_LB = 0.45359237, CM_PER_IN = 2.54;
	const ENTRIES = 'Body weight', PROFILE = 'Weight settings';
	const COLUMNS = [
		['Entry ID', '@'], ['Date', 'yyyy-mm-dd'], ['Weight', 'General'], ['Unit', '@'], ['Weight (kg)', 'General'], ['BMI', 'General'],
		['Body fat (%)', 'General'], ['Waist', 'General'], ['Waist unit', '@'], ['Notes', '@'], ['Logged', '@'],
	];
	const PROFILE_COLUMNS = [['Setting', '@'], ['Value', '@']];
	const PROFILE_NAMES = { height: 'Height (cm)', goal: 'Goal weight (kg)', goalDate: 'Goal date', goalSince: 'Goal set on', unit: 'Weight unit', heightUnit: 'Height shown in' };

	const num = v => {
		const s = String(v === null || v === undefined ? '' : v).trim().replace(',', '.');
		if (s === '') return '';
		const n = Number(s);
		return Number.isFinite(n) ? n : '';
	};
	const round = (n, places = 1) => Math.round(n * 10 ** places) / 10 ** places;
	const fmt = (n, places = 1) => n === '' || n === null || n === undefined ? '' : String(round(n, places));
	const toKg = (w, unit) => unit === 'lb' ? w * KG_PER_LB : w;
	const fromKg = (kg, unit) => unit === 'lb' ? kg / KG_PER_LB : kg;
	const bmi = (kg, cm) => kg && cm ? kg / (cm / 100) ** 2 : '';
	const day = d => new Date(d + 'T12:00').getTime() / 86400000;
	const addDays = (d, n) => new Date((day(d) + n) * 86400000).toISOString().slice(0, 10);

	// ── To and from the Sheet ────────────────────

	function row(e, height) {
		const kg = toKg(e.weight, e.unit);
		return [e.id, e.date, e.weight, e.unit, round(kg, 2), height ? round(bmi(kg, height), 1) : '', e.fat, e.waist, e.waist === '' ? '' : e.waistUnit, e.notes, e.logged];
	}

	function fromTable(table) {
		const entries = {};
		if (!table || !table.rows) return entries;
		const at = {};
		table.headers.forEach((name, i) => { at[name] = i; });
		const get = (r, name) => at[name] === undefined ? '' : r[at[name]];
		for (const r of table.rows) {
			const id = String(get(r, 'Entry ID')).trim(), weight = num(get(r, 'Weight'));
			if (!id || weight === '') continue;
			entries[id] = {
				id, date: String(get(r, 'Date')).slice(0, 10), weight, unit: get(r, 'Unit') === 'lb' ? 'lb' : 'kg',
				fat: num(get(r, 'Body fat (%)')), waist: num(get(r, 'Waist')), waistUnit: get(r, 'Waist unit') === 'in' ? 'in' : 'cm',
				notes: String(get(r, 'Notes')), logged: String(get(r, 'Logged')),
			};
		}
		return entries;
	}

	function profileRows(p) {
		return Object.keys(PROFILE_NAMES).map(k => [PROFILE_NAMES[k], p[k] === undefined ? '' : String(p[k])]);
	}
	function profileFrom(table) {
		const p = {};
		if (!table || !table.rows) return null;
		for (const [name, value] of table.rows) {
			const k = Object.keys(PROFILE_NAMES).find(x => PROFILE_NAMES[x] === name);
			if (k === 'unit') { if (value === 'kg' || value === 'lb') p.unit = value; }
			else if (k === 'heightUnit') { if (value === 'cm' || value === 'ft') p.heightUnit = value; }
			else if (k) p[k] = k === 'goalDate' || k === 'goalSince' ? String(value).slice(0, 10) : num(value);
		}
		return Object.keys(p).length ? p : null;
	}

	// ── Working things out ───────────────────────

	// Oldest first, with weights in kg
	const series = entries => Object.values(entries).map(e => ({ ...e, kg: toKg(e.weight, e.unit) })).sort((a, b) => a.date.localeCompare(b.date) || a.logged.localeCompare(b.logged));

	// The average of each day and the six before it, which evens out daily ups and downs
	function averages(list) {
		return list.map((e, i) => {
			let sum = 0, n = 0;
			for (let j = i; j >= 0 && day(e.date) - day(list[j].date) < 7; j--) { sum += list[j].kg; n++; }
			return { date: e.date, kg: sum / n };
		});
	}

	// kg per week, from a straight line through the last four weeks (null if there isn't enough)
	function trend(list) {
		if (!list.length) return null;
		const end = day(list[list.length - 1].date), recent = list.filter(e => end - day(e.date) <= 28);
		if (recent.length < 3 || end - day(recent[0].date) < 7) return null;
		const xs = recent.map(e => day(e.date)), ys = recent.map(e => e.kg);
		const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
		const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / xs.reduce((s, x) => s + (x - mx) ** 2, 0);
		return slope * 7;
	}

	function goalStats(list, p, today) {
		if (!p || !p.goal || !list.length) return null;
		const avg = averages(list), now = avg[avg.length - 1].kg;
		const since = p.goalSince || list[0].date;
		// Where you started: your 7-day average when you set the goal
		const before = avg.filter(a => a.date <= since), start = (before.length ? before[before.length - 1] : avg[0]).kg;
		const left = p.goal - now, total = p.goal - start;
		const done = total === 0 ? 1 : Math.max(0, Math.min(1, (now - start) / total));
		const reached = Math.abs(left) < 0.05 || (total < 0 ? now <= p.goal : total > 0 ? now >= p.goal : false);
		const perWeek = trend(list);
		let eta = null;
		if (!reached && perWeek && Math.sign(perWeek) === Math.sign(left) && Math.abs(perWeek) > 0.01) eta = addDays(today, Math.round(left / perWeek * 7));
		let needed = null;
		if (!reached && p.goalDate && p.goalDate > today) needed = left / ((day(p.goalDate) - day(today)) / 7);
		return { now, start, left, done, reached, perWeek, eta, needed };
	}

	// ── Chart ────────────────────────────────────
	// Dots for each weigh-in, a line for the 7-day average and a dashed line for the goal

	function chart(points, line, goal, width, unit) {
		const height = 240, left = 46, right = 12, top = 12, bottom = 28;
		const all = points.map(p => p.v).concat(line.map(p => p.v), goal === '' ? [] : [goal]);
		let lo = Math.min(...all), hi = Math.max(...all);
		if (hi - lo < 1) { lo -= 0.5; hi += 0.5; }
		const pad = (hi - lo) * 0.08;
		lo -= pad; hi += pad;
		const t0 = day(points[0].date), t1 = day(points[points.length - 1].date);
		const x = d => t1 === t0 ? (left + width - right) / 2 : left + (day(d) - t0) / (t1 - t0) * (width - left - right);
		const y = v => top + (hi - v) / (hi - lo) * (height - top - bottom);
		const short = d => new Date(d + 'T12:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
		const grid = [hi - pad, (hi + lo) / 2, lo + pad].map(v => `<line class="grid" x1="${left}" x2="${width - right}" y1="${y(v)}" y2="${y(v)}"/><text x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${fmt(v, hi - lo < 10 ? 1 : 0)}</text>`).join('');
		const goalLine = goal === '' ? '' : `<line class="goal" x1="${left}" x2="${width - right}" y1="${y(goal)}" y2="${y(goal)}"/><text class="goal-label" x="${width - right}" y="${y(goal) - 6}" text-anchor="end">Goal ${fmt(goal)}</text>`;
		const dots = points.map(p => `<circle cx="${x(p.date)}" cy="${y(p.v)}" r="${points.length > 60 ? 2 : 3.5}"><title>${short(p.date)}: ${fmt(p.v)} ${unit}</title></circle>`).join('');
		const avg = line.length > 1 ? `<polyline class="line" points="${line.map(p => `${x(p.date)},${y(p.v)}`).join(' ')}"/>` : '';
		const dates = `<text x="${left}" y="${height - 6}">${short(points[0].date)}</text>` + (points.length > 1 ? `<text x="${width - right}" y="${height - 6}" text-anchor="end">${short(points[points.length - 1].date)}</text>` : '');
		return `<svg width="${width}" height="${height}" role="img" aria-label="Weight chart">${grid}${goalLine}${dots}${avg}${dates}</svg>`;
	}

	// ── Importing a CSV ──────────────────────────

	// Rows of cells, allowing for quotes, commas and line breaks inside quotes
	function parseCSV(text) {
		text = text.replace(/^\ufeff/, '');
		const first = text.split(/\r?\n/, 1)[0];
		const count = ch => first.split(ch).length;
		const sep = [',', ';', '\t'].reduce((a, b) => count(b) > count(a) ? b : a);
		const rows = [];
		let row = [], cell = '', quoted = false;
		for (let i = 0; i < text.length; i++) {
			const c = text[i];
			if (quoted) {
				if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
				else if (c === '"') quoted = false;
				else cell += c;
			} else if (c === '"' && cell === '') quoted = true;
			else if (c === sep) { row.push(cell); cell = ''; }
			else if (c === '\n' || c === '\r') {
				if (c === '\r' && text[i + 1] === '\n') i++;
				row.push(cell); rows.push(row); row = []; cell = '';
			} else cell += c;
		}
		if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
		return rows.filter(r => r.some(c => c.trim() !== ''));
	}

	function toDate(v) {
		const m = String(v).trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[T\s])/);
		if (!m) return '';
		const d = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
		return new Date(d + 'T12:00').toISOString().slice(0, 10) === d ? d : '';  // a real day, not Feb 30
	}

	const NAMES = {
		date: ['date', 'day'],
		kg: ['weight (kg)', 'kg'],
		lb: ['weight (lb)', 'weight (lbs)', 'lb', 'lbs'],
		weight: ['weight', 'body weight', 'mass'],
		unit: ['unit', 'units', 'weight unit'],
		fat: ['body fat (%)', 'body fat %', 'body fat', 'fat (%)', 'fat %', 'fat'],
		waist: ['waist', 'waist (cm)', 'waist (in)'],
		waistUnit: ['waist unit'],
		notes: ['notes', 'note', 'comment', 'comments'],
	};
	const unitOf = s => /^(lb|lbs|pound|pounds)$/i.test(s) ? 'lb' : /^(kg|kgs|kilo|kilos|kilograms?)$/i.test(s) ? 'kg' : '';

	// What's in a file, ready to import, with what had to be skipped or left off
	function readCSV(text, today, defaultUnit) {
		const rows = parseCSV(text);
		if (!rows.length) return { error: 'That file is empty.' };
		const head = rows[0].map(h => h.trim().toLowerCase()), at = {};
		for (const k in NAMES) {  // the first name in each list wins
			const name = NAMES[k].find(n => head.includes(n));
			at[k] = name ? head.indexOf(name) : -1;
		}
		if (at.date < 0 || (at.weight < 0 && at.kg < 0 && at.lb < 0)) return { error: 'The first row needs column names, with at least Date and Weight. The Guide shows how.' };
		const got = {}, notes = { noDate: 0, future: 0, noWeight: 0, fat: 0, repeats: 0 };
		for (const r of rows.slice(1)) {
			const cell = k => at[k] < 0 ? '' : (r[at[k]] || '').trim();
			const date = toDate(cell('date'));
			if (!date) { notes.noDate++; continue; }
			if (date > today) { notes.future++; continue; }
			// Weight: "84.2", "185 lb", or from a kg or lb column
			let weight = '', u = '';
			const m = cell('weight').match(/^([\d.,]+)\s*([a-z]*)\.?$/i);
			if (m && num(m[1]) !== '') { weight = num(m[1]); u = unitOf(m[2]) || unitOf(cell('unit')) || (head[at.weight] && /\(lbs?\)/.test(head[at.weight]) ? 'lb' : '') || defaultUnit; }
			else if (num(cell('kg')) !== '') { weight = num(cell('kg')); u = 'kg'; }
			else if (num(cell('lb')) !== '') { weight = num(cell('lb')); u = 'lb'; }
			const kg = weight === '' ? 0 : toKg(weight, u);
			if (!(kg >= 20 && kg <= 400)) { notes.noWeight++; continue; }
			let fat = num(cell('fat').replace('%', ''));
			if (fat !== '' && !(fat > 2 && fat < 75)) { fat = ''; notes.fat++; }
			const waist = num(cell('waist'));
			const wu = /^(in|inch|inches)$/i.test(cell('waistUnit')) || /\(in\)/.test(head[at.waist] || '') ? 'in'
				: /^cm$/i.test(cell('waistUnit')) || /\(cm\)/.test(head[at.waist] || '') ? 'cm' : waist !== '' && waist < 70 ? 'in' : 'cm';
			if (got[date]) notes.repeats++;
			got[date] = { date, weight: round(weight, 2), unit: u, fat, waist: waist > 0 ? waist : '', waistUnit: wu, notes: cell('notes') };
		}
		return { entries: Object.values(got).sort((a, b) => a.date.localeCompare(b.date)), notes };
	}

	// ── Apple Health and Google Health exports ────

	// Apple Health: one <Record ...> per line of export.xml. Weight, body fat and waist, one weigh-in a day.
	const APPLE = { HKQuantityTypeIdentifierBodyMass: 'weight', HKQuantityTypeIdentifierBodyFatPercentage: 'fat', HKQuantityTypeIdentifierWaistCircumference: 'waist' };
	function appleCollector(today) {
		const days = {};  // date → { weight, unit, fat, waist, waistUnit, at }
		let fatOnly = 0;
		return {
			line(line) {
				if (line.indexOf('<Record ') < 0 || line.indexOf('HKQuantityTypeIdentifier') < 0) return;
				const type = (line.match(/ type="([^"]+)"/) || [])[1], kind = APPLE[type];
				if (!kind) return;
				const a = {};
				for (const m of line.matchAll(/ (unit|value|startDate)="([^"]*)"/g)) a[m[1]] = m[2];
				const date = (a.startDate || '').slice(0, 10), v = num(a.value);
				if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today || v === '') return;
				const d = days[date] || (days[date] = {});
				const at = a.startDate;
				if (kind === 'weight') {
					const u = a.unit === 'lb' ? 'lb' : a.unit === 'kg' ? 'kg' : a.unit === 'g' ? 'g' : '';
					if (!u || (d.at && d.at > at)) return;  // the latest reading of the day wins
					d.weight = u === 'g' ? v / 1000 : v; d.unit = u === 'g' ? 'kg' : u; d.at = at;
				} else if (kind === 'fat') d.fat = v <= 1 ? round(v * 100, 1) : round(v, 1);  // Apple stores 24% as 0.24
				else if (kind === 'waist') {
					const u = a.unit === 'in' ? 'in' : a.unit === 'cm' ? 'cm' : a.unit === 'm' ? 'm' : '';
					if (u) { d.waist = u === 'm' ? round(v * 100, 1) : round(v, 1); d.waistUnit = u === 'in' ? 'in' : 'cm'; }
				}
			},
			done() {
				const entries = [];
				for (const date of Object.keys(days).sort()) {
					const d = days[date];
					if (d.weight === undefined) { fatOnly++; continue; }
					const kg = toKg(d.weight, d.unit);
					if (!(kg >= 20 && kg <= 400)) continue;
					entries.push({ date, weight: round(d.weight, 2), unit: d.unit, fat: d.fat > 2 && d.fat < 75 ? d.fat : '', waist: d.waist || '', waistUnit: d.waistUnit || 'cm', notes: '' });
				}
				return { entries, notes: { noDate: 0, future: 0, noWeight: 0, fat: 0, repeats: 0, measureOnly: fatOnly } };
			},
		};
	}

	// Google Health (and Fitbit) Takeout: JSON files of weigh-ins. Old Fitbit files give the weight
	// without a unit, so BMI and your height decide between kg and lb when they can.
	function googleCollector(today, defaultUnit, heightCm) {
		const days = {};
		let guessed = 0, votesKg = 0, votesLb = 0;
		const toIso = s => {
			s = String(s || '').trim();
			let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
			if (m) return `${m[1]}-${m[2]}-${m[3]}`;
			m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);  // Fitbit's MM/DD/YY
			if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
			return '';
		};
		return {
			json(text) {
				let data;
				try { data = JSON.parse(text); } catch (e) { return; }
				const list = Array.isArray(data) ? data : Object.values(data || {}).find(Array.isArray) || [];
				for (const x of list) {
					if (!x || typeof x !== 'object') continue;
					const date = toIso(x.date || x.dateTime || x.startTime || x.timestamp || x.sampleTime);
					if (!date || date > today) continue;
					let w = '', u = '';
					if (num(x.weightGrams) !== '') { w = num(x.weightGrams) / 1000; u = 'kg'; }
					else if (num(x.weightKg ?? x.weightKilograms) !== '') { w = num(x.weightKg ?? x.weightKilograms); u = 'kg'; }
					else if (num(x.weight) !== '') {
						w = num(x.weight);
						const bmiNow = num(x.bmi);
						if (bmiNow && heightCm) {  // which unit gives the BMI the file recorded?
							const asKg = bmi(w, heightCm), asLb = bmi(toKg(w, 'lb'), heightCm);
							Math.abs(asKg - bmiNow) < Math.abs(asLb - bmiNow) ? votesKg++ : votesLb++;
						}
						guessed++;
					} else continue;
					const time = String(x.time || '');
					const prev = days[date];
					if (prev && prev.time > time) continue;  // the latest of the day wins
					const fat = num(x.fat ?? x.bodyFatPercentage ?? x.percentage);
					days[date] = { date, weight: w, unit: u, time, fat: fat > 2 && fat < 75 ? round(fat, 1) : '' };
				}
			},
			done() {
				const fileUnit = votesKg || votesLb ? (votesKg >= votesLb ? 'kg' : 'lb') : defaultUnit;
				const entries = Object.keys(days).sort().map(date => {
					const d = days[date], u = d.unit || fileUnit;
					return { date, weight: round(d.weight, 2), unit: u, fat: d.fat, waist: '', waistUnit: 'cm', notes: '' };
				}).filter(e => { const kg = toKg(e.weight, e.unit); return kg >= 20 && kg <= 400; });
				return { entries, notes: { noDate: 0, future: 0, noWeight: 0, fat: 0, repeats: 0 }, unitNote: guessed ? (votesKg || votesLb ? `Weights read as ${fileUnit}, going by the BMI in the file.` : `The file doesn't say kg or lb, so weights are read as ${fileUnit}, your unit in Settings. If that's wrong, switch units in Settings and import again.`) : '' };
			},
		};
	}

	return { appleCollector, googleCollector, readCSV, ENTRIES, PROFILE, COLUMNS, PROFILE_COLUMNS, CM_PER_IN, num, round, fmt, toKg, fromKg, bmi, day, addDays, row, fromTable, profileRows, profileFrom, series, averages, trend, goalStats, chart };
})();
