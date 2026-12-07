/**
 * lfos — low-frequency oscillators mapped onto params (window.lfos).
 *
 * Two lists, like a mod matrix:
 *   lfo    {id, name, shape, sync, rate, beats, phase, enabled}
 *          shape  sine | triangle | sawUp | sawDown | square | random (sample & hold) | smooth (smooth random)
 *          sync   false: `rate` cycles per second (Hz)
 *                 true:  one cycle every `beats` beats of the tempo. The tempo is the
 *                        MIDI clock (midiClockOsc) while it runs, phase-locked to its
 *                        ticks (a Start realigns every synced LFO on the downbeat);
 *                        otherwise the manual `bpm` setting.
 *          phase  0..1 offset of the cycle (two LFOs at 0 and 0.5 move in opposition)
 *   route  {id, lfo, target, outMin, outMax, enabled} — one LFO drives one param:
 *          the LFO's 0..1 spans outMin..outMax (outMax < outMin inverts).
 *          target {type: "fx", effect, param, index?} | {type: "scene", scene, param}
 *          (same shape as audioLinks / midiRouter). One route per param; one LFO
 *          can drive any number of params.
 *
 * depth   vjPerform.state.lfoDepth (0–1, MIDI-learnable "LFO depth"): scales every
 *         swing around the middle of its range, so 0 parks each param at the centre.
 *
 * Runs every frame after audioLinks (an LFO wins over a sound link on the same param).
 * Panels E / S: the live dot shows the LFO and "take control" (audioKnob.overrides)
 * pauses the route — see hookAudioKnob().
 *
 * MIDI   midiRouter target {type: "lfo", lfo, param} (see describe()):
 *          rate     a knob sweeps 0.01–20 Hz on a log scale, or for a synced LFO
 *                   steps through BEATS (knob up = shorter cycle = faster)
 *          enabled  on / off (a key holds it, or flips it with latch)
 *
 * Stored in localStorage "vjLfos". UI: lfoPanel.js (panel O, ∿ chips in E / S).
 */
