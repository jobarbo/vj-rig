/**
 * Roland S-1 knob / key maps for panel M (key M) and panel E's "key" button.
 *
 * Facade over midiRouter.js, which owns the one binding table and the MIDI
 * listener. The API is the one panel M and the shared library's panel E were
 * written against; everything acts on the bank being edited (vjPerform's
 * Learn bank: current S-1 pattern or global).
 *
 *   knob maps   one effect param per S-1 knob (origin "s1"), CC on channel 3
 *   note maps   one effect on/off per S-1 key, Hold or Latch (origin "note")
 */
(function () {
	const R = () => window.midiRouter;
	const S1_MIDI_CHANNEL = 2;

	const knobRows = (cc, bank = R().learnBank()) =>
		R().list((b) => b.kind === "cc" && b.chan === S1_MIDI_CHANNEL && b.num === cc && b.target.type === "fx" && R().bankOf(b) === bank);

	const noteRows = (note, bank = R().learnBank()) =>
		R().list((b) => b.kind === "note" && b.num === Number(note) && b.target.type === "fx" && b.target.param === "enabled" && R().bankOf(b) === bank);

	/** Panel-M view of a knob: first target + the others as `also`. */
	function getMap(cc) {
		const rows = knobRows(Number(cc));
		if (!rows.length) return null;
		const [first, ...rest] = rows;
		return {
			effect: first.target.effect,
			param: first.target.param,
			outMin: first.range?.outMin ?? 0,
			outMax: first.range?.outMax ?? 1,
			integer: !!first.range?.integer,
			smooth: !!first.smooth,
			also: rest.length ? rest.map((b) => ({effect: b.target.effect, param: b.target.param})) : undefined,
		};
	}

	function setMap(cc, effect, param, rangeOverride) {
		cc = Number(cc);
		if (!effect || !param) {
			R().setS1Map(cc, null);
			return;
		}
		const existing = getMap(cc);
		const keep = existing && existing.effect === effect && existing.param === param;
		const def = R().DEFAULT_MAPS[cc];
		const isDef = def && def.effect === effect && def.param === param;
		const guessed = R().resolveFxRange(effect, param);
		R().setS1Map(cc, {
			effect,
			param,
			outMin: rangeOverride?.outMin ?? (keep ? existing.outMin : isDef ? def.outMin : guessed.outMin),
			outMax: rangeOverride?.outMax ?? (keep ? existing.outMax : isDef ? def.outMax : guessed.outMax),
			integer: rangeOverride?.integer ?? (keep ? existing.integer : isDef ? !!def.integer : !!guessed.integer),
			smooth: keep ? existing.smooth : isDef ? !!def.smooth : param === "rotationStartingAngle",
			also: keep ? existing.also : isDef ? def.also : undefined,
		});
	}

	function setMapRange(cc, outMin, outMax) {
		const map = getMap(cc);
		const min = Number(outMin);
		const max = Number(outMax);
		if (!map || !Number.isFinite(min) || !Number.isFinite(max)) return;
		R().setS1Map(Number(cc), {...map, outMin: min, outMax: max});
	}

	function isDefaultMap(cc) {
		const map = getMap(cc);
		const def = R().DEFAULT_MAPS[cc];
		if (R().learnBank() !== "global") return !map; // patterns have no factory maps
		if (!map && !def) return true;
		if (!map || !def) return false;
		return map.effect === def.effect && map.param === def.param && Number(map.outMin) === Number(def.outMin) && Number(map.outMax) === Number(def.outMax);
	}

	function listShaderTargets() {
		const cfg = typeof shaderEffects !== "undefined" ? shaderEffects.effectsConfig : null;
		if (!cfg) return [];
		const skip = new Set(["uniforms", "enabled", "translationPhaseX", "translationPhaseY", "rotationPhase"]);
		const out = [];
		for (const [effect, params] of Object.entries(cfg)) {
			if (!params || typeof params !== "object") continue;
			for (const [key, val] of Object.entries(params)) {
				if (skip.has(key) || key.startsWith("_") || typeof val !== "number") continue;
				out.push({effect, param: key, value: `${effect}.${key}`, label: `${effect} · ${key}`});
			}
		}
		return out.sort((a, b) => a.label.localeCompare(b.label));
	}

	function listEffectNames() {
		const cfg = typeof shaderEffects !== "undefined" ? shaderEffects.effectsConfig : null;
		return cfg ? Object.keys(cfg).sort((a, b) => a.localeCompare(b)) : [];
	}

	function setNoteMap(note, effect, mode = "hold", chan = S1_MIDI_CHANNEL) {
		const n = Number(note);
		if (!Number.isFinite(n) || n < 0 || n > 127) return;
		const bank = R().learnBank();
		R().remove((b) => noteRows(n, bank).includes(b));
		if (!effect) return;
		R().add({
			chan,
			kind: "note",
			num: n,
			target: {type: "fx", effect, param: "enabled"},
			bank,
			mode: mode === "latch" ? "latch" : "hold",
			origin: "note",
		});
	}

	function clearNoteMap(note) {
		const rows = noteRows(note);
		R().remove((b) => rows.includes(b));
	}

	function getNoteMap(note) {
		const b = noteRows(note)[0];
		return b ? {effect: b.target.effect, mode: b.mode === "latch" ? "latch" : "hold"} : null;
	}

	function listNoteMaps() {
		const bank = R().learnBank();
		return R()
			.list((b) => b.kind === "note" && b.target.type === "fx" && b.target.param === "enabled" && R().bankOf(b) === bank)
			.map((b) => ({note: b.num, effect: b.target.effect, mode: b.mode === "latch" ? "latch" : "hold", label: R().noteLabel(b.num)}))
			.sort((a, b) => a.note - b.note);
	}

	/** Next S-1 key → a Hold binding on the first effect (pick the effect after). */
	function startNoteLearn(onBound) {
		R().startLearn(null, {kinds: ["note"], capture: true}, (msg) => {
			if (!msg) return onBound?.(null);
			const first = listEffectNames()[0] || "";
			if (first) setNoteMap(msg.num, first, "hold", msg.chan);
			onBound?.(msg.num);
		});
	}

	function cancelNoteLearn() {
		if (R().learning?.capture) R().cancelLearn();
	}

	window.s1Midi = {
		S1_MIDI_CHANNEL,
		get S1_CONTROLS() {
			return R().S1_CONTROLS;
		},
		get DEFAULT_MAPS() {
			return R().DEFAULT_MAPS;
		},
		get S1_PRESETS() {
			return R().S1_CONTROLS.map((c) => ({cc: c.cc, ...(R().DEFAULT_MAPS[c.cc] || {})})).filter((p) => p.effect);
		},
		isLikelyS1Port: (name) => R().isLikelyS1Port(name),
		init: () => R().init(),
		getMap,
		setMap,
		setMapRange,
		clearMap: (cc) => setMap(cc, null, null),
		resetMaps: () => R().resetS1Defaults(),
		listShaderTargets,
		listEffectNames,
		noteLabel: (n) => R().noteLabel(n),
		getNoteMap,
		setNoteMap,
		clearNoteMap,
		listNoteMaps,
		startNoteLearn,
		cancelNoteLearn,
		isDefaultMap,
		mappingStatus() {
			let mapped = 0;
			let custom = 0;
			for (const ctrl of R().S1_CONTROLS) {
				if (getMap(ctrl.cc)) {
					mapped++;
					if (!isDefaultMap(ctrl.cc)) custom++;
				}
			}
			return {mapped, custom, total: R().S1_CONTROLS.length};
		},
		getDeviceInfo: () => ({name: R().device.name, inputCount: R().device.inputs, channel: S1_MIDI_CHANNEL + 1}),
		onChange: (fn) => R().onChange(fn),
		getLastActivity: () => ({cc: R().activity.cc, value7: R().activity.value7, at: R().activity.ccAt}),
		getLastNoteActivity: () => ({note: R().activity.note, on: R().activity.noteOn, at: R().activity.noteAt}),
		isNoteLearning: () => !!R().learning?.capture,
	};
})();
