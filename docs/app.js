(function () {
	const $ = id => document.getElementById(id);
	const STORAGE_KEY = 'weight-tracker', CONNECTION_KEY = 'weight-sheet';  // its own Sheet, apart from the workout tracker's
	const today = () => new Date().toLocaleDateString('en-CA');
	const niceDate = (d, long) => new Date(d + 'T12:00').toLocaleDateString('en-CA', { weekday: long ? 'short' : undefined, month: 'short', day: 'numeric', year: d.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric' });
	const uuid = () => crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
	const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
	const growToFit = box => { box.style.height = 'auto'; box.style.height = box.scrollHeight + 4 + 'px'; };

	// ── What's kept on this device ───────────────

	let data;
	try { data = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) {}
	data = Object.assign({ entries: {}, profile: {}, queue: [], lastSync: 0 }, data || {});
	// What's saved has a version. When its shape changes, raise DATA_VERSION and upgrade older
	// data here, one version at a time (if (data.v < 2) { …; data.v = 2; }), so nothing saved is lost.
	const DATA_VERSION = 1;
	if (!(data.v >= 1)) data.v = 1;  // saved before versions were added
	if (data.v > DATA_VERSION) console.warn('Saved by a newer version of this tool; it may not all show here.');
	data.settings = Object.assign({ unit: 'kg', heightUnit: 'cm' }, data.settings || {});
	let connection = { url: '', key: '' };
	try {
		// Both trackers used to share one connection: carry it over once, so nothing stops syncing
		if (!localStorage.getItem(CONNECTION_KEY) && localStorage.getItem('tools-sheet')) {
			localStorage.setItem(CONNECTION_KEY, localStorage.getItem('tools-sheet'));
			localStorage.removeItem('tools-sheet');
		}
		connection = Object.assign(connection, JSON.parse(localStorage.getItem(CONNECTION_KEY)));
	} catch (e) {}
	const keep = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) { say('This device is out of room, so this wasn\u2019t saved.'); } };
	const keepConnection = () => { try { localStorage.setItem(CONNECTION_KEY, JSON.stringify(connection)); } catch (e) {} };
	const queue = (op, later) => syncer.queue(op, later);  // waits for the next sync (sync.js)

	const unit = () => data.settings.unit;
	const inUserUnit = kg => Weights.fromKg(kg, unit());
	const height = () => data.profile.height || '';

	// ── Syncing with the Sheet ───────────────────

	const connected = () => syncer.connected();  // to a Sheet, or a file
	function changeToRows(op) {
		const cols = c => c.map(x => x[0]), formats = c => c.map(x => x[1]);
		if (op.type === 'save') return data.entries[op.id] && { action: 'save', table: Weights.ENTRIES, headers: cols(Weights.COLUMNS), formats: formats(Weights.COLUMNS), rows: [Weights.row(data.entries[op.id], height())] };
		if (op.type === 'delete') return { action: 'delete', table: Weights.ENTRIES, id: 'Entry ID', ids: [op.id] };
		if (op.type === 'profile') return { action: 'replace', table: Weights.PROFILE, headers: cols(Weights.PROFILE_COLUMNS), formats: formats(Weights.PROFILE_COLUMNS), rows: Weights.profileRows(Object.assign({}, data.profile, { unit: data.settings.unit, heightUnit: data.settings.heightUnit })) };
	}

	// Saving and syncing are the shared sync.js: the Sheet, or a file on this computer. This says
	// how changes become rows (changeToRows) and how what comes back is merged in (apply).
	const syncer = ToolSync({
		tool: 'weight-tracker', name: 'Weight Tracker',
		data: () => data, keep,
		conn: { get: () => connection },
		toOps: changeToRows,
		pull: () => [Weights.ENTRIES, Weights.PROFILE],
		apply(tables) {
			const fresh = Weights.fromTable(tables[Weights.ENTRIES]);
			for (const op of data.queue) {
				if (op.type === 'save' && data.entries[op.id]) fresh[op.id] = data.entries[op.id];
				if (op.type === 'delete') delete fresh[op.id];
			}
			data.entries = fresh;
			const profile = Weights.profileFrom(tables[Weights.PROFILE]);
			if (profile && !data.queue.some(op => op.type === 'profile')) {
				const { unit: weightUnit, heightUnit: heightUnit, ...rest } = profile;
				data.profile = rest;
				if (heightUnit) data.settings.heightUnit = heightUnit;
				if (weightUnit && weightUnit !== unit()) {  // another device switched units: convert what's in the box
					if (value !== '') value = Weights.round(Weights.fromKg(Weights.toKg(value, unit()), weightUnit), 1);
					data.settings.unit = weightUnit;
					$('weight').value = Weights.format(value);
					$('weight-unit').textContent = weightUnit;
				}
				if (!weightUnit || !heightUnit) { queue({ type: 'profile' }); }  // a Sheet from before these synced
			} else if (!profile) { queue({ type: 'profile' }); }
		},
		everything: () => Object.keys(data.entries).map(id => ({ type: 'save', id })).concat([{ type: 'profile' }]),
		render: () => { renderAll(); },
		shown: () => { showNudge(); },
	});
	const sync = () => syncer.run();

	const showSync = () => syncer.show();

	// ── Views ────────────────────────────────────

	const view = () => document.querySelector('[name=view]:checked').value;
	function showView() {
		for (const v of ['log', 'history', 'progress']) $('view-' + v).hidden = view() !== v;
		renderAll();
	}
	document.querySelectorAll('[name=view]').forEach(r => r.addEventListener('change', showView));

	// ── Log ──────────────────────────────────────
	// One weigh-in a day: picking a day you've logged opens it to change.

	let editing = null, value = '', edited = false;  // touched: you've changed something since it loaded
	const step = () => unit() === 'lb' ? 0.2 : 0.1;
	const latest = except => Weights.series(data.entries).filter(e => e.id !== except).pop();
	const onDate = d => Object.values(data.entries).find(e => e.date === d);
	// Messages pop up at the bottom for a few seconds, longer if there's more to read; a deletion offers Undo.
	let toastTimer;
	function say(text, undo) {
		if (!text) return;  // nothing to say: let any message finish on its own
		const toast = $('toast');
		clearTimeout(toastTimer);
		$('toast-text').textContent = text;
		$('toast-undo').hidden = !undo;
		$('toast-undo').onclick = () => { hide(); undo(); };
		// An open pop-up blocks taps outside it, so the toast goes inside the top one (or back under the page)
		const host = [...document.querySelectorAll('dialog[open]')].pop() || $('toast-home');
		if (toast.parentElement !== host) { toast.classList.remove('show'); host.append(toast); }
		requestAnimationFrame(() => requestAnimationFrame(() => toast.classList.add('show')));
		const hide = () => toast.classList.remove('show');
		toastTimer = setTimeout(hide, Math.min(8000, (undo ? 6000 : 3000) + text.length * 30));
	}

	function loadDate() {
		const date = $('date').value || today(), entry = onDate(date);
		editing = entry ? entry.id : null;
		edited = false;
		const from = entry || latest();
		value = from ? Weights.round(entry && entry.unit === unit() ? entry.weight : inUserUnit(Weights.toKg(from.weight, from.unit)), 1) : '';
		$('weight').value = Weights.format(value);
		$('body-fat').value = entry ? Weights.format(entry.fat) : '';
		$('waist').value = entry ? Weights.format(entry.waist) : '';
		if (entry && entry.waist !== '') document.querySelector(`[name=waist-unit][value=${entry.waistUnit}]`).checked = true;
		$('notes').value = entry ? entry.notes : '';
		$('more-details').open = !!(entry && (entry.fat !== '' || entry.waist !== ''));
		requestAnimationFrame(() => growToFit($('notes')));
		$('editing').hidden = !entry;
		if (entry) $('editing-name').textContent = `You weighed in on ${niceDate(date, true)}. Saving changes it.`;
		$('save').textContent = entry ? 'Save changes' : 'Save';
		$('delete').hidden = !entry;
		$('weight-unit').textContent = unit();
		showLiveSummary();
	}

	// BMI and change, as you type
	function showLiveSummary() {
		const kg = value === '' ? '' : Weights.toKg(value, unit()), prev = latest(editing);
		const bits = [];
		if (kg !== '' && height()) bits.push(`BMI ${Weights.format(Weights.bmi(kg, height()))}`);
		if (kg !== '' && !height()) bits.push('Add your height in Settings to see your BMI.');
		if (kg !== '' && prev && prev.date <= ($('date').value || today())) {
			const change = Weights.round(inUserUnit(kg) - inUserUnit(Weights.toKg(prev.weight, prev.unit)), 1);
			bits.push(change === 0 ? `Same as ${niceDate(prev.date)}` : `${change > 0 ? '+' : '−'}${Weights.format(Math.abs(change))} ${unit()} since ${niceDate(prev.date)}`);
		}
		$('live-summary').textContent = bits.join(' · ');
		renderGoalNote();
	}

	const stepWeight = sign => {
		const now = Weights.toNumber($('weight').value);
		value = now === '' ? (latest() ? Weights.round(inUserUnit(Weights.toKg(latest().weight, latest().unit)), 1) : (unit() === 'lb' ? 170 : 75)) : Math.max(0, Weights.round(now + sign * step(), 2));
		$('weight').value = Weights.format(value);
		edited = true;
		showLiveSummary();
	};
	$('weight-down').addEventListener('click', () => stepWeight(-1));
	$('weight-up').addEventListener('click', () => stepWeight(1));
	$('weight').addEventListener('input', () => { value = Weights.toNumber($('weight').value); edited = true; showLiveSummary(); });
	for (const id of ['body-fat', 'waist', 'notes']) $(id).addEventListener('input', () => { edited = true; });
	$('weight').addEventListener('focus', () => $('weight').select());
	$('date').addEventListener('change', () => { say(''); loadDate(); });
	$('notes').addEventListener('input', () => growToFit($('notes')));
	document.querySelectorAll('[name=unit]').forEach(r => r.addEventListener('change', () => {
		// Switching units converts what's in the box
		if (value !== '') value = Weights.round(Weights.fromKg(Weights.toKg(value, unit()), r.value), 1);
		// and the goal box in Settings
		const g = Weights.toNumber($('goal').value);
		if (g !== '') $('goal').value = Weights.format(Weights.round(Weights.fromKg(Weights.toKg(g, unit()), r.value), 1));
		data.settings.unit = r.value;
		queue({ type: 'profile' });
		sync();
		$('weight').value = Weights.format(value);
		$('weight-unit').textContent = $('goal-unit').textContent = unit();
		renderAll();
	}));

	$('save').addEventListener('click', () => {
		if (value === '' || value <= 0) return say('Fill in your weight first.');
		const before = editing && data.entries[editing];
		const entry = {
			id: editing || uuid(), date: $('date').value || today(), weight: value, unit: unit(),
			fat: Weights.toNumber($('body-fat').value), waist: Weights.toNumber($('waist').value), waistUnit: document.querySelector('[name=waist-unit]:checked').value,
			notes: $('notes').value.trim(), logged: before ? before.logged : new Date().toISOString(),
		};
		const same = (a, b) => ['date', 'weight', 'unit', 'fat', 'waist', 'waistUnit', 'notes'].every(k => String(a[k] ?? '') === String(b[k] ?? ''));
		if (before && same(before, entry)) { loadDate(); return; }  // nothing changed
		data.entries[entry.id] = entry;
		queue({ type: 'save', id: entry.id });
		say(before ? 'Changes saved.' : `Saved ${Weights.format(value)} ${unit()}.`);
		loadDate();
		sync();
	});
	$('delete').addEventListener('click', () => {
		const entry = data.entries[editing];
		if (!entry) return;
		delete data.entries[entry.id];
		queue({ type: 'delete', id: entry.id });
		loadDate();
		renderAll();
		sync();
		say(`Deleted your weigh-in from ${niceDate(entry.date, true)}.`, () => {
			data.entries[entry.id] = entry;
			queue({ type: 'save', id: entry.id });
			loadDate();
			renderAll();
			sync();
			say('It\u2019s back.');
		});
	});

	function renderGoalNote() {
		const g = Weights.goalStats(Weights.series(data.entries), data.profile, today());
		$('goal-note').hidden = !g;
		if (!g) return;
		$('goal-note').textContent = g.reached ? `You've reached your goal of ${Weights.format(inUserUnit(data.profile.goal))} ${unit()}.` : `${Weights.format(Math.abs(inUserUnit(g.now) - inUserUnit(data.profile.goal)))} ${unit()} to your goal of ${Weights.format(inUserUnit(data.profile.goal))} ${unit()}, going by your 7-day average.`;
	}

	// ── History ──────────────────────────────────

	let shownCount = 20;
	function renderHistory() {
		const list = Weights.series(data.entries);
		const rows = list.map((e, i) => ({ e, prev: list[i - 1] })).reverse();
		$('history').replaceChildren(...(rows.length ? rows.slice(0, shownCount).map(({ e: entry, prev }) => {
			const kg = Weights.toKg(entry.weight, entry.unit), change = prev ? Weights.round(inUserUnit(kg) - inUserUnit(prev.kg), 1) : null;
			const details = [height() && `BMI ${Weights.format(Weights.bmi(kg, height()))}`, entry.fat !== '' && `${Weights.format(entry.fat)}% body fat`, entry.waist !== '' && `${Weights.format(entry.waist)} ${entry.waistUnit} waist`].filter(Boolean).join(' · ');
			const button = el('button', { type: 'button', className: 'icon-btn', innerHTML: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>' });
			button.setAttribute('aria-label', `Edit ${niceDate(entry.date)}`);
			button.addEventListener('click', () => {
				document.querySelector('[name=view][value=log]').checked = true;
				showView();
				$('date').value = entry.date;
				say('');
				loadDate();
				scrollTo({ top: 0, behavior: 'smooth' });
			});
			return el('div', { className: 'entry' },
				el('div', {},
					el('span', { className: 'muted', textContent: niceDate(entry.date, true) }),
					el('b', { textContent: `${Weights.format(inUserUnit(kg))} ${unit()}` }, ...(change === null ? [] : [el('span', { className: 'change muted', textContent: change === 0 ? ' no change' : ` ${change > 0 ? '+' : '−'}${Weights.format(Math.abs(change))}` })])),
					...(details ? [el('span', { className: 'muted', textContent: details })] : []),
					...(entry.notes ? [el('span', { className: 'muted', textContent: entry.notes })] : [])),
				button);
		}) : [el('p', { className: 'muted', textContent: 'Nothing logged yet.' })]));
		$('more-history').hidden = rows.length <= shownCount;
	}
	$('more-history').addEventListener('click', () => { shownCount += 20; renderHistory(); });

	// ── Progress ─────────────────────────────────

	function renderProgress() {
		const weights = Weights.series(data.entries), range = document.querySelector('[name=range]:checked').value;
		if (!weights.length) {
			$('chart').replaceChildren(el('p', { className: 'muted', textContent: 'Log a weigh-in to see your progress here.' }));
			$('stats').replaceChildren();
			$('goal-stats').replaceChildren();
			return;
		}
		const end = weights[weights.length - 1].date, from = range === 'all' ? '' : Weights.addDays(end, -Number(range));
		const avg = Weights.averages(weights), list = weights.filter(e => e.date >= from), line = avg.filter(a => a.date >= from);
		const goal = data.profile.goal ? Weights.round(inUserUnit(data.profile.goal), 1) : '';
		$('chart').innerHTML = Weights.chart(list.map(e => ({ date: e.date, v: inUserUnit(e.kg) })), line.map(a => ({ date: a.date, v: inUserUnit(a.kg) })), goal, $('chart').clientWidth || 600, unit());  // only numbers and dates go in

		const suffix = ` ${unit()}`, signed = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Weights.format(Math.abs(v))}${suffix}`;
		const last = list[list.length - 1], per = Weights.trend(weights);
		const stat = (t, v, s) => el('div', {}, el('dt', { textContent: t }), el('dd', { textContent: v }), el('span', { className: 'muted', textContent: s }));
		$('stats').replaceChildren(
			stat('Latest', Weights.format(inUserUnit(last.kg)) + suffix, niceDate(last.date)),
			stat('7-day average', Weights.format(inUserUnit(line[line.length - 1].kg)) + suffix, height() ? `BMI ${Weights.format(Weights.bmi(line[line.length - 1].kg, height()))}` : 'Add your height for BMI'),
			stat('Change', signed(Weights.round(inUserUnit(last.kg) - inUserUnit(list[0].kg), 1)), list.length > 1 ? `since ${niceDate(list[0].date)}` : 'Only one weigh-in'),
			stat('Weekly trend', per === null ? 'Not enough yet' : `${signed(Weights.round(inUserUnit(per), 2))}`, per === null ? 'Needs a week or more of weigh-ins' : 'per week, last 4 weeks'),
			stat('Lowest', Weights.format(inUserUnit(Math.min(...list.map(e => e.kg)))) + suffix, niceDate(list.reduce((a, b) => b.kg < a.kg ? b : a).date)),
			stat('Highest', Weights.format(inUserUnit(Math.max(...list.map(e => e.kg)))) + suffix, niceDate(list.reduce((a, b) => b.kg > a.kg ? b : a).date)),
		);

		const goalStats = Weights.goalStats(weights, data.profile, today());
		if (!goalStats) {
			$('goal-stats').replaceChildren(el('p', { className: 'muted', textContent: 'Set a goal weight in Settings to see how you\u2019re doing.' }));
			return;
		}
		const deadline = data.profile.goalDate ? ` by ${niceDate(data.profile.goalDate)}` : '';
		$('goal-stats').replaceChildren(
			el('p', { className: 'goal-heading' }, el('b', { textContent: `Goal: ${Weights.format(inUserUnit(data.profile.goal))}${suffix}${deadline}` })),
			el('div', { className: 'meter' }, el('span', { style: `width: ${Math.round(goalStats.done * 100)}%` })),
			el('dl', { className: 'stats' },
				stat('To go', goalStats.reached ? 'Reached' : Weights.format(Math.abs(inUserUnit(goalStats.now) - inUserUnit(data.profile.goal))) + suffix, 'from your 7-day average'),
				stat('Done', `${Math.round(goalStats.done * 100)}%`, `of the way from ${Weights.format(inUserUnit(goalStats.start))}${suffix}`),
				stat('At this rate', goalStats.reached ? 'You\u2019re there' : goalStats.eta ? niceDate(goalStats.eta) : 'No date yet', goalStats.reached ? '' : goalStats.eta ? 'when you\u2019d reach it' : 'trend isn\u2019t heading there'),
				...(goalStats.needed === null ? [] : [stat('Needed', `${signed(Weights.round(inUserUnit(goalStats.needed), 2))}`, `per week to make ${niceDate(data.profile.goalDate)}`)]),
			));
	}
	document.querySelectorAll('[name=range]').forEach(r => r.addEventListener('change', renderProgress));

	// Beside the form on a computer: the last month at a glance
	function renderLately() {
		const weights = Weights.series(data.entries);
		$('recent-weights').hidden = !weights.length;
		if (!weights.length) return;
		const end = weights[weights.length - 1].date, from = Weights.addDays(end, -30);
		const avg = Weights.averages(weights), list = weights.filter(e => e.date >= from), line = avg.filter(a => a.date >= from);
		const goal = data.profile.goal ? Weights.round(inUserUnit(data.profile.goal), 1) : '';
		$('side-chart').innerHTML = Weights.chart(list.map(e => ({ date: e.date, v: inUserUnit(e.kg) })), line.map(a => ({ date: a.date, v: inUserUnit(a.kg) })), goal, $('side-chart').clientWidth || 320, unit());  // only numbers and dates go in
		const suffix = ` ${unit()}`, signed = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Weights.format(Math.abs(v))}${suffix}`;
		const last = weights[weights.length - 1], per = Weights.trend(weights);
		const stat = (t, v, s) => el('div', {}, el('dt', { textContent: t }), el('dd', { textContent: v }), el('span', { className: 'muted', textContent: s }));
		$('side-stats').replaceChildren(
			stat('Latest', Weights.format(inUserUnit(last.kg)) + suffix, niceDate(last.date)),
			stat('Weekly trend', per === null ? 'Not enough yet' : signed(Weights.round(inUserUnit(per), 2)), per === null ? 'Needs a week or more' : 'per week'),
		);
		const g = Weights.goalStats(weights, data.profile, today());
		$('side-goal').replaceChildren(...(g ? [
			el('p', { className: 'goal-heading' }, el('b', { textContent: `Goal: ${Weights.format(inUserUnit(data.profile.goal))}${suffix}` }), el('span', { className: 'muted', textContent: g.reached ? ' · reached' : ` · ${Weights.format(Math.abs(inUserUnit(g.now) - inUserUnit(data.profile.goal)))}${suffix} to go` })),
			el('div', { className: 'meter' }, el('span', { style: `width: ${Math.round(g.done * 100)}%` })),
		] : []));
	}
	let resized;
	addEventListener('resize', () => { clearTimeout(resized); resized = setTimeout(() => { if (view() === 'progress') renderProgress(); if (view() === 'log') renderLately(); }, 150); });

	// ── A bubble above Settings until a Sheet is connected ──

	// Closing it hides it until the page is opened again
	let nudgeClosed = false;
	function showNudge() {
		$('nudge').hidden = connected() || nudgeClosed;
	}
	$('nudge-close').addEventListener('click', () => {
		nudgeClosed = true;
		$('nudge').hidden = true;
	});
	$('nudge-settings').addEventListener('click', () => $('open-settings').click());

	// ── Pop-ups ──────────────────────────────────


	// Opening a pop-up focuses the pop-up itself, so Done isn't highlighted
	const showModal = HTMLDialogElement.prototype.showModal;
	HTMLDialogElement.prototype.showModal = function () {
		showModal.call(this);
		this.tabIndex = -1;
		this.focus({ preventScroll: true });
	};

	// iPhone: keep pop-ups above the keyboard, and their header (with Done) in view
	(function () {
		const viewport = window.visualViewport;
		if (viewport) {
			// With the keyboard up, Safari shifts the page; an open pop-up is placed in what's actually
			// on screen, above the keyboard, so the box you're typing in stays visible
			const fitDialogs = () => {
				document.documentElement.style.setProperty('--vh', viewport.height + 'px');
				const keyboard = viewport.height < innerHeight - 80;
				document.querySelectorAll('dialog[open]').forEach(d => {
					if (keyboard) Object.assign(d.style, { top: viewport.offsetTop + 8 + 'px', bottom: 'auto', margin: '0 auto', maxHeight: viewport.height - 16 + 'px' });
					else Object.assign(d.style, { top: '', bottom: '', margin: '', maxHeight: '' });
					const f = d.querySelector(':focus');
					if (keyboard && f && f.matches('input, textarea, select')) { d.scrollTop = 0; f.scrollIntoView({ block: 'nearest' }); }
				});
			};
			viewport.addEventListener('resize', fitDialogs);
			viewport.addEventListener('scroll', fitDialogs);
			fitDialogs();
		}
		document.querySelectorAll('dialog').forEach(d => {
			d.addEventListener('scroll', () => { if (d.scrollTop) d.scrollTop = 0; });
			d.addEventListener('focusin', e => {
				const body = d.querySelector('.dialog-body');
				if (body && body.contains(e.target)) setTimeout(() => { d.scrollTop = 0; e.target.scrollIntoView({ block: 'nearest' }); }, 300);
			});
		});
	})();

	document.querySelectorAll('dialog').forEach(d => {
		d.querySelector('[data-close]').addEventListener('click', () => d.close());
		d.addEventListener('click', e => { if (e.target === d) d.close(); });
	});
	$('open-guide').addEventListener('click', () => $('guide').showModal());

	function showHeight() {
		const cm = height(), imperial = data.settings.heightUnit === 'ft';
		document.querySelector(`[name=height-unit][value=${data.settings.heightUnit}]`).checked = true;
		$('height-cm-box').hidden = imperial;
		$('height-ft-box').hidden = !imperial;
		$('height-cm').value = cm ? Weights.format(cm, 0) : '';
		const inches = cm ? Math.round(cm / Weights.CM_PER_IN) : '';
		$('height-ft').value = inches === '' ? '' : Math.floor(inches / 12);
		$('height-in').value = inches === '' ? '' : inches % 12;
	}

	$('open-settings').addEventListener('click', () => {
		fillConnection();
		document.querySelector(`[name=unit][value=${unit()}]`).checked = true;
		showHeight();
		fillGoal();
		editingHeight = editingGoal = false;
		showLocks();
		$('goal-status').textContent = $('height-status').textContent = '';
		$('settings').showModal();
	});

	// ── The Sheet connection ─────────────────────
	// Once connected, the address and key are locked until you tap Edit.

	let editingSheet = false;
	function showConnection(message) {
		const connected = syncer.sheetOn(), locked = connected && !editingSheet;  // the Sheet itself, whichever place is chosen
		for (const id of ['sheet-url', 'sheet-key']) { $(id).readOnly = locked; $(id).classList.toggle('locked', locked); }
		$('connect').disabled = locked;
		$('edit-sheet').disabled = !connected;
		$('edit-sheet').textContent = editingSheet ? 'Cancel' : 'Edit';
		$('disconnect').hidden = !(connected && editingSheet);
		$('sheet-state').className = 'sheet-state' + (connected ? ' on' : '') + (connected && syncer.problem && syncer.problem !== 'offline' ? ' trouble' : '');
		$('sheet-state-text').textContent = !connected ? 'Not connected' : syncer.problem === 'key' ? 'Key not accepted' : syncer.problem && syncer.problem !== 'offline' ? 'Connected, but not syncing' : syncer.problem === 'offline' ? 'Connected, offline for now' : 'Sync is on';
		$('connect-status').textContent = message !== undefined ? message : connected ? $('sync-status').textContent : 'Paste in the address and key from setting up sync, then tap Save. The Guide shows how.';
	}
	function fillConnection() {
		const c = connection;
		$('sheet-url').value = c.url;
		$('sheet-key').value = c.key;
		editingSheet = false;
		showConnection();
	}
	// The Guide link in Settings opens the Guide at the Sheet setup
	document.querySelectorAll('[data-open-guide]').forEach(b => b.addEventListener('click', () => {
		$('settings').close();
		$('guide').showModal();
		const at = $(b.dataset.openGuide || 'guide-setup');
		if (at) at.scrollIntoView({ block: 'start' });
	}));
	$('edit-sheet').addEventListener('click', () => {
		if (editingSheet) return fillConnection();  // Cancel puts back what was there
		editingSheet = true;
		showConnection('Change the address or key, then tap Save.');
		$('sheet-url').focus();
	});
	$('connect').addEventListener('click', async () => {
		const url = $('sheet-url').value.trim(), key = $('sheet-key').value.trim();
		if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
			showConnection('That address doesn\u2019t look right. It starts with https://script.google.com/macros/s/ and ends with /exec.');
			return;
		}
		if (!key) { showConnection('Paste in the key too.'); return; }
		showConnection('Checking the Sheet…');
		if (!(await syncer.checkSheet(url, key))) return showConnection('Not connected. Nothing was changed in that Sheet.');  // another tracker's Sheet, and you said no
		connection = { url, key };
		keepConnection();
		editingSheet = false;
		showConnection('Connecting…');
		await sync();
		showConnection(syncer.problem ? $('sync-status').textContent : 'Connected. Your weigh-ins are syncing.');
	});
	$('disconnect').addEventListener('click', () => {
		connection = { url: '', key: '' };
		keepConnection();
		syncer.problem = '';
		fillConnection();
		showConnection('Sync is off on this device. Your weigh-ins stay here, and in what was already synced.');
		showSync();
	});

	function setProfile(changes) {
		Object.assign(data.profile, changes);
		queue({ type: 'profile' });
		renderAll();
		sync();
	}
	document.querySelectorAll('[name=height-unit]').forEach(r => r.addEventListener('change', () => { data.settings.heightUnit = r.value; queue({ type: 'profile' }); sync(); showHeight(); }));
	// Height and goal: once saved, locked until you tap Edit (like the Sheet connection)
	let editingHeight = false, editingGoal = false;
	function lockBoxes(ids, locked) {
		for (const id of ids) { $(id).readOnly = locked; $(id).classList.toggle('locked', locked); }
	}
	function showLocks() {
		const hasHeight = !!data.profile.height, hasGoal = !!data.profile.goal;
		lockBoxes(['height-cm', 'height-ft', 'height-in'], hasHeight && !editingHeight);
		$('save-height').disabled = hasHeight && !editingHeight;
		$('edit-height').disabled = !hasHeight;
		$('edit-height').textContent = editingHeight ? 'Cancel' : 'Edit';
		lockBoxes(['goal', 'goal-date'], hasGoal && !editingGoal);
		$('save-goal').disabled = hasGoal && !editingGoal;
		$('edit-goal').disabled = !hasGoal;
		$('edit-goal').textContent = editingGoal ? 'Cancel' : 'Edit';
		$('clear-goal').hidden = !(hasGoal && editingGoal);
	}
	function fillGoal() {
		$('goal').value = data.profile.goal ? Weights.format(inUserUnit(data.profile.goal)) : '';
		$('goal-unit').textContent = unit();
		$('goal-date').value = data.profile.goalDate || '';
	}
	// Saving shouldn't depend on drawing: if anything goes wrong redrawing, the save still counts
	function saveProfile(changes) {
		try { setProfile(changes); } catch (e) { console.error(e); queue({ type: 'profile' }); sync(); }
	}

	$('save-height').addEventListener('click', () => {
		let cm;
		if (data.settings.heightUnit === 'ft') {
			const ft = Weights.toNumber($('height-ft').value) || 0, inch = Weights.toNumber($('height-in').value) || 0;
			cm = Weights.round((ft * 12 + inch) * Weights.CM_PER_IN, 1);
		} else cm = Weights.toNumber($('height-cm').value);
		if (!(cm > 50 && cm < 260)) { $('height-status').textContent = 'That height doesn\u2019t look right. Check it and try again.'; return; }
		editingHeight = false;
		saveProfile({ height: cm });
		showHeight();
		showLocks();
		$('height-status').textContent = 'Height saved.';
	});
	$('edit-height').addEventListener('click', () => {
		editingHeight = !editingHeight;
		if (!editingHeight) showHeight();  // Cancel puts back what was saved
		showLocks();
		$('height-status').textContent = '';
		if (editingHeight) $(data.settings.heightUnit === 'ft' ? 'height-ft' : 'height-cm').focus();
	});
	$('save-goal').addEventListener('click', () => {
		const v = Weights.toNumber($('goal').value), d = $('goal-date').value;
		if (!(v > 0)) { $('goal-status').textContent = 'Fill in a goal weight first.'; return; }
		if (d && d <= today()) { $('goal-status').textContent = 'Pick a date in the future, or leave it blank.'; return; }
		const kg = Weights.round(Weights.toKg(v, unit()), 2), changed = !data.profile.goal || Math.abs(kg - data.profile.goal) > 0.01;
		editingGoal = false;
		saveProfile({ goal: kg, goalDate: d, goalSince: changed ? today() : data.profile.goalSince || today() });
		showLocks();
		$('goal-status').textContent = 'Goal saved.';
	});
	$('edit-goal').addEventListener('click', () => {
		editingGoal = !editingGoal;
		if (!editingGoal) fillGoal();
		showLocks();
		$('goal-status').textContent = '';
		if (editingGoal) $('goal').focus();
	});
	$('clear-goal').addEventListener('click', () => {
		editingGoal = false;
		saveProfile({ goal: '', goalDate: '', goalSince: '' });
		fillGoal();
		showLocks();
		$('goal-status').textContent = 'Goal cleared.';
	});

	$('copy-script').addEventListener('click', async () => {
		const button = $('copy-script');
		try {
			const text = fetch('/assets/js/projects/2026-12b/sheet-script.gs').then(r => { if (!r.ok) throw new Error(); return r.text(); });
			if (window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(t => new Blob([t], { type: 'text/plain' })) })]);
			else await navigator.clipboard.writeText(await text);
			button.textContent = 'Copied';
		} catch (e) {
			button.textContent = 'Couldn\u2019t copy';
			open('/assets/js/projects/2026-12b/sheet-script.gs', '_blank', 'noopener');
		}
		setTimeout(() => { button.textContent = 'Copy the script'; }, 2000);
	});

	$('export').addEventListener('click', () => {
		const cell = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
		const lines = [Weights.COLUMNS.map(c => c[0])].concat(Weights.series(data.entries).map(e => Weights.row(e, height())));
		const link = el('a', { href: URL.createObjectURL(new Blob([lines.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })), download: `weight-${today()}.csv` });
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 60000);
	});

	// ── Importing ────────────────────────────────
	// Pick a CSV in Settings, or drop one anywhere on the page.

	let pending = null;
	let reading = false;
	async function importFile(file) {
		if (!file || reading) return;
		const name = file.name.toLowerCase();
		let found, from = file.name;
		reading = true;
		try {
			if (name.endsWith('.zip')) [found, from] = await fromZip(file);
			else if (name.endsWith('.xml')) { found = await fromApple(file.stream(), file.size); from = 'your Apple Health export'; }
			else if (name.endsWith('.json')) { const g = Weights.googleCollector(today(), unit(), height()); g.json(await file.text()); found = g.done(); }
			else if (/\.(csv|txt|tsv)$/.test(name) || /csv|text/.test(file.type)) {
				if (file.size > 20e6) throw new Error('That file is too big to import.');
				found = Weights.readCSV(await file.text(), today(), unit());
			} else throw new Error('That isn\u2019t a file I can import. Try a CSV, or an Apple Health or Google Health export.');
		} catch (e) {
			reading = false;
			return showImport(e.message && !/^(TypeError|RangeError)/.test(e.name) ? e.message : 'Couldn\u2019t read that file.');
		}
		reading = false;
		if (found.error) return showImport(found.error);
		if (!found.entries.length) return showImport('Nothing to import. ' + (skipped(found.notes) || 'No weigh-ins were in that file.'));
		const overlap = found.entries.filter(e => onDate(e.date)).length;
		pending = found;
		const n = found.entries.length, them = n === 1 ? '1 weigh-in' : `${n.toLocaleString('en-CA')} weigh-ins`;
		const span = n > 1 ? `, from ${niceDate(found.entries[0].date)} to ${niceDate(found.entries[n - 1].date)}` : '';
		showImport(`Found ${them} in ${from}${span}.` + (overlap ? ` ${overlap === 1 ? '1 is for a day' : `${overlap.toLocaleString('en-CA')} are for days`} you've already logged.` : ''), [found.unitNote, skipped(found.notes)].filter(Boolean).join(' '), overlap);
	}

	// Apple's export.xml can be over a gigabyte, so it's read a piece at a time, line by line
	async function fromApple(stream, size) {
		const apple = Weights.appleCollector(today());
		let seen = 0, inUserUnit = 0, rest = '';
		const counted = stream.pipeThrough(new TransformStream({ transform(chunk, c) { seen += chunk.byteLength; c.enqueue(chunk); } }));
		const reader = counted.pipeThrough(new TextDecoderStream()).getReader();
		showImport('Reading your Apple Health export…');
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			const lines = (rest + value).split('\n');
			rest = lines.pop();
			for (const line of lines) apple.line(line);
			const pct = Math.floor(seen / size * 100);
			if (pct >= inUserUnit + 5) { inUserUnit = pct; $('import-text').textContent = `Reading your Apple Health export… ${Math.min(pct, 99)}%`; }
		}
		apple.line(rest);
		return apple.done();
	}

	// A zip, read straight from the file: Apple's export.zip, or a Google Takeout zip
	async function fromZip(file) {
		const entries = await zipList(file);
		const apple = entries.find(e => /(^|\/)export\.xml$/i.test(e.name));
		if (apple) return [await fromApple(await zipStream(file, apple), apple.size || apple.packed), 'your Apple Health export'];
		const jsons = entries.filter(e => /weight[^/]*\.json$/i.test(e.name) || /(body|weight)[^/]*\/[^/]*\.json$/i.test(e.name));
		if (!jsons.length) throw new Error('That zip has no Apple Health or Google Health weigh-ins in it. If Google Takeout split your export into several zips, try the others.');
		showImport('Reading your Google Health export…');
		const g = Weights.googleCollector(today(), unit(), height());
		for (const e of jsons) g.json(await new Response(await zipStream(file, e)).text());
		return [g.done(), 'your Google Health export'];
	}

	// The zip's table of contents, from the end of the file (with ZIP64 for big exports)
	async function zipList(file) {
		const bytes = async (from, to) => new DataView(await file.slice(from, to).arrayBuffer());
		const tailFrom = Math.max(0, file.size - 65557), tail = await bytes(tailFrom, file.size);
		let at = -1;
		for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { at = i; break; }
		if (at < 0) throw new Error('That zip file looks damaged.');
		let shownCount = tail.getUint16(at + 10, true), dirSize = tail.getUint32(at + 12, true), dirAt = tail.getUint32(at + 16, true);
		if (dirAt === 0xffffffff || shownCount === 0xffff) {
			const loc = at - 20;
			if (loc >= 0 && tail.getUint32(loc, true) === 0x07064b50) {
				const z = await bytes(Number(tail.getBigUint64(loc + 8, true)), Number(tail.getBigUint64(loc + 8, true)) + 56);
				shownCount = Number(z.getBigUint64(32, true)); dirSize = Number(z.getBigUint64(40, true)); dirAt = Number(z.getBigUint64(48, true));
			}
		}
		const dir = await bytes(dirAt, dirAt + dirSize), files = [], text = new TextDecoder();
		for (let p = 0, i = 0; i < shownCount && p + 46 <= dir.byteLength; i++) {
			if (dir.getUint32(p, true) !== 0x02014b50) break;
			const method = dir.getUint16(p + 10, true), nameLen = dir.getUint16(p + 28, true), extraLen = dir.getUint16(p + 30, true), noteLen = dir.getUint16(p + 32, true);
			let packed = dir.getUint32(p + 20, true), size = dir.getUint32(p + 24, true), local = dir.getUint32(p + 42, true);
			const name = text.decode(new Uint8Array(dir.buffer, dir.byteOffset + p + 46, nameLen));
			for (let x = p + 46 + nameLen; x < p + 46 + nameLen + extraLen; ) {  // ZIP64 sizes, for files over 4 GB
				const id = dir.getUint16(x, true), len = dir.getUint16(x + 2, true);
				if (id === 1) {
					let y = x + 4;
					if (size === 0xffffffff) { size = Number(dir.getBigUint64(y, true)); y += 8; }
					if (packed === 0xffffffff) { packed = Number(dir.getBigUint64(y, true)); y += 8; }
					if (local === 0xffffffff) { local = Number(dir.getBigUint64(y, true)); }
				}
				x += 4 + len;
			}
			files.push({ name, method, packed, size, local });
			p += 46 + nameLen + extraLen + noteLen;
		}
		return files;
	}
	async function zipStream(file, e) {
		const head = new DataView(await file.slice(e.local, e.local + 30).arrayBuffer());
		const start = e.local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
		const raw = file.slice(start, start + e.packed).stream();
		if (e.method === 0) return raw;
		if (e.method !== 8 || !window.DecompressionStream) throw new Error('This browser can\u2019t open that zip. Unzip it first and choose the file inside.');
		return raw.pipeThrough(new DecompressionStream('deflate-raw'));
	}

	function skipped(counts) {
		const bits = [];
		if (counts.noDate) bits.push(`${counts.noDate} without a date I could read`);
		if (counts.noWeight) bits.push(`${counts.noWeight} without a weight I could read`);
		if (counts.future) bits.push(`${counts.future} dated in the future`);
		const out = [];
		if (bits.length) out.push(`Skipping ${bits.join(', ')}.`);
		if (counts.measureOnly) out.push(`${counts.measureOnly} ${counts.measureOnly === 1 ? 'day had' : 'days had'} body fat or waist but no weight, so ${counts.measureOnly === 1 ? 'it\u2019s' : 'they\u2019re'} left out.`);
		if (counts.repeats) out.push(`${counts.repeats} ${counts.repeats === 1 ? 'day was' : 'days were'} in the file more than once, so the last one is used.`);
		if (counts.fat) out.push(`${counts.fat} body fat ${counts.fat === 1 ? 'figure didn\u2019t' : 'figures didn\u2019t'} look like a percentage, so ${counts.fat === 1 ? 'it\u2019s' : 'they\u2019re'} left off.`);
		return out.join(' ');
	}

	// overlap: undefined for a message only, 0 to just import, more to ask what to do with days you've logged
	function showImport(text, more, overlap) {
		$('import-text').textContent = text;
		$('import-more').textContent = more || '';
		$('import-go').hidden = overlap === undefined;
		$('import-go').textContent = overlap ? 'Replace' : 'Import';
		$('import-skip').hidden = !overlap;
		$('import-cancel').textContent = overlap === undefined ? 'Done' : 'Cancel';
		if (overlap === undefined) pending = null;
		if (!$('import-dialog').open) $('import-dialog').showModal();
	}

	function runImport(replace) {
		if (!pending) return;
		const now = new Date().toISOString();
		let added = 0, replaced = 0, kept = 0;
		for (const e of pending.entries) {
			const old = onDate(e.date);
			if (old && !replace) { kept++; continue; }
			const entry = Object.assign({ id: old ? old.id : uuid(), logged: old ? old.logged : now }, e);
			data.entries[entry.id] = entry;
			queue({ type: 'save', id: entry.id }, true);
			old ? replaced++ : added++;
		}
		pending = null;
		keep();
		const bits = [`Imported ${(added + replaced).toLocaleString('en-CA')} ${added + replaced === 1 ? 'weigh-in' : 'weigh-ins'}.`];
		if (replaced) bits.push(`${replaced.toLocaleString('en-CA')} replaced what you'd logged.`);
		if (kept) bits.push(`Kept what you'd already logged for ${kept.toLocaleString('en-CA')} ${kept === 1 ? 'day' : 'days'}.`);
		showImport(bits.join(' '), connected() ? 'They\u2019re syncing now.' : 'They\u2019re on this device. Turn on sync in Settings to have them on your other devices too.');
		edited = false;
		renderAll();
		sync();
	}
	$('import-go').addEventListener('click', () => runImport(true));
	$('import-skip').addEventListener('click', () => runImport(false));
	$('import-cancel').addEventListener('click', () => { pending = null; $('import-dialog').close(); });
	$('import-pick').addEventListener('click', () => $('import-file').click());
	$('import-file').addEventListener('change', () => { importFile($('import-file').files[0]); $('import-file').value = ''; });

	// Dropping a file anywhere on the page
	let drags = 0;
	const hasFile = e => [...(e.dataTransfer && e.dataTransfer.types || [])].includes('Files');
	addEventListener('dragenter', e => {
		if (!hasFile(e)) return;
		e.preventDefault();
		drags++;
		document.querySelectorAll('dialog[open]').forEach(d => d.close());  // pop-ups would cover the drop area
		$('drop-zone').hidden = false;
	});
	addEventListener('dragover', e => { if (hasFile(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
	addEventListener('dragleave', e => { if (!hasFile(e)) return; if (--drags <= 0) { drags = 0; $('drop-zone').hidden = true; } });
	addEventListener('drop', e => {
		if (!hasFile(e)) return;
		e.preventDefault();
		drags = 0;
		$('drop-zone').hidden = true;
		$('settings').close();
		importFile(e.dataTransfer.files[0]);
	});

	// ── Starting up ──────────────────────────────

	function renderAll() {
		if (view() === 'log') { if (edited) showLiveSummary(); else loadDate(); renderLately(); }  // never wipe what you're typing
		if (view() === 'history') renderHistory();
		if (view() === 'progress') renderProgress();
	}

	$('date').value = today();
	loadDate();
	renderLately();
	showSync();
	sync();
	addEventListener('online', sync);
	document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - data.lastSync > 60000) sync(); });
})();
