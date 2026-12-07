/**
 * audioLinks — sound → param links, editable live (window.audioLinks).
 *
 * A link drives one param from one audio feature every frame:
 *   {id, feature, target, outMin, outMax, inMin, inMax, exponent, stepFrom, smooth, enabled}
 *   feature   bass | mid | treble | energy | volume | beat | subBass | lowMid | highMid | presence
 *   target    {type: "fx", effect, param, index?}  shader effect param
 *             {type: "scene", scene, param}         scene param, only while that scene is on screen
 *
 * Shaping (same math as the library's audioKnob.map):
 *   input     the feature (0–1) clamped to inMin..inMax, then 0..1 across it.
 *             Raise inMin to ignore the noise floor, lower inMax to reach the top sooner.
 *   stepFrom  nothing moves until the input passes this fraction (threshold)
 *   exponent  curve: >1 softens peaks, <1 makes hits punch harder
 *   depth     vjPerform.state.audioDepth (0–1, MIDI-learnable): scales the travel
 *             from outMin, so 0 leaves every linked param at its outMin
 *   output    outMin..outMax (outMax < outMin inverts), then followed with `smooth` (0–0.99)
 *
 * Engine only: audioKnob (library) still owns the audio source, the analysis
 * and the beat pulse. Its own mappings stay empty; its getMapping() is pointed
 * at these links so panels E / S show the live dot and "take control" works
 * (audioKnob.overrides is honoured here).
 *
 * Stored in localStorage "vjAudioLinks". UI: audioLinksPanel.js.
 */