(function () {
	const STORAGE_KEY = "vjLfos";
	const SHAPES = ["sine", "triangle", "sawUp", "sawDown", "square", "random", "smooth"];
	const BEATS = [0.25, 0.5, 1, 2, 4, 8, 16, 32, 64];
	const RATE_MIN = 0.01;
	const RATE_MAX = 20;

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

	let lfos = [];
	let routes = [];
	let settings = {bpm: 120};
	let nextId = 1;
	/** lfo id -> {value, cycles}; route id -> {value, out, paused} of the last frame */
	const live = new Map();
	const listeners = new Set();
	let lastNow = null;

	const clamp01 = (x) => Math.min(1, Math.max(0, x));
	const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

	function notify() {
		for (const fn of listeners) {
			try {
				fn();
			} catch (err) {
				console.warn("[lfos] listener error:", err);
			}
		}
	}

	// ── shapes: cycles (unbounded, so random shapes know which cycle they're in) → 0..1 ──
	function hash(n, seed) {
		const x = Math.sin((n + 1) * 127.1 + seed * 311.7) * 43758.5453;
		return x - Math.floor(x);
	}

	function shapeAt(shape, cycles, seed = 0) {
		const c = Math.floor(cycles);
		const p = cycles - c;
		switch (shape) {
			case "triangle":
				return 1 - Math.abs(2 * p - 1);
			case "sawUp":
				return p;
			case "sawDown":
				return 1 - p;
			case "square":
				return p < 0.5 ? 1 : 0;
			case "random":
				return hash(c, seed);
			case "smooth": {
				const a = hash(c, seed);
				const b = hash(c + 1, seed);
				return a + (b - a) * (0.5 - 0.5 * Math.cos(Math.PI * p));
			}
			default: // sine, starting at its low point
				return 0.5 - 0.5 * Math.cos(2 * Math.PI * p);
		}
	}

	// ── model ──
	function normalizeLfo(l) {
		const id = l.id || nextId++;
		return {
			id,
			name: String(l.name || `LFO ${id}`).slice(0, 24),
			shape: SHAPES.includes(l.shape) ? l.shape : "sine",
			sync: !!l.sync,
			rate: Math.min(RATE_MAX, Math.max(RATE_MIN, num(l.rate, 0.25))),
			beats: BEATS.includes(Number(l.beats)) ? Number(l.beats) : 4,
			phase: clamp01(num(l.phase, 0)),
			enabled: l.enabled !== false,
		};
	}

	function normalizeRoute(r) {
		return {
			id: r.id || nextId++,
			lfo: Number(r.lfo),
			target: r.target,
			outMin: num(r.outMin, 0),
			outMax: num(r.outMax, 1),
			enabled: r.enabled !== false,
		};
	}

	let saveTimer = null;
	function save() {
		clearTimeout(saveTimer);
		saveTimer = null;
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify({version: 1, settings, lfos, routes}));
		} catch (err) {
			console.warn("[lfos] failed to persist:", err);
		}
	}
	// a slider drag patches dozens of times a second: write storage once it settles
	function saveSoon() {
		clearTimeout(saveTimer);
		saveTimer = setTimeout(save, 250);
	}

	function load() {
		let saved = null;
		try {
			saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
		} catch (_) {
			saved = null;
		}
		nextId = 1;
		const ids = [...(saved?.lfos || []), ...(saved?.routes || [])].map((x) => Number(x?.id) || 0);
		nextId = Math.max(0, ...ids) + 1;
		lfos = (Array.isArray(saved?.lfos) ? saved.lfos : []).filter(Boolean).map(normalizeLfo);
		routes = (Array.isArray(saved?.routes) ? saved.routes : [])
			.filter((r) => r?.target?.param && lfos.some((l) => l.id === Number(r.lfo)))
			.map(normalizeRoute);
		settings = {bpm: Math.min(300, Math.max(20, num(saved?.settings?.bpm, 120)))};
		live.clear();
	}

	// ── targets (same conventions as audioLinks.js) ──
	function targetKey(t) {
		if (t.type === "fx") return `fx:${t.effect}.${t.param}${t.index == null ? "" : "." + t.index}`;
		return `scene:${t.scene}.${t.param}`;
	}
	const sameTarget = (a, b) => targetKey(a) === targetKey(b);
	/** The key panels E / S use for overrides: "effect.param", or "scene.param" for the active scene. */
	const overrideKey = (t) => (t.type === "fx" ? `${t.effect}.${t.param}` : `scene.${t.param}`);
	const sceneVisible = (t) => window.sceneHost?.currentId === t.scene;

	function write(t, value) {
		if (t.type === "scene") {
			if (sceneVisible(t)) window.sceneParams?.set(t.param, value, {immediate: true});
			return;
		}
		const se = g("shaderEffects");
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

	function readTarget(t) {
		if (t.type === "scene") return sceneVisible(t) ? window.sceneParams?.get(t.param) : undefined;
		const v = g("shaderEffects")?.effectsConfig?.[t.effect]?.[t.param];
		return t.index == null ? v : Array.isArray(v) ? v[t.index] : undefined;
	}

	// ── tempo ──
	/** {bpm, source: "clock"|"manual", beats?} — `beats` (ticks / 24, interpolated) only from the clock. */
	function tempo(now) {
		const clock = g("midiClockOsc");
		const fresh = clock && clock.transport === "running" && clock.bpm > 0 && clock._lastTickTime > 0 && now - clock._lastTickTime < 500;
		if (!fresh) return {bpm: settings.bpm, source: "manual"};
		// ticks come at 24 per beat (~48 Hz at 120 BPM): interpolate between them so the motion stays smooth
		const tickMs = 60000 / clock.bpm / 24;
		const frac = Math.min(1, Math.max(0, (now - clock._lastTickTime) / tickMs));
		return {bpm: clock.bpm, source: "clock", beats: (clock.tickCount + frac) / 24};
	}

	/** Every frame (panel loop). `now` in ms (performance.now()). */
	function update(now = performance.now()) {
		const dt = lastNow == null ? 0 : Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
		lastNow = now;
		if (!lfos.length) return;
		const tp = tempo(now);
		for (const l of lfos) {
			if (l.sync && tp.source === "clock") l._cycles = tp.beats / l.beats;
			else l._cycles = (l._cycles || 0) + dt * (l.sync ? tp.bpm / 60 / l.beats : l.rate);
			live.set(l.id, {value: shapeAt(l.shape, l._cycles + l.phase, l.id), cycles: l._cycles + l.phase});
		}
		if (!routes.length) return;
		const depth = clamp01(window.vjPerform?.state.lfoDepth ?? 1);
		const ak = g("audioKnob");
		for (const r of routes) {
			const l = lfos.find((x) => x.id === r.lfo);
			if (!l || !r.enabled || !l.enabled) {
				live.delete(r.id);
				continue;
			}
			const v = live.get(l.id).value;
			const out = r.outMin + (r.outMax - r.outMin) * (0.5 + (v - 0.5) * depth);
			const paused = !!ak?.overrides?.has(overrideKey(r.target)); // panel took manual control
			live.set(r.id, {value: v, out, paused});
			if (paused || (r.target.type === "scene" && !sceneVisible(r.target))) continue;
			write(r.target, out);
		}
	}

	/**
	 * Panels E / S read audioKnob.getMapping() for their live dot and "take control":
	 * answer for LFO-driven params too (after the sound links, which hooked it first).
	 */
	function hookAudioKnob() {
		const ak = g("audioKnob");
		if (!ak || ak._lfosHooked) return;
		ak._lfosHooked = true;
		const prev = typeof ak.getMapping === "function" ? ak.getMapping.bind(ak) : () => null;
		ak.getMapping = (effectName, paramName) => {
			const m = prev(effectName, paramName);
			if (m) return m;
			const r = routes.find(
				(x) =>
					x.enabled &&
					x.target.param === paramName &&
					(effectName === "scene" ? x.target.type === "scene" && sceneVisible(x.target) : x.target.type === "fx" && x.target.effect === effectName),
			);
			const l = r && lfos.find((x) => x.id === r.lfo);
			return l?.enabled ? {audioFeature: `∿ ${l.name}`, label: `∿ ${l.name}`, route: r} : null;
		};
		if (!ak.overrides) ak.overrides = new Set();
		ak.isLive = (effectName, paramName) => !ak.overrides.has(`${effectName}.${paramName}`) && !!ak.getMapping(effectName, paramName);
	}

	// ── edits ──
	/** "LFO n" with the first n not taken (ids are shared with routes, so not the id). */
	function freeName() {
		let n = 1;
		while (lfos.some((l) => l.name === `LFO ${n}`)) n++;
		return `LFO ${n}`;
	}

	function addLfo(props = {}) {
		const l = normalizeLfo({name: freeName(), ...props, id: nextId++});
		lfos.push(l);
		save();
		notify();
		return l;
	}

	function patchLfo(id, changes) {
		const i = lfos.findIndex((l) => l.id === id);
		if (i < 0) return null;
		const keep = lfos[i]._cycles;
		lfos[i] = normalizeLfo({...lfos[i], ...changes, id});
		lfos[i]._cycles = keep;
		saveSoon();
		notify();
		return lfos[i];
	}

	function removeLfo(id) {
		const before = lfos.length;
		lfos = lfos.filter((l) => l.id !== id);
		for (const r of routes) if (r.lfo === id) live.delete(r.id);
		routes = routes.filter((r) => r.lfo !== id);
		live.delete(id);
		if (lfos.length !== before) {
			unbindMidi((t) => Number(t.lfo) === id);
			save();
			notify();
		}
	}

	/** Restart an LFO's cycle (free-running only: a clock-synced one follows the clock). */
	function resetPhase(id) {
		const l = lfos.find((x) => x.id === id);
		if (l) l._cycles = 0;
	}

	/**
	 * Map a param to an LFO (the first one by default, created if there is none).
	 * Default range: the current value ± a quarter of `range`, kept inside it.
	 */
	function addRoute(target, {range, lfo, ...rest} = {}) {
		const existing = routes.find((r) => sameTarget(r.target, target));
		if (existing) return existing;
		const lfoId = lfos.some((l) => l.id === lfo) ? lfo : (lfos[0] || addLfo()).id;
		const lo = range?.min ?? 0;
		const hi = range?.max ?? 1;
		const cur = readTarget(target);
		const mid = Number.isFinite(cur) ? Math.min(hi, Math.max(lo, cur)) : (lo + hi) / 2;
		const half = Math.abs(hi - lo) / 4;
		const r = normalizeRoute({
			id: nextId++,
			lfo: lfoId,
			target,
			outMin: Math.max(Math.min(lo, hi), mid - half),
			outMax: Math.min(Math.max(lo, hi), mid + half),
			...rest,
		});
		routes.push(r);
		save();
		notify();
		return r;
	}

	function patchRoute(id, changes) {
		const i = routes.findIndex((r) => r.id === id);
		if (i < 0) return null;
		const next = normalizeRoute({...routes[i], ...changes, id});
		if (!lfos.some((l) => l.id === next.lfo)) return routes[i];
		routes[i] = next;
		saveSoon();
		notify();
		return routes[i];
	}

	function removeRoute(id) {
		const before = routes.length;
		routes = routes.filter((r) => r.id !== id);
		live.delete(id);
		if (routes.length !== before) {
			save();
			notify();
		}
	}

	// ── MIDI (midiRouter target {type: "lfo", lfo, param}) ──
	const logRange = Math.log(RATE_MAX / RATE_MIN);
	/** 0..1 knob position ↔ the LFO's speed (rate in Hz, or cycle length when synced). */
	function speedNorm(l) {
		if (l.sync) return (BEATS.length - 1 - BEATS.indexOf(l.beats)) / (BEATS.length - 1);
		return Math.log(l.rate / RATE_MIN) / logRange;
	}
	function speedPatch(l, v) {
		const t = clamp01(Number(v) || 0);
		if (l.sync) return {beats: BEATS[BEATS.length - 1 - Math.round(t * (BEATS.length - 1))]};
		return {rate: RATE_MIN * Math.exp(t * logRange)};
	}

	/** midiRouter target descriptor: {visible, toggle?, get(), set(v)} (values 0..1), or null. */
	function describe(t) {
		const l0 = lfos.find((x) => x.id === Number(t?.lfo));
		if (!l0) return null;
		const cur = () => lfos.find((x) => x.id === l0.id);
		if (t.param === "rate") {
			return {
				visible: true,
				get: () => (cur() ? speedNorm(cur()) : 0),
				set: (v) => cur() && patchLfo(l0.id, speedPatch(cur(), v)),
			};
		}
		if (t.param === "enabled") {
			return {visible: true, toggle: true, get: () => !!cur()?.enabled, set: (on) => cur() && patchLfo(l0.id, {enabled: !!on})};
		}
		return null;
	}

	function unbindMidi(pred) {
		window.midiRouter?.remove((b) => b.target?.type === "lfo" && pred(b.target));
	}

	function setBpm(bpm) {
		const v = Math.min(300, Math.max(20, num(bpm, settings.bpm)));
		if (v === settings.bpm) return;
		settings.bpm = v;
		saveSoon();
		notify();
	}

	load();

	window.lfos = {
		SHAPES,
		BEATS,
		RATE_MIN,
		RATE_MAX,
		list: () => lfos.slice(),
		get: (id) => lfos.find((l) => l.id === id) || null,
		routes: (lfoId) => (lfoId == null ? routes.slice() : routes.filter((r) => r.lfo === lfoId)),
		route: (id) => routes.find((r) => r.id === id) || null,
		find: (target) => routes.find((r) => sameTarget(r.target, target)) || null,
		addLfo,
		patchLfo,
		removeLfo,
		resetPhase,
		addRoute,
		patchRoute,
		removeRoute,
		get bpm() {
			return settings.bpm;
		},
		setBpm,
		tempo: () => tempo(performance.now()),
		update,
		shapeAt,
		hookAudioKnob,
		describe,
		targetKey,
		live,
		load,
		save,
		clearAll() {
			unbindMidi(() => true);
			lfos = [];
			routes = [];
			live.clear();
			save();
			notify();
		},
		onChange(fn) {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
	};
})();
