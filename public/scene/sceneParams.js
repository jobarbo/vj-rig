// sceneParams.js — the single write path for scene parameters.
//
// Deliberately NOT stored in shaderEffects.effectsConfig: importPanelConfig()
// replaces effectsConfig wholesale and silently drops unknown keys (see the
// "scene" guard in sketch-shaders.js#updateEffectParam), and
// loadPersistedPanelConfig() runs at boot — a scene param living there would
// be destroyed on the next panel import/reload.
//
// There is one param namespace at a time: whichever scene is active. This is
// a thin adapter over that scene's ctx.params (built fresh per scene by
// sceneHost). Switching scenes swaps what "scene.<name>" refers to; a
// mapping bound to a param name that doesn't exist on the new scene simply
// no-ops, exactly like updateEffectParam does for an unknown shader param.

const VALUES_KEY = (id) => `vjSceneParams.${id}`;
const PRESETS_KEY = (id) => `vjScenePresets.${id}`;
const PERSIST_DEBOUNCE_MS = 400;

// Glide: param changes ease toward their target instead of jumping. ctx.params
// holds the RENDERED value (what runtimes and scene code read every frame);
// ctx.targets holds the REQUESTED value (what get/snapshot/persist see).
// stepParams() closes the gap once per frame, frame-rate independent.
const GLIDE_KEY = "vjSceneGlide";
const GLIDE_DEFAULT = 0.25; // seconds to cover ~95% of a change
export const GLIDE_MAX = 2;
const clampGlide = (s) => Math.min(GLIDE_MAX, Math.max(0, Number(s) || 0));
let glideSeconds = GLIDE_DEFAULT;
try {
	const raw = localStorage.getItem(GLIDE_KEY);
	if (raw != null && Number.isFinite(Number(raw))) glideSeconds = clampGlide(raw);
} catch (_) {
	/* no storage: keep the default */
}

function readJson(key, fallback) {
	try {
		const raw = localStorage.getItem(key);
		if (!raw) return fallback;
		const v = JSON.parse(raw);
		return v && typeof v === "object" ? v : fallback;
	} catch (_) {
		return fallback;
	}
}

function writeJson(key, value) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch (err) {
		console.warn(`[sceneParams] failed to persist ${key}:`, err);
	}
}

/** Clamp/coerce a raw value against its def. Returns undefined if invalid. */
function coerce(def, value) {
	if (def.type === "bool") return typeof value === "boolean" ? value : Number(value) > 0.5;
	let v = Number(value);
	if (!Number.isFinite(v)) return undefined;
	v = Math.min(def.max ?? 1, Math.max(def.min ?? 0, v));
	if (def.integer) v = Math.round(v);
	return v;
}

/**
 * Persisted values for a scene, validated against its current defs. Used by
 * sceneHost._buildParams at load time, so the last look survives a page reload.
 */
export function readPersistedParams(id, defs) {
	const saved = readJson(VALUES_KEY(id), null);
	const out = {};
	if (!saved) return out;
	for (const def of defs || []) {
		if (!(def.name in saved)) continue;
		const v = coerce(def, saved[def.name]);
		if (v !== undefined) out[def.name] = v;
	}
	return out;
}

/** ctx.targets, or ctx.params for a context built before targets existed. */
const targetsOf = (ctx) => ctx.targets || ctx.params;

/** Glide time for one param: its own `smooth` (seconds) wins over the global one. */
function glideFor(def) {
	if (def.type === "bool" || def.integer) return 0;
	const own = Number(def.smooth);
	return def.smooth != null && Number.isFinite(own) ? Math.max(0, own) : glideSeconds;
}

/**
 * Move ctx.params toward ctx.targets by one frame of dt seconds. Exponential
 * approach with tau = glide / 3, so ~95% of the way after `glide` seconds
 * whatever the frame rate; snaps once the remaining gap is negligible.
 */