(function () {
	const STORAGE_KEY = "vjAudioLinks";
	const FEATURES = ["energy", "bass", "mid", "treble", "volume", "beat", "subBass", "lowMid", "highMid", "presence"];

	/** The links that used to be hardcoded in sketch.js setupAudioReactive(). */
	const DEFAULT_LINKS = [
		{feature: "energy", target: {type: "fx", effect: "zoom", param: "zoomAmount"}, outMin: 1.0, outMax: 5.4, inMin: 0, inMax: 1, exponent: 1.4, stepFrom: 0.35, smooth: 0.92},
		{feature: "bass", target: {type: "fx", effect: "pixelSort", param: "sortAmount"}, outMin: 0, outMax: 28, inMin: 0, inMax: 1, exponent: 2.2, stepFrom: 0.65, smooth: 0},
		// higher energy → lower threshold (more pixels sorted)
		{feature: "energy", target: {type: "fx", effect: "pixelSort", param: "threshold"}, outMin: 0.55, outMax: 0.1, inMin: 0, inMax: 1, exponent: 1.2, stepFrom: 0.35, smooth: 0},
	];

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

	let links = [];
	let nextId = 1;
	/** id -> {input, t, out} of the last frame, for the meters */
	const live = new Map();
	const listeners = new Set();

	const clamp01 = (x) => Math.min(1, Math.max(0, x));

	function notify() {
		for (const fn of listeners) {
			try {
				fn();
			} catch (err) {
				console.warn("[audioLinks] listener error:", err);
			}
		}
	}

	// zoom cleanup (library catalog): zoomOutAmount was the zoom the rig actually showed
	const RENAMED = {zoom: {zoomOutAmount: "zoomAmount", zoomInAmount: "zoomSwing", zoomSpeed: "timeMultiplier"}};
	function renamed(t) {
		const root = t?.type === "fx" ? String(t.effect).replace(/\d+$/, "") : null;
		const to = root && RENAMED[root]?.[t.param];
		return to ? {...t, param: to} : t;
	}

	function normalize(l) {
		return {
			id: l.id || nextId++,
			feature: FEATURES.includes(l.feature) ? l.feature : "energy",
			target: renamed(l.target),
			outMin: Number(l.outMin ?? 0),
			outMax: Number(l.outMax ?? 1),
			inMin: clamp01(Number(l.inMin ?? 0)),
			inMax: clamp01(Number(l.inMax ?? 1)),
			exponent: Math.max(0.1, Number(l.exponent ?? 1)),
			stepFrom: clamp01(Number(l.stepFrom ?? 0)),
			smooth: Math.min(0.99, Math.max(0, Number(l.smooth ?? 0))),
			enabled: l.enabled !== false,
		};
	}

	function save() {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify({version: 1, links}));
		} catch (err) {
			console.warn("[audioLinks] failed to persist:", err);
		}
	}

	function load() {
		let saved = null;
		try {
			saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
		} catch (_) {
			saved = null;
		}
		const list = Array.isArray(saved?.links) ? saved.links : DEFAULT_LINKS;
		links = list.filter((l) => l?.target?.param).map(normalize);
		nextId = Math.max(0, ...links.map((l) => l.id)) + 1;
		if (!saved || JSON.stringify(saved.links) !== JSON.stringify(links)) save(); // first run, or renamed targets
	}

	function targetKey(t) {
		if (t.type === "fx") return `fx:${t.effect}.${t.param}${t.index == null ? "" : "." + t.index}`;
		return `scene:${t.scene}.${t.param}`;
	}

	/** The key panels E / S use for overrides: "effect.param", or "scene.param" for the active scene. */
	const overrideKey = (t) => (t.type === "fx" ? `${t.effect}.${t.param}` : `scene.${t.param}`);

	const sameTarget = (a, b) => targetKey(a) === targetKey(b);

	/** 0..1 travel for an input value (before depth): clamp, threshold, curve. */
	function shape(l, input) {
		const lo = Math.min(l.inMin, l.inMax);
		const hi = Math.max(l.inMin, l.inMax);
		const x = Math.min(hi, Math.max(lo, input));
		let t = hi > lo ? (x - lo) / (hi - lo) : x >= hi ? 1 : 0;
		const s = l.stepFrom;
		if (s > 0) t = s >= 1 ? (t >= 1 ? 1 : 0) : t <= s ? 0 : (t - s) / (1 - s);
		if (l.exponent !== 1 && t > 0) t = Math.pow(t, l.exponent);
		return t;
	}

	function sceneVisible(t) {
		return window.sceneHost?.currentId === t.scene;
	}

	function write(t, value) {
		const se = g("shaderEffects");
		if (t.type === "scene") {
			if (sceneVisible(t)) window.sceneParams?.set(t.param, value, {immediate: true});
			return;
		}
		if (!se?.effectsConfig?.[t.effect]) return;
		if (t.index == null) {
			se.updateEffectParam(t.effect, t.param, value);
			return;
		}
		const arr = se.effectsConfig[t.effect][t.param];
		if (!Array.isArray(arr)) return;
		const next = arr.slice();
		next[t.index] = value;
		se.updateEffectParam(t.effect, t.param, next);
	}

	/** Current value of a link's param (for new links), or undefined. */
	function readTarget(t) {
		if (t.type === "scene") return sceneVisible(t) ? window.sceneParams?.get(t.param) : undefined;
		const v = g("shaderEffects")?.effectsConfig?.[t.effect]?.[t.param];
		return t.index == null ? v : Array.isArray(v) ? v[t.index] : undefined;
	}

	/** Every frame, after audioKnob.update() (which runs the analysis). */
	function update() {
		const ak = g("audioKnob");
		const an = g("audioAnalyzer");
		if (!links.length || !ak?.initialized || !ak.enabled || !an) return;
		// no live signal: leave params where they are (same rule as audioKnob)
		if (typeof an.getSourceStatus === "function" && !an.getSourceStatus().receiving) return;
		const depth = clamp01(window.vjPerform?.state.audioDepth ?? 1);
		for (const l of links) {
			if (!l.enabled) continue;
			const input = clamp01(Number(ak._getAudioValue(l.feature)) || 0);
			const t = shape(l, input) * depth;
			let out = l.outMin + (l.outMax - l.outMin) * t;
			if (l.smooth > 0) {
				l._cur = l._cur == null ? out : l._cur * l.smooth + out * (1 - l.smooth);
				out = l._cur;
			}
			live.set(l.id, {input, t, out});
			if (l.target.type === "scene" && !sceneVisible(l.target)) continue;
			if (ak.overrides?.has(overrideKey(l.target))) continue; // panel took manual control
			write(l.target, out);
		}
	}

	/** Point audioKnob's registry at the links (panels E / S live dot + take control). */
	function hookAudioKnob() {
		const ak = g("audioKnob");
		if (!ak || ak._audioLinksHooked) return;
		ak._audioLinksHooked = true;
		ak.clearMappings?.();
		ak.getMapping = (effectName, paramName) => {
			const l = links.find(
				(x) =>
					x.enabled &&
					x.target.param === paramName &&
					(effectName === "scene" ? x.target.type === "scene" && sceneVisible(x.target) : x.target.type === "fx" && x.target.effect === effectName),
			);
			return l ? {audioFeature: l.feature, link: l} : null;
		};
		ak.isLive = (effectName, paramName) =>
			!ak.overrides.has(`${effectName}.${paramName}`) && !!ak.getMapping(effectName, paramName);
	}

	/**
	 * Link a param to the sound. Defaults: energy, from the param's current
	 * value up to the top of `range` (or down from it when it already sits at the top).
	 */
	function add(target, {range, ...rest} = {}) {
		const existing = links.find((l) => sameTarget(l.target, target));
		if (existing) return existing;
		const cur = readTarget(target);
		const lo = range?.min ?? 0;
		const hi = range?.max ?? 1;
		const from = Number.isFinite(cur) ? cur : lo;
		const link = normalize({
			feature: "energy",
			target,
			outMin: from,
			outMax: from >= hi ? lo : hi,
			inMin: 0,
			inMax: 1,
			exponent: 1,
			stepFrom: 0,
			smooth: 0.5,
			...rest,
		});
		links.push(link);
		save();
		notify();
		return link;
	}

	function patch(id, changes) {
		const i = links.findIndex((l) => l.id === id);
		if (i < 0) return null;
		const keep = links[i]._cur;
		links[i] = normalize({...links[i], ...changes, id});
		links[i]._cur = keep;
		save();
		notify();
		return links[i];
	}

	function remove(id) {
		const before = links.length;
		links = links.filter((l) => l.id !== id);
		live.delete(id);
		if (links.length !== before) {
			save();
			notify();
		}
	}

	load();

	window.audioLinks = {
		FEATURES,
		DEFAULT_LINKS,
		list: () => links.slice(),
		find: (target) => links.find((l) => sameTarget(l.target, target)) || null,
		get: (id) => links.find((l) => l.id === id) || null,
		add,
		patch,
		remove,
		update,
		shape,
		hookAudioKnob,
		targetKey,
		live,
		load,
		resetToDefaults() {
			localStorage.removeItem(STORAGE_KEY);
			load();
			notify();
		},
		onChange(fn) {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
	};
})();
