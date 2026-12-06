/**
 * midiRouter — the one MIDI binding table of the rig (port of TouchDesigner's
 * midi/cc_map + midi_exec).
 *
 * Every binding is one row:
 *   {chan, kind: "cc"|"note"|"pressure", num, target, bank, range?, live?, smooth?, mode?, origin}
 *   pressure  aftertouch: poly (0xA0, num = note) or channel (0xD0, num = 128).
 *             Continuous like a knob, without pickup (it always starts from 0).
 *             A learn that accepts "cc" also accepts it.
 *   target  {type: "fx", effect, param, index?}   shader effect param ("enabled" = on/off)
 *           {type: "scene", scene, param}          scene param, only while that scene is on screen
 *           {type: "rig", param}                   Perform control (vjPerform: move, presets, looks…)
 *           {type: "lfo", lfo, param}              an LFO's rate / on-off (lfo/lfos.js describe())
 *   bank    "global" or an S-1 pattern number "1".."64"
 *   origin  "s1" (panel M knob), "note" (panel M / panel E key), "learn"
 *
 * Rules (same as the TD rig):
 *   knob    0–127 across the range. Knob pickup (vjPerform.pickup): a knob only
 *           takes over once it crosses the param's current value, unless it was
 *           the last one to set it.
 *   key     velocity across the range while held, previous value restored on
 *           release (toggles: on while held). Latch (vjPerform.latch, or a
 *           binding's mode "latch"): a press flips / sets, the release is ignored.
 *           Rig controls ignore the global latch.
 *   banks   The S-1 sends a bare Program Change on ch 16 when its pattern changes
 *           (pattern N = value N-1). Per knob/key, the current pattern's bindings
 *           win; global ones apply when the pattern has none for that control.
 *   pulse   rig pulses fire on a key press or a knob crossing half way.
 *
 * Replaces the listeners of s1Midi.js, sceneMidi.js and sceneParamMidi.js, which
 * are now thin facades over this table (their public APIs are unchanged, so
 * panel E in the shared library keeps working). Stored in localStorage
 * "vjMidiRouter"; the four old keys are migrated once and left in place.
 */