export function stepParams(ctx, defs, dt) {
	const targets = ctx?.targets;
	if (!targets || targets === ctx.params) return;
	for (const def of defs || []) {
		const name = def?.name;
		if (!name || !(name in targets)) continue;
		const target = targets[name];
		const cur = ctx.params[name];
		if (cur === target) continue;
		const glide = glideFor(def);
		if (glide <= 0 || typeof target !== "number" || typeof cur !== "number" || !Number.isFinite(cur)) {
			ctx.params[name] = target;
			continue;
		}
		const next = cur + (target - cur) * (1 - Math.exp((-3 * Math.max(0, dt)) / glide));
		const eps = 1e-5 * Math.max(1e-6, Math.abs((def.max ?? 1) - (def.min ?? 0)));
		ctx.params[name] = Math.abs(target - next) < eps ? target : next;
	}
}

let persistTimer = null;
function schedulePersist() {
	clearTimeout(persistTimer);
	persistTimer = setTimeout(() => {
		const cur = activeSlot();
		if (cur) writeJson(VALUES_KEY(cur.def.id), {...targetsOf(cur.ctx)});
	}, PERSIST_DEBOUNCE_MS);
}

function activeSlot() {
	return window.sceneHost?.current || null;
}

function defFor(name) {
	const cur = activeSlot();
	if (!cur) return null;
	return (cur.def.meta?.params || []).find((d) => d.name === name) || null;
}

export const sceneParams = {
	/** Param defs for the currently active scene (empty array if none). */
	defs() {
		const cur = activeSlot();
		return cur ? cur.def.meta?.params || [] : [];
	},

	/** Global glide time in seconds (0 = params jump, as before). */
	get glide() {
		return glideSeconds;
	},

	setGlide(seconds) {
		glideSeconds = clampGlide(seconds);
		try {
			localStorage.setItem(GLIDE_KEY, String(glideSeconds));
		} catch (_) {
			/* not persisted, still applied */
		}
		return glideSeconds;
	},

	/**
	 * Requested value (the glide target), or undefined if there's no active
	 * scene or param. The value being rendered right now is ctx.params[name].
	 */
	get(name) {
		const cur = activeSlot();
		return cur ? targetsOf(cur.ctx)[name] : undefined;
	},

	/**
	 * Clamp and write the target; the rendered value glides there. Pass
	 * {immediate: true} to jump (LFOs and audio links already shape their own
	 * motion). Returns false on an unknown param or no active scene — mirrors
	 * updateEffectParam's silent no-op on an unknown effect/param.
	 */
	set(name, value, {immediate = false} = {}) {
		const cur = activeSlot();
		if (!cur) return false;
		const def = defFor(name);
		if (!def) return false;

		const v = coerce(def, value);
		if (v === undefined) return false;
		const targets = targetsOf(cur.ctx);
		if (targets[name] !== v) {
			targets[name] = v;
			schedulePersist();
		}
		if (immediate || glideFor(def) <= 0) cur.ctx.params[name] = v;
		return true;
	},

	reset(name) {
		const def = defFor(name);
		if (def) this.set(name, def.value ?? def.min ?? 0);
	},

	resetAll() {
		for (const def of this.defs()) this.reset(def.name);
	},

	/** Plain copy of the active scene's current values. */
	snapshot() {
		const cur = activeSlot();
		return cur ? {...targetsOf(cur.ctx)} : {};
	},

	/** Write several values at once (unknown names are skipped). */
	apply(values) {
		if (!values || typeof values !== "object") return;
		for (const [k, v] of Object.entries(values)) this.set(k, v);
	},

	// -------------------------------------------------------------- presets
	// Per scene, in localStorage under vjScenePresets.<id>: {name: values}.

	presets() {
		const cur = activeSlot();
		return cur ? readJson(PRESETS_KEY(cur.def.id), {}) : {};
	},

	savePreset(name) {
		const cur = activeSlot();
		if (!cur || !name) return false;
		const all = readJson(PRESETS_KEY(cur.def.id), {});
		all[name] = this.snapshot();
		writeJson(PRESETS_KEY(cur.def.id), all);
		return true;
	},

	loadPreset(name) {
		const values = this.presets()[name];
		if (!values) return false;
		this.apply(values);
		return true;
	},

	deletePreset(name) {
		const cur = activeSlot();
		if (!cur) return;
		const all = readJson(PRESETS_KEY(cur.def.id), {});
		delete all[name];
		writeJson(PRESETS_KEY(cur.def.id), all);
	},
};

window.sceneParams = sceneParams;
