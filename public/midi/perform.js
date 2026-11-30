/**
 * vjPerform — the Perform page of the TD rig, for the browser (window.vjPerform).
 *
 * State midiRouter reads: pattern (active mapping bank), learnBank, bankLock,
 * pickup, latch. Rig controls ("rig" targets, all MIDI-learnable from panel M):
 *
 *   moveUp / moveDown   move the last effect driven from the controller one place
 *                       in the global pass order (disabled effects included);
 *                       only an enabled effect moves
 *   latch               keys flip instead of hold (learn the S-1 HOLD button to it)
 *   presetSave          held: preset keys store instead of recall (and an S-1
 *                       pattern change stores that pattern's look)
 *   preset1…7           recall / store a look
 *   bankLock, pickup    see midiRouter
 *   lookSave, lookClear, lookFollow, lookScenes   looks per S-1 pattern
 *   audioDepth          0–1, how much the sound moves its linked params (audioLinks)
 *   lfoDepth            0–1, how much the LFOs move their params (lfo/lfos.js)
 *
 * A "look" = pass order + which effects are on + the scene. Param values are
 * left alone: the knobs stay in charge of those.
 *
 * Stored in localStorage "vjPerform" (settings, presets, looks).
 */
(function () {
	const STORAGE_KEY = "vjPerform";
	const N_PRESETS = 7;

	const getters = {};
	const g = (name) => {
		try {
			// eslint-disable-next-line no-new-func
			getters[name] ||= Function(`return typeof ${name} !== "undefined" ? ${name} : undefined`);
			return getters[name]() ?? window[name];
		} catch (_) {
			return window[name];
		}
	};
	const fxEngine = () => g("shaderEffects");
	const fxPanel = () => g("shaderEffectsPanel");

	const SETTINGS = ["learnBank", "bankLock", "pickup", "latch", "lookFollow", "lookScenes", "audioDepth", "lfoDepth"];
	const state = {
		pattern: 1, // active mapping bank
		s1Pattern: 1, // the S-1's pattern (Bank lock freezes `pattern`, not this)
		patternKnown: false, // no Program Change seen yet this session
		learnBank: "pattern", // "pattern" | "global"
		bankLock: false,
		pickup: true,
		latch: false,
		presetSave: false,
		lookFollow: true,
		lookScenes: true,
		audioDepth: 1,
		lfoDepth: 1,
		lastTouched: null,
		presetLast: 0,
	};
	let presets = {};
	let looks = {};
	const status = {pickup: "", look: ""};
	const listeners = new Set();

	function notify() {
		for (const fn of listeners) {
			try {
				fn();
			} catch (err) {
				console.warn("[vjPerform] listener error:", err);
			}
		}
	}

	function load() {
		try {
			const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
			if (!saved) return;
			for (const k of SETTINGS) if (saved.settings && k in saved.settings) state[k] = saved.settings[k];
			presets = saved.presets || {};
			looks = saved.looks || {};
		} catch (err) {
			console.warn("[vjPerform] failed to load:", err);
		}
	}

	function save() {
		try {
			const settings = Object.fromEntries(SETTINGS.map((k) => [k, state[k]]));
			localStorage.setItem(STORAGE_KEY, JSON.stringify({settings, presets, looks}));
		} catch (err) {
			console.warn("[vjPerform] failed to persist:", err);
		}
	}

	// a knob on Audio depth sends dozens of values a second: write storage once it settles
	let saveTimer = null;
	function saveSoon() {
		clearTimeout(saveTimer);
		saveTimer = setTimeout(save, 300);
	}

	function set(key, value) {
		if (state[key] === value) return;
		state[key] = value;
		if (SETTINGS.includes(key)) saveSoon();
		notify();
	}

	function setStatus(key, text) {
		if (status[key] === text) return;
		status[key] = text;
		notify();
	}

	// ── effect stack ──
	const order = () => Object.keys(fxEngine()?.effectsConfig || {});

	function saveFx() {
		const panel = fxPanel();
		if (typeof panel?._scheduleSave === "function") panel._scheduleSave();
		else fxEngine()?.savePersistedPanelConfig?.();
	}

	/** Reorder the render stack and panel E's drawers (keeps open drawers open). */
	function applyOrder(names) {
		const se = fxEngine();
		if (!se?.reorderEffects) return;
		const before = order().join(" ");
		se.reorderEffects(names);
		if (order().join(" ") === before) return;
		const panel = fxPanel();
		if (typeof panel?._rebuildDrawers === "function" && panel.listEl) {
			const open = panel._openDrawerNames?.() || new Set();
			panel._rebuildDrawers();
			panel._restoreOpenDrawers?.(open);
		}
		saveFx();
	}

	function setEnabled(name, on) {
		const se = fxEngine();
		const cfg = se?.effectsConfig?.[name];
		if (!cfg || !!cfg.enabled === !!on) return;
		se.setEffectEnabled(name, !!on);
		saveFx();
	}

	/** Perform ▸ Move ↑/↓: the last effect driven from the controller, one place. */
	function moveSelected(step) {
		const name = state.lastTouched;
		const cfg = fxEngine()?.effectsConfig?.[name];
		if (!cfg?.enabled) return false; // only an enabled effect moves
		const list = order();
		const i = list.indexOf(name);
		const j = i + step;
		if (i < 0 || j < 0 || j >= list.length) return false;
		list.splice(i, 1);
		list.splice(j, 0, name);
		applyOrder(list);
		notify();
		return true;
	}

	// ── looks ──
	function capture() {
		const cfg = fxEngine()?.effectsConfig || {};
		return {
			order: Object.keys(cfg),
			enabled: Object.keys(cfg).filter((n) => cfg[n]?.enabled),
			scene: window.sceneHost?.currentId || null,
		};
	}

	function recall(look) {
		if (!look) return;
		applyOrder(look.order || []);
		const on = new Set(look.enabled || []);
		for (const name of order()) setEnabled(name, on.has(name));
		const host = window.sceneHost;
		const known = (host?.manifest || host?.list?.() || []).some((d) => d.id === look.scene);
		if (state.lookScenes && look.scene && known && host.currentId !== look.scene) host.switchTo(look.scene);
	}

	function preset(n) {
		if (state.presetSave) {
			presets[n] = capture();
			save();
		} else if (presets[n]) {
			recall(presets[n]);
			state.presetLast = n;
		}
		notify();
	}

	function lookSave(n = state.s1Pattern) {
		looks[n] = capture();
		save();
		setStatus("look", `pattern ${n}: look saved`);
	}

	function lookClear(n = state.s1Pattern) {
		delete looks[n];
		save();
		setStatus("look", `pattern ${n}: look cleared`);
	}

	/**
	 * S-1 pattern change (midiRouter, Program Change ch 16). Moves the mapping bank
	 * unless Bank lock; recalls / stores the pattern's look. True when the look changed.
	 */
	function onPattern(n) {
		n = Math.min(64, Math.max(1, Math.round(n)));
		state.s1Pattern = n;
		state.patternKnown = true;
		if (!state.bankLock) state.pattern = n;
		let recalled = false;
		if (state.presetSave) {
			lookSave(n);
		} else if (state.lookFollow && looks[n]) {
			recall(looks[n]);
			recalled = true;
			setStatus("look", `pattern ${n}: look recalled`);
		} else {
			setStatus("look", state.lookFollow ? `pattern ${n}: no look` : "follow off");
		}
		notify();
		return recalled;
	}

	// ── rig controls (MIDI-learnable targets) ──
	const CONTROLS = [
		{param: "moveUp", label: "Move selected ↑ (earlier)", kind: "pulse", fire: () => moveSelected(-1)},
		{param: "moveDown", label: "Move selected ↓ (later)", kind: "pulse", fire: () => moveSelected(1)},
		{param: "latch", label: "Latch (keys toggle instead of hold)", kind: "toggle"},
		{param: "presetSave", label: "Save (hold + preset key / pattern change)", kind: "toggle"},
		...Array.from({length: N_PRESETS}, (_, i) => ({param: `preset${i + 1}`, label: `Preset ${i + 1}`, kind: "pulse", fire: () => preset(i + 1)})),
		{param: "bankLock", label: "Bank lock (mappings ignore pattern changes)", kind: "toggle"},
		{param: "pickup", label: "Knob pickup (no jumps)", kind: "toggle"},
		{param: "lookSave", label: "Save look → current pattern", kind: "pulse", fire: () => lookSave()},
		{param: "lookClear", label: "Clear look (current pattern)", kind: "pulse", fire: () => lookClear()},
		{param: "lookFollow", label: "Looks follow S-1 pattern", kind: "toggle"},
		{param: "lookScenes", label: "Looks include the scene", kind: "toggle"},
		{param: "audioDepth", label: "Audio depth (how much sound moves its params)", kind: "value"},
		{param: "lfoDepth", label: "LFO depth (how much the LFOs move their params)", kind: "value"},
	];

	/** midiRouter target descriptor for {type: "rig", param}. */
	function describe(param) {
		const c = CONTROLS.find((x) => x.param === param);
		if (!c) return null;
		if (c.kind === "pulse") return {visible: true, pulse: true, fire: c.fire};
		if (c.kind === "value") return {visible: true, get: () => state[param], set: (v) => set(param, Math.min(1, Math.max(0, Number(v) || 0)))};
		return {visible: true, toggle: true, get: () => !!state[param], set: (v) => set(param, !!v)};
	}

	load();

	window.vjPerform = {
		N_PRESETS,
		CONTROLS,
		state,
		status,
		get presets() {
			return presets;
		},
		get looks() {
			return looks;
		},
		set,
		setStatus,
		describe,
		onPattern,
		/** midiRouter: an fx param / on-off was driven from the controller */
		touched(effect) {
			if (state.lastTouched === effect) return;
			state.lastTouched = effect;
			notify();
		},
		moveSelected,
		preset,
		capture,
		recall,
		lookSave,
		lookClear,
		/** mapping rows of the current bank (patterns) — for "Unmap all (current pattern)" */
		unmapCurrentPattern() {
			const bank = String(state.pattern);
			return window.midiRouter?.remove((b) => window.midiRouter.bankOf(b) === bank) || 0;
		},
		onChange(fn) {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
	};
})();