(function () {
	const STORAGE_KEY = "vjMidiRouter";
	const S1_CH = 2; // MIDI channel 3, 0-indexed
	const PATTERN_CH = 15; // S-1 pattern Program Change: MIDI channel 16
	const PICKUP_SLACK = 0.03;
	const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

	/** S-1 front-panel knobs (panel M rows). */
	const S1_CONTROLS = [
		{cc: 74, id: "filter-cutoff", label: "Filter Cutoff", section: "Filter"},
		{cc: 71, id: "filter-reso", label: "Filter Resonance", section: "Filter"},
		{cc: 24, id: "filter-env", label: "Filter Env Amt", section: "Filter"},
		{cc: 25, id: "filter-lfo", label: "Filter LFO Amt", section: "Filter"},
		{cc: 3, id: "lfo-rate", label: "LFO Rate", section: "LFO"},
		{cc: 17, id: "lfo-mod-depth", label: "LFO Mod Depth", section: "LFO"},
		{cc: 13, id: "osc-lfo-pitch", label: "LFO Pitch", section: "Osc"},
		{cc: 15, id: "square-pw", label: "Square PW", section: "Osc"},
		{cc: 19, id: "square-level", label: "Square Level", section: "Osc"},
		{cc: 20, id: "saw-level", label: "Saw Level", section: "Osc"},
		{cc: 21, id: "sub-level", label: "Sub Level", section: "Osc"},
		{cc: 23, id: "noise-level", label: "Noise Level", section: "Osc"},
		{cc: 73, id: "env-attack", label: "Env Attack", section: "Envelope"},
		{cc: 75, id: "env-decay", label: "Env Decay", section: "Envelope"},
		{cc: 30, id: "env-sustain", label: "Env Sustain", section: "Envelope"},
		{cc: 72, id: "env-release", label: "Env Release", section: "Envelope"},
		{cc: 89, id: "reverb-time", label: "Reverb Time", section: "FX"},
		{cc: 91, id: "reverb-level", label: "Reverb Level", section: "FX"},
		{cc: 90, id: "delay-time", label: "Delay Time", section: "FX"},
		{cc: 92, id: "delay-level", label: "Delay Level", section: "FX"},
	];

	/** Factory S-1 knob maps (global bank). */
	const DEFAULT_MAPS = {
		74: {effect: "pixelSort", param: "threshold", outMin: 0, outMax: 1},
		71: {effect: "pixelSort", param: "sortAmount", outMin: 0, outMax: 10},
		3: {effect: "symmetry", param: "rotationSpeed", outMin: 0.1, outMax: 150},
		13: {effect: "symmetry", param: "rotationStartingAngle", outMin: 0, outMax: 360, smooth: true},
		73: {effect: "pixelSort", param: "invert", outMin: 0, outMax: 1},
		75: {effect: "pixelSort", param: "sampleCount", outMin: 1, outMax: 64, integer: true},
		30: {
			effect: "symmetry",
			param: "translationSpeedX",
			outMin: 0.1,
			outMax: 5,
			also: [{effect: "symmetry", param: "translationSpeedY"}],
		},
		72: {effect: "symmetry", param: "timeMultiplier", outMin: 0.0001, outMax: 0.1},
	};

	/** MIDI-only ranges that win over the panel-E slider. */
	const MIDI_RANGE_OVERRIDES = {
		"pixelGrid.gridSize": {lo: 1, hi: 127, integer: true},
	};

	// ── globals of the classic-script rig, looked up lazily ──
	// shaderEffects / shaderEffectsPanel are top-level `const`s of other classic
	// scripts: global lexical bindings, not window properties.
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
	const liveControl = () => g("midiLiveControl");
	const perform = () => window.vjPerform || null;

	/** @type {object[]} */
	let bindings = [];
	const listeners = new Set();
	/** "chan:num" -> [{binding, key, prev}] values to restore on key release */
	const held = new Map();
	/** "chan:num:targetKey" -> value this knob last wrote (pickup ownership) */
	const owned = new Map();
	/** "chan:num" -> last normalized knob value (pickup crossing window) */
	const lastKnob = new Map();
	/** @type {null | {target: object|null, kinds: string[], range?: object, origin: string, live?: boolean, capture?: boolean, cb?: Function}} */
	let learn = null;
	const activity = {cc: null, value7: 0, ccAt: 0, chan: null, note: null, noteOn: false, noteAt: 0, pressure: null, pressure7: 0, pressureAt: 0};
	const seenPressure = new Set();
	const CHANNEL_PRESSURE = 128; // `num` of a channel-aftertouch binding (poly AT uses the note)
	const device = {name: null, inputs: 0};

	function notify() {
		for (const fn of listeners) {
			try {
				fn();
			} catch (err) {
				console.warn("[midiRouter] listener error:", err);
			}
		}
	}

	/** "CC74", "C3" (key), "AT C3" (poly aftertouch), "AT" (channel aftertouch). */
	function controlLabel(b) {
		if (b.kind === "cc") return `CC${b.num}`;
		if (b.kind === "pressure") return b.num === CHANNEL_PRESSURE ? "AT" : `AT ${noteLabel(b.num).split(" ")[0]}`;
		return noteLabel(b.num).split(" ")[0];
	}

	function noteLabel(note) {
		const n = Math.min(127, Math.max(0, Number(note) || 0));
		return `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1} · ${n}`;
	}

	function isLikelyS1Port(name) {
		const n = String(name || "").toLowerCase();
		return (
			/s-?1/.test(n) ||
			/aira\s*compact/.test(n) ||
			/compact.*s-?1/.test(n) ||
			(/digital audio interface/.test(n) && /s-?1|aira|compact/.test(n))
		);
	}

	// ── keys / banks ──
	function targetKey(t) {
		if (!t) return "";
		if (t.type === "fx") return `fx:${t.effect}.${t.param}${t.index == null ? "" : "." + t.index}`;
		if (t.type === "scene") return `scene:${t.scene}.${t.param}`;
		if (t.type === "lfo") return `lfo:${t.lfo}.${t.param}`;
		return `rig:${t.param}`;
	}
	const bankOf = (b) => b.bank || "global";
	// without vjPerform (perform.js) there are no banks: everything is global
	const currentBank = () => (perform() ? String(perform().state.pattern || 1) : "global");
	// until the S-1 has sent a pattern change this session its pattern is unknown:
	// a learn then goes to global rather than to a guessed pattern 1
	const learnBank = () => {
		const p = perform();
		return !p || p.state.learnBank === "global" || !p.state.patternKnown ? "global" : currentBank();
	};
	const sameControl = (b, chan, kind, num) => b.chan === chan && b.kind === kind && b.num === num;

	/** Bindings that a message on (chan, kind, num) drives right now. */
	function activeRows(chan, kind, num) {
		const rows = bindings.filter((b) => sameControl(b, chan, kind, num));
		const bank = currentBank();
		const mine = rows.filter((b) => bankOf(b) === bank);
		return mine.length ? mine : rows.filter((b) => bankOf(b) === "global");
	}

	// ── persistence + one-time migration of the old stores ──
	function readJson(key) {
		try {
			const raw = localStorage.getItem(key);
			return raw ? JSON.parse(raw) : null;
		} catch (_) {
			return null;
		}
	}

	function save() {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify({version: 1, bindings}));
		} catch (err) {
			console.warn("[midiRouter] failed to persist:", err);
		}
	}

	function s1MapBindings(cc, map, bank = "global") {
		if (!map?.effect || !map?.param) return [];
		const range = {outMin: map.outMin ?? 0, outMax: map.outMax ?? 1, integer: !!map.integer};
		const one = (effect, param) => ({
			chan: S1_CH,
			kind: "cc",
			num: cc,
			target: {type: "fx", effect, param},
			bank,
			range,
			smooth: !!map.smooth || undefined,
			origin: "s1",
		});
		return [one(map.effect, map.param), ...(map.also || []).map((x) => one(x.effect, x.param))];
	}

	function defaultBindings() {
		return Object.entries(DEFAULT_MAPS).flatMap(([cc, map]) => s1MapBindings(Number(cc), map));
	}

	/**
	 * Builds the table from vjS1Maps, vjS1NoteMaps, vjMidiLearns, vjSceneNoteMidi
	 * (or vjPlasmaMidi). Old "scene.*" knob learns still waiting in vjSceneCcLegacy
	 * for a scene to adopt them are not carried over: re-learn them in panel V.
	 */
	function migrate() {
		const out = [];
		const notes = [];
		const s1Saved = readJson("vjS1Maps") || {};
		for (const ctrl of S1_CONTROLS) {
			const has = Object.prototype.hasOwnProperty.call(s1Saved, ctrl.cc);
			const map = has ? s1Saved[ctrl.cc] : DEFAULT_MAPS[ctrl.cc];
			out.push(...s1MapBindings(ctrl.cc, map));
		}
		const learns = readJson("vjMidiLearns");
		if (Array.isArray(learns)) {
			for (const b of learns) {
				if (!b || typeof b.effect !== "string" || typeof b.param !== "string" || b.effect === "scene") continue;
				if (!Number.isFinite(b.cc) || !Number.isFinite(b.channel)) continue;
				// a learned knob always silenced its S-1 preset: keep it that way
				for (let i = out.length - 1; i >= 0; i--) {
					if (out[i].origin === "s1" && out[i].chan === b.channel && out[i].num === b.cc) out.splice(i, 1);
				}
				out.push({
					chan: b.channel,
					kind: "cc",
					num: b.cc,
					target: {type: "fx", effect: b.effect, param: b.param, ...(b.index == null ? {} : {index: b.index})},
					bank: "global",
					range: {outMin: b.outMin ?? 0, outMax: b.outMax ?? 1, integer: !!b.integer, type: b.type},
					live: true,
					origin: "learn",
				});
			}
		}
		const noteMaps = readJson("vjS1NoteMaps") || {};
		for (const [noteStr, map] of Object.entries(noteMaps)) {
			const note = Number(noteStr);
			if (!Number.isFinite(note) || !map?.effect) continue;
			notes.push({
				chan: S1_CH,
				kind: "note",
				num: note,
				target: {type: "fx", effect: map.effect, param: "enabled"},
				bank: "global",
				mode: map.mode === "latch" ? "latch" : "hold",
				origin: "note",
			});
		}
		// vjSceneNoteMidi, or before it the plasma-only panel (vjPlasmaMidi)
		const scene = readJson("vjSceneNoteMidi") || (readJson("vjPlasmaMidi") || []).map((b) => ({...b, scene: "plasma"}));
		if (Array.isArray(scene)) {
			for (const b of scene) {
				if (!b || typeof b.param !== "string" || typeof b.scene !== "string") continue;
				if (b.source !== "note" && b.source !== "cc") continue;
				const num = b.source === "note" ? b.note : b.cc;
				if (!Number.isFinite(num)) continue;
				out.push({
					chan: Number.isFinite(b.channel) ? b.channel : S1_CH,
					kind: b.source,
					num,
					target: {type: "scene", scene: b.scene, param: b.param},
					bank: "global",
					origin: "learn",
				});
			}
		}
		return [...out, ...notes];
	}

	// params renamed in the library catalog (zoom cleanup): old bindings follow
	const RENAMED = {zoom: {zoomOutAmount: "zoomAmount", zoomInAmount: "zoomSwing", zoomSpeed: "timeMultiplier"}};
	function renameTarget(b) {
		const t = b.target;
		const to = t.type === "fx" && RENAMED[String(t.effect).replace(/\d+$/, "")]?.[t.param];
		return to ? {...b, target: {...t, param: to}} : b;
	}

	function load() {
		const saved = readJson(STORAGE_KEY);
		if (saved && Array.isArray(saved.bindings)) {
			bindings = saved.bindings.filter((b) => b && b.target && Number.isFinite(b.num) && Number.isFinite(b.chan)).map(renameTarget);
			if (bindings.some((b, i) => b !== saved.bindings[i])) save();
			return;
		}
		const hadOld = ["vjS1Maps", "vjS1NoteMaps", "vjMidiLearns", "vjSceneNoteMidi", "vjPlasmaMidi"].some((k) => readJson(k) != null);
		bindings = hadOld ? migrate() : defaultBindings();
		save();
		console.log(`[midiRouter] ${hadOld ? "migrated" : "created"} ${bindings.length} binding(s) → ${STORAGE_KEY}`);
	}

	// ── panel-E live indicator (midiLiveControl) ──
	function registerLive() {
		const lc = liveControl();
		if (!lc) return;
		for (const key of [...lc.mappings.keys()]) {
			if (lc.mappings.get(key)?.label?.startsWith("MIDI ")) lc.mappings.delete(key);
		}
		for (const b of bindings) {
			if (b.target.type !== "fx" || b.target.param === "enabled") continue;
			const label = `MIDI ${b.kind === "note" ? "key " + b.num : controlLabel(b)}${bankOf(b) === "global" ? "" : " · p" + bankOf(b)}`;
			lc.register(b.target.effect, b.target.param, label);
		}
	}

	function changed() {
		save();
		registerLive();
		notify();
	}

	// ── ranges ──
	function sliderRange(t) {
		if (typeof document === "undefined") return null;
		const esc = (s) => (window.CSS?.escape ? CSS.escape(String(s)) : String(s));
		let sel = `input[type="range"].shader-effects-panel__slider[data-effect="${esc(t.effect)}"][data-param="${esc(t.param)}"]`;
		sel += t.index == null ? ":not([data-index])" : `[data-index="${t.index}"]`;
		const el = document.querySelector?.(sel);
		if (!el) return null;
		const lo = Number.parseFloat(el.min);
		const hi = Number.parseFloat(el.max);
		return Number.isFinite(lo) && Number.isFinite(hi) ? {lo, hi} : null;
	}

	function panelLimits(param) {
		const r = fxPanel()?._paramLimits?.(param);
		return r && Number.isFinite(r.min) && Number.isFinite(r.max) ? {lo: r.min, hi: r.max, integer: !!r.integer} : null;
	}

	/** Range to store at learn time for an fx param (same min/max as panel E). */
	function resolveFxRange(effect, param) {
		const slider = sliderRange({effect, param});
		if (slider) return {outMin: slider.lo, outMax: slider.hi};
		const panel = panelLimits(param);
		if (panel) return {outMin: panel.lo, outMax: panel.hi, integer: panel.integer};
		const def = Object.values(DEFAULT_MAPS).find((m) => m.effect === effect && m.param === param);
		if (def) return {outMin: def.outMin, outMax: def.outMax, integer: !!def.integer};
		const cur = fxEngine()?.effectsConfig?.[effect]?.[param];
		if (typeof cur === "number" && Number.isFinite(cur)) {
			if (Number.isInteger(cur)) return {outMin: 0, outMax: Math.max(64, cur * 2), integer: true};
			const abs = Math.abs(cur) || 1;
			return abs <= 1 ? {outMin: 0, outMax: 1} : {outMin: 0, outMax: abs * 2};
		}
		return {outMin: 0, outMax: 1};
	}

	/** {lo, hi, integer} a binding maps 0..1 onto right now. */
	function rangeFor(b) {
		const t = b.target;
		if (t.type === "fx") {
			const o = MIDI_RANGE_OVERRIDES[`${t.effect}.${t.param}`];
			if (o) return o;
			if (b.live) {
				const live = sliderRange(t) || panelLimits(t.param);
				if (live) return {lo: live.lo, hi: live.hi, integer: !!(b.range?.integer || live.integer)};
			}
			return {lo: b.range?.outMin ?? 0, hi: b.range?.outMax ?? 1, integer: !!b.range?.integer};
		}
		if (t.type === "scene") {
			const def = sceneDef(t);
			return {lo: def?.min ?? 0, hi: def?.max ?? 1, integer: !!def?.integer};
		}
		return {lo: 0, hi: 1, integer: false};
	}

	const toValue = (r, v) => {
		const x = r.lo + (r.hi - r.lo) * v;
		return r.integer ? Math.round(x) : x;
	};
	const toNorm = (r, x) => (r.hi === r.lo ? 0 : Math.min(1, Math.max(0, (x - r.lo) / (r.hi - r.lo))));

	// ── targets ──
	function sceneDef(t) {
		if (window.sceneHost?.currentId !== t.scene) return null;
		return (window.sceneParams?.defs?.() || []).find((d) => d.name === t.param) || null;
	}

	function saveFxPanel() {
		const panel = fxPanel();
		if (typeof panel?._scheduleSave === "function") panel._scheduleSave();
		else fxEngine()?.savePersistedPanelConfig?.();
	}

	function setEnabled(effect, on) {
		const se = fxEngine();
		const cfg = se?.effectsConfig?.[effect];
		if (!cfg || !!cfg.enabled === !!on || typeof se.setEffectEnabled !== "function") return;
		se.setEffectEnabled(effect, !!on);
		saveFxPanel();
	}

	/**
	 * What a binding drives: {visible, pulse?, toggle?, get(), set(v), fx?}.
	 * null when its effect / scene / control doesn't exist (anymore).
	 */
	function describe(b) {
		const t = b.target;
		if (t.type === "fx") {
			const se = fxEngine();
			const cfg = se?.effectsConfig?.[t.effect];
			if (!cfg) return null;
			if (t.param === "enabled") {
				return {visible: true, toggle: true, fx: t.effect, get: () => !!cfg.enabled, set: (on) => setEnabled(t.effect, on)};
			}
			const raw = cfg[t.param];
			const cur = t.index == null ? raw : Array.isArray(raw) ? raw[t.index] : undefined;
			if (typeof cur !== "number") return null;
			const isBool = b.range?.type === "bool";
			const smoothKey = `${b.chan}:${b.num}:${targetKey(t)}`;
			return {
				visible: true,
				toggle: isBool,
				fx: t.effect,
				smoothKey: b.smooth ? smoothKey : null,
				get: () => {
					if (b.smooth) {
						const s = g("knobSmoothing")?.[smoothKey];
						if (s) return s.target;
					}
					const now = se.effectsConfig?.[t.effect]?.[t.param];
					return t.index == null ? now : now?.[t.index];
				},
				set: (value) => {
					const lc = liveControl();
					if (lc?.overrides?.has(lc._key(t.effect, t.param))) return; // panel E took manual control
					const v = isBool ? (value ? 1 : 0) : value;
					if (b.smooth && typeof g("addKnobSmooth") === "function") {
						const ks = g("knobSmoothing");
						if (!ks[smoothKey]) g("addKnobSmooth")(smoothKey, t.effect, t.param, cur, 0.08);
						ks[smoothKey].target = v;
						return;
					}
					if (t.index == null) se.updateEffectParam(t.effect, t.param, v);
					else {
						const arr = se.effectsConfig?.[t.effect]?.[t.param];
						if (Array.isArray(arr)) {
							const next = arr.slice();
							next[t.index] = v;
							se.updateEffectParam(t.effect, t.param, next);
						}
					}
				},
			};
		}
		if (t.type === "scene") {
			const def = sceneDef(t);
			if (!def) return {visible: false};
			return {
				visible: true,
				toggle: def.type === "bool",
				get: () => window.sceneParams?.get(t.param),
				set: (v) => window.sceneParams?.set(t.param, v),
			};
		}
		if (t.type === "lfo") return window.lfos?.describe(t) || null;
		return perform()?.describe(t.param) || null;
	}

	// ── learn ──
	/**
	 * Arm a learn. The next matching message binds `target` in the learn bank, or
	 * with `capture` just hands {chan, kind, num} to cb without binding.
	 */
	function startLearn(target, {kinds = ["cc", "note"], range, live, origin = "learn", capture = false} = {}, cb) {
		learn = {target, kinds, range, live, origin, capture, cb};
		notify();
	}

	function cancelLearn() {
		const cb = learn?.cb;
		const wasCapture = learn?.capture;
		learn = null;
		notify();
		if (wasCapture) cb?.(null);
	}

	/**
	 * Add a binding. Re-learning the same target with the same kind in the same
	 * bank replaces it (panel-M keys are keyed by note instead: several keys may
	 * switch one effect); a knob learned on a control drops the panel-M ("s1")
	 * maps of that control in that bank (it always silenced them).
	 */
	/**
	 * One knob = one param per bank. A knob (CC / aftertouch) learned on a target
	 * leaves whatever else it drove in that bank — before, the old binding stayed
	 * and the knob drove both. A learn into "global" also drops the knob's row in
	 * the pattern bank playing right now, which would shadow it (activeRows
	 * prefers the current bank) and make the new learn look dead. Other pattern
	 * banks keep their own meaning for the knob. A scene param of another scene
	 * stays: it only fires while that scene is on screen. Keys (notes) may still
	 * drive several targets.
	 */
	function knobTakenOver(x, b, key) {
		if (b.origin !== "learn" || b.kind === "note") return false;
		if (!sameControl(x, b.chan, b.kind, b.num) || targetKey(x.target) === key) return false;
		if (b.target.type === "scene" && x.target.type === "scene" && x.target.scene !== b.target.scene) return false;
		return bankOf(x) === bankOf(b) || (bankOf(b) === "global" && bankOf(x) === currentBank());
	}

	function add(entry) {
		const b = {bank: "global", origin: "learn", ...entry};
		const key = targetKey(b.target);
		bindings = bindings.filter(
			(x) =>
				!(b.origin !== "note" && targetKey(x.target) === key && x.kind === b.kind && bankOf(x) === bankOf(b)) &&
				!(b.origin !== "s1" && b.kind === "cc" && x.origin === "s1" && bankOf(x) === bankOf(b) && sameControl(x, b.chan, "cc", b.num)) &&
				!knobTakenOver(x, b, key),
		);
		bindings.push(b);
		changed();
		return b;
	}

	function remove(pred) {
		const before = bindings.length;
		bindings = bindings.filter((b) => !pred(b));
		if (bindings.length !== before) changed();
		return before - bindings.length;
	}

	function bindLearned(chan, kind, num) {
		const l = learn;
		learn = null;
		if (l.capture) {
			notify();
			l.cb?.({chan, kind, num});
			return null;
		}
		const t = l.target;
		const entry = {chan, kind, num, target: t, bank: learnBank(), origin: l.origin};
		if (t.type === "fx" && t.param !== "enabled") {
			entry.range = l.range || resolveFxRange(t.effect, t.param);
			entry.live = l.live ?? !l.range;
		}
		const b = add(entry);
		console.log(`[midiRouter] ${targetKey(t)} ← ${kind === "note" ? "key " + noteLabel(num) : controlLabel(b)} (ch ${chan + 1}, ${bankOf(b)})`);
		l.cb?.(b);
		return b;
	}

	// ── message handling ──
	function picked(b, d, v) {
		if (!perform()?.state.pickup || d.toggle) return true;
		const key = `${b.chan}:${b.num}:${targetKey(b.target)}`;
		const cur = d.get();
		if (owned.has(key) && Math.abs(owned.get(key) - cur) < 1e-6) return true;
		const t = toNorm(rangeFor(b), cur);
		const pv = lastKnob.has(`${b.chan}:${b.num}`) ? lastKnob.get(`${b.chan}:${b.num}`) : v;
		if (Math.min(pv, v) - PICKUP_SLACK <= t && t <= Math.max(pv, v) + PICKUP_SLACK) {
			perform()?.setStatus("pickup", "");
			return true;
		}
		const name =
			b.target.type === "fx" ? `${b.target.effect}.${b.target.param}` : b.target.type === "lfo" ? `${window.lfos?.get(b.target.lfo)?.name || "LFO"}.${b.target.param}` : b.target.param;
		perform()?.setStatus("pickup", `${name}: turn ${t > v ? "up" : "down"} to ${Math.round(t * 100)}%`);
		return false;
	}

	function own(b, d) {
		owned.set(`${b.chan}:${b.num}:${targetKey(b.target)}`, d.get());
	}

	function touched(d) {
		if (d.fx) perform()?.touched(d.fx);
	}

	function release(chan, num) {
		const list = held.get(`${chan}:${num}`);
		if (!list) return;
		held.delete(`${chan}:${num}`);
		for (const h of list) {
			// another key still holds the same target: it inherits the value to restore
			const other = [...held.values()].flat().find((o) => o.key === h.key);
			if (other) {
				other.prev = h.prev;
				continue;
			}
			const d = describe(h.binding);
			if (d?.visible && d.set) d.set(h.prev);
		}
	}

	/** After a look recall: held effect keys now restore to the look's state. */
	function rebaseHeldEnables() {
		for (const list of held.values()) {
			for (const h of list) {
				if (h.binding.target.type === "fx" && h.binding.target.param === "enabled") {
					h.prev = !!fxEngine()?.effectsConfig?.[h.binding.target.effect]?.enabled;
				}
			}
		}
	}

	function handleMessage(data) {
		const status = data[0];
		const type = status & 0xf0;
		const chan = status & 0x0f;

		if (type === 0xc0) {
			if (chan === PATTERN_CH && perform()?.onPattern(data[1] + 1)) rebaseHeldEnables();
			notify();
			return;
		}
		const isNote = type === 0x90 || type === 0x80;
		const isPressure = type === 0xa0 || type === 0xd0;
		if (!isNote && !isPressure && type !== 0xb0) return;
		const num = type === 0xd0 ? CHANNEL_PRESSURE : data[1];
		let v;
		if (isPressure) {
			const v7 = type === 0xd0 ? data[1] : data[2];
			v = v7 / 127;
			activity.pressure = num;
			activity.pressure7 = v7;
			activity.chan = chan;
			activity.pressureAt = performance.now();
			// once per control: tells what a pressure pad really sends (poly vs channel AT)
			if (!seenPressure.has(`${chan}:${num}`)) {
				seenPressure.add(`${chan}:${num}`);
				console.log(`[midiRouter] aftertouch ${type === 0xd0 ? "channel" : "poly " + noteLabel(num)} on ch ${chan + 1} — learnable like a knob`);
			}
		} else if (isNote) {
			const on = type === 0x90 && data[2] > 0;
			activity.note = num;
			activity.noteOn = on;
			activity.noteAt = performance.now();
			if (!on) {
				release(chan, num);
				notify();
				return;
			}
			v = data[2] / 127;
		} else {
			// stepped S-1 knobs (LFO wave, OSC range…) send a few small values: stretch to 0–127
			window.ccRange?.observe(chan, num, data[2]);
			v = window.ccRange ? window.ccRange.norm(chan, num, data[2]) : data[2] / 127;
			activity.cc = num;
			activity.value7 = data[2];
			activity.chan = chan;
			activity.ccAt = performance.now();
		}
		const kind = isPressure ? "pressure" : isNote ? "note" : "cc";
		const knobKey = isPressure ? `at${chan}:${num}` : `${chan}:${num}`; // poly AT 60 ≠ CC 60

		if (learn && (learn.kinds.includes(kind) || (kind === "pressure" && learn.kinds.includes("cc")))) {
			const b = bindLearned(chan, kind, num);
			if (!b) return;
			const d = describe(b);
			if (d?.pulse) return notify(); // learning Preset 3 shouldn't also fire it
			if (d?.visible && kind !== "note") {
				// the knob just learned owns its param: it follows right away
				if (!d.toggle) d.set(toValue(rangeFor(b), v));
				else d.set(v >= 0.5);
				own(b, d);
				lastKnob.set(knobKey, v);
				return notify();
			}
		}

		const pv = lastKnob.get(knobKey);
		const latch = !!perform()?.state.latch;
		for (const b of activeRows(chan, kind, num)) {
			const d = describe(b);
			if (!d || !d.visible) continue;
			if (d.pulse) {
				if (kind === "note" || (v >= 0.5 && (pv == null || pv < 0.5))) d.fire();
				continue;
			}
			if (kind !== "note") {
				if (d.toggle) {
					d.set(v >= 0.5);
					touched(d);
					continue;
				}
				if (kind === "cc" && !picked(b, d, v)) continue;
				touched(d);
				d.set(toValue(rangeFor(b), v));
				own(b, d);
				continue;
			}
			touched(d);
			const value = d.toggle ? true : toValue(rangeFor(b), v);
			if ((latch && b.target.type !== "rig") || b.mode === "latch") {
				d.set(d.toggle ? !d.get() : value);
				continue;
			}
			const k = `${chan}:${num}`;
			const list = held.get(k) || [];
			const key = targetKey(b.target);
			if (!list.some((h) => h.key === key)) list.push({binding: b, key, prev: d.get()});
			held.set(k, list);
			d.set(value);
		}
		if (kind !== "note") lastKnob.set(knobKey, v);
		notify();
	}

	// ── MIDI access ──
	function bindInput(input) {
		if (!input || input._midiRouterBound) return;
		input._midiRouterBound = true;
		input.addEventListener("midimessage", (e) => handleMessage(e.data));
	}

	async function init() {
		if (init._done) return;
		init._done = true;
		load();
		registerLive();
		if (typeof navigator === "undefined" || !navigator.requestMIDIAccess) {
			console.warn("[midiRouter] Web MIDI not available");
			return;
		}
		try {
			const access = await navigator.requestMIDIAccess();
			const inputs = [...access.inputs.values()];
			for (const input of inputs) bindInput(input);
			access.onstatechange = (ev) => {
				if (ev.port?.type === "input" && ev.port.state === "connected") {
					bindInput(ev.port);
					if (isLikelyS1Port(ev.port.name)) device.name = ev.port.name;
					notify();
				}
			};
			device.name = inputs.find((p) => isLikelyS1Port(p.name))?.name || null;
			device.inputs = inputs.length;
			console.log(`[midiRouter] ready — ${bindings.length} binding(s), ${inputs.length} input(s)${device.name ? `, S-1 "${device.name}"` : ""}`);
			notify();
		} catch (err) {
			console.warn("[midiRouter] requestMIDIAccess failed:", err);
		}
	}

	window.midiRouter = {
		S1_CH,
		PATTERN_CH,
		S1_CONTROLS,
		DEFAULT_MAPS,
		init,
		load,
		handleMessage,
		isLikelyS1Port,
		noteLabel,
		targetKey,
		bankOf,
		currentBank,
		learnBank,
		describe,
		rangeFor,
		resolveFxRange,
		/** @returns {object[]} copy of the table, optionally filtered */
		list: (pred) => (pred ? bindings.filter(pred) : bindings.slice()),
		add,
		remove,
		/**
		 * Panel M: what an S-1 knob drives in `bank` (null effect = unmap). Replaces
		 * every effect binding of that knob in that bank; scene bindings stay.
		 */
		setS1Map(cc, map, bank = learnBank()) {
			bindings = bindings.filter((b) => !(b.target.type === "fx" && bankOf(b) === bank && sameControl(b, S1_CH, "cc", cc)));
			bindings.push(...s1MapBindings(cc, map, bank));
			changed();
		},
		resetS1Defaults() {
			bindings = bindings.filter((b) => !(b.origin === "s1" && bankOf(b) === "global"));
			bindings.push(...defaultBindings());
			changed();
		},
		startLearn,
		cancelLearn,
		controlLabel,
		get learning() {
			return learn;
		},
		onChange(fn) {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
		notify,
		activity,
		device,
		/** test hook: forget runtime state (held keys, pickup ownership) */
		_resetRuntime() {
			held.clear();
			owned.clear();
			lastKnob.clear();
			learn = null;
		},
	};

	init();
})();
