// Tests for public/midi/midiRouter.js + its facades (s1Midi, sceneMidi,
// sceneParamMidi) and public/midi/perform.js, run against the real files in a
// fake browser context.  npm run test:midi
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
// the two scene facades are ES modules without imports: strip `export` and give
// each its own scope (as a module has) to run them as scripts
const asScript = (code) => `(function () {\n${code.replace(/^export /gm, "")}\n})();`;

const CC = (cc, v, ch = 2) => [0xb0 | ch, cc, v];
const ON = (n, vel = 100, ch = 2) => [0x90 | ch, n, vel];
const OFF = (n, ch = 2) => [0x80 | ch, n, 0];
const PC = (pattern) => [0xc0 | 15, pattern - 1];
const POLY_AT = (n, v, ch = 2) => [0xa0 | ch, n, v];
const CHAN_AT = (v, ch = 2) => [0xd0 | ch, v];

/** Fresh fake browser with the rig's globals; `store` seeds localStorage. */
function rig({store = {}, perform = false} = {}) {
	const ls = new Map(Object.entries(store).map(([k, v]) => [k, JSON.stringify(v)]));
	const effectsConfig = {
		pixelSort: {enabled: false, threshold: 0.5, sortAmount: 2, invert: 0, sampleCount: 8},
		symmetry: {enabled: false, rotationSpeed: 1, rotationStartingAngle: 0, translationSpeedX: 1, translationSpeedY: 1, timeMultiplier: 0.01},
		chromatic: {enabled: false, amount: 0.2, noiseScale: 1},
		pixelGrid: {enabled: false, gridSize: [8, 8]},
	};
	const sceneValues = {plasma: {speed: 1, scale: 2}, flux: {warp: 0.5}};
	const sceneDefs = {
		plasma: [
			{name: "speed", min: 0, max: 4},
			{name: "scale", min: 0, max: 10},
		],
		flux: [{name: "warp", min: 0, max: 1}],
	};
	const ctx = {
		console: {log() {}, warn: console.warn},
		performance: {now: () => Date.now()},
		localStorage: {
			getItem: (k) => (ls.has(k) ? ls.get(k) : null),
			setItem: (k, v) => ls.set(k, String(v)),
			removeItem: (k) => ls.delete(k),
		},
		navigator: {},
		setTimeout,
		clearTimeout,
		effectsConfig,
		saves: 0,
		reinits: 0,
	};
	ctx.window = ctx;
	ctx.shaderEffects = {
		effectsConfig,
		setEffectEnabled(name, on) {
			effectsConfig[name].enabled = on;
		},
		updateEffectParam(name, param, value) {
			if (effectsConfig[name] && effectsConfig[name][param] !== undefined) effectsConfig[name][param] = value;
		},
		reorderEffects(order) {
			const next = {};
			for (const n of order) if (effectsConfig[n]) next[n] = effectsConfig[n];
			for (const n of Object.keys(effectsConfig)) if (!next[n]) next[n] = effectsConfig[n];
			for (const n of Object.keys(effectsConfig)) delete effectsConfig[n];
			Object.assign(effectsConfig, next);
			ctx.reinits++;
		},
		savePersistedPanelConfig() {
			ctx.saves++;
		},
	};
	ctx.sceneHost = {
		currentId: "plasma",
		manifest: [{id: "plasma"}, {id: "flux"}],
		_cb: [],
		onChange(fn) {
			this._cb.push(fn);
		},
		async switchTo(id) {
			this.currentId = id;
			this._cb.forEach((f) => f());
			return true;
		},
	};
	ctx.sceneParams = {
		defs: () => sceneDefs[ctx.sceneHost.currentId] || [],
		get: (n) => sceneValues[ctx.sceneHost.currentId]?.[n],
		set: (n, v) => {
			if (!sceneValues[ctx.sceneHost.currentId] || !(n in sceneValues[ctx.sceneHost.currentId])) return false;
			sceneValues[ctx.sceneHost.currentId][n] = v;
			return true;
		},
	};
	ctx.sceneValues = sceneValues;
	vm.createContext(ctx);
	vm.runInContext(src("library/utils/knob.js"), ctx);
	vm.runInContext(src("midi/midiRouter.js"), ctx);
	if (perform) vm.runInContext(src("midi/perform.js"), ctx);
	vm.runInContext(src("midi/s1Midi.js"), ctx);
	vm.runInContext(asScript(src("scene/sceneMidi.js")), ctx);
	vm.runInContext(asScript(src("scene/sceneParamMidi.js")), ctx);
	ctx.send = (...msgs) => msgs.forEach((m) => ctx.midiRouter.handleMessage(m));
	ctx.stored = (k) => JSON.parse(ls.get(k) || "null");
	return ctx;
}

// values built in the vm realm have other prototypes: compare as plain JSON
const plain = (x) => JSON.parse(JSON.stringify(x));
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

// ── phase 1: one table, same behaviour ─────────────────────────────────────

test("no old data: factory S-1 maps, saved under vjMidiRouter", () => {
	const r = rig();
	const rows = r.midiRouter.list();
	assert.equal(rows.length, 9); // 8 knobs + CC30's translationSpeedY
	assert.ok(rows.every((b) => b.bank === "global" && b.chan === 2 && b.origin === "s1"));
	assert.equal(r.stored("vjMidiRouter").bindings.length, 9);
});

test("migration: S-1 overrides, unmapped knobs, learns silence presets, keys, scenes", () => {
	const r = rig({
		store: {
			vjS1Maps: {74: null, 71: {effect: "chromatic", param: "amount", outMin: 0, outMax: 2}},
			vjMidiLearns: [
				{cc: 3, channel: 2, effect: "chromatic", param: "noiseScale", outMin: 0, outMax: 5},
				{cc: 50, channel: 2, effect: "scene", param: "speed"}, // old global scene learn: not an fx binding
			],
			vjS1NoteMaps: {59: {effect: "symmetry", mode: "latch"}},
			vjSceneNoteMidi: [{scene: "plasma", param: "speed", source: "note", note: 60, channel: 2}],
		},
	});
	const L = r.midiRouter.list();
	const on = (cc) => L.filter((b) => b.kind === "cc" && b.num === cc).map((b) => `${b.target.effect}.${b.target.param}`);
	assert.deepEqual(plain(on(74)), []); // explicitly unmapped
	assert.deepEqual(plain(on(71)), ["chromatic.amount"]); // user override
	assert.deepEqual(plain(on(3)), ["chromatic.noiseScale"]); // learn replaced the symmetry preset
	assert.deepEqual(plain(on(30)), ["symmetry.translationSpeedX", "symmetry.translationSpeedY"]); // default + also
	assert.equal(L.filter((b) => b.target.effect === "scene").length, 0);
	const key = L.find((b) => b.kind === "note" && b.num === 59);
	assert.deepEqual(plain([key.target.effect, key.target.param, key.mode]), ["symmetry", "enabled", "latch"]);
	assert.ok(L.some((b) => b.target.type === "scene" && b.target.scene === "plasma" && b.num === 60));
});

test("migration: plasma-only legacy store", () => {
	const r = rig({store: {vjPlasmaMidi: [{param: "scale", source: "cc", cc: 40, channel: 2}]}});
	assert.ok(r.midiRouter.list().some((b) => b.target.type === "scene" && b.target.scene === "plasma" && b.num === 40));
});

test("S-1 knob: 0–127 across the stored range, `also` targets follow", () => {
	const r = rig();
	r.send(CC(71, 127));
	near(r.effectsConfig.pixelSort.sortAmount, 10);
	r.send(CC(30, 0));
	near(r.effectsConfig.symmetry.translationSpeedX, 0.1);
	near(r.effectsConfig.symmetry.translationSpeedY, 0.1);
	r.send(CC(75, 64));
	assert.equal(r.effectsConfig.pixelSort.sampleCount, Math.round(1 + 63 * (64 / 127)));
});

test("S-1 maps only listen on channel 3", () => {
	const r = rig();
	r.send(CC(71, 127, 5));
	near(r.effectsConfig.pixelSort.sortAmount, 2);
});

test("panel E learn binds the next knob (CC only), fixed hint range for checkboxes", () => {
	const r = rig();
	r.midiLearn.startLearn("chromatic", "amount", () => {});
	assert.deepEqual(plain(r.midiLearn.learning), {effect: "chromatic", param: "amount"});
	r.send(ON(64)); // a key doesn't take a knob learn
	assert.ok(r.midiLearn.learning);
	r.send(CC(20, 127));
	assert.equal(r.midiLearn.learning, null);
	assert.ok(r.midiRouter.list().some((b) => b.num === 20 && b.target.effect === "chromatic" && b.live));
	r.midiLearn.startLearn("pixelSort", "invert", null, {type: "bool", outMin: 0, outMax: 1});
	r.send(CC(21, 100));
	assert.equal(r.effectsConfig.pixelSort.invert, 1);
	r.send(CC(21, 10));
	assert.equal(r.effectsConfig.pixelSort.invert, 0);
});

test("learning a knob in panel E silences that knob's panel-M map (as before)", () => {
	const r = rig();
	r.midiLearn.startLearn("chromatic", "amount");
	r.send(CC(71, 0));
	r.send(CC(71, 127));
	near(r.effectsConfig.pixelSort.sortAmount, 2); // untouched
	assert.equal(r.s1Midi.getMap(71).effect, "chromatic");
});

test("array params: one component per binding", () => {
	const r = rig();
	r.midiLearn.startLearn("pixelGrid", "gridSize", null, {index: 1});
	r.send(CC(22, 127));
	assert.deepEqual(plain(r.effectsConfig.pixelGrid.gridSize), [8, 127]); // MIDI-only 1–127 range
});

test("panel E manual override wins over MIDI", () => {
	const r = rig();
	r.midiLiveControl.overrideParam("pixelSort", "sortAmount");
	r.send(CC(71, 127));
	near(r.effectsConfig.pixelSort.sortAmount, 2);
});

test("effect keys: hold restores the previous state, latch flips, two keys on one effect", () => {
	const r = rig();
	r.s1Midi.setNoteMap(60, "chromatic", "hold");
	r.s1Midi.setNoteMap(61, "chromatic", "hold");
	r.s1Midi.setNoteMap(62, "symmetry", "latch");
	r.send(ON(60));
	assert.equal(r.effectsConfig.chromatic.enabled, true);
	r.send(ON(61), OFF(60));
	assert.equal(r.effectsConfig.chromatic.enabled, true, "still held by key 61");
	r.send(OFF(61));
	assert.equal(r.effectsConfig.chromatic.enabled, false);
	r.effectsConfig.chromatic.enabled = true; // switched on elsewhere: a hold key no longer kills it
	r.send(ON(60), OFF(60));
	assert.equal(r.effectsConfig.chromatic.enabled, true);
	r.send(ON(62), OFF(62));
	assert.equal(r.effectsConfig.symmetry.enabled, true);
	r.send(ON(62), OFF(62));
	assert.equal(r.effectsConfig.symmetry.enabled, false);
});

test("panel M / panel E key button: note learn then pick the effect", () => {
	const r = rig();
	let got;
	r.s1Midi.startNoteLearn((n) => (got = n));
	assert.equal(r.s1Midi.isNoteLearning(), true);
	r.send(CC(71, 3)); // knobs don't end a key learn
	r.send(ON(48));
	assert.equal(got, 48);
	r.s1Midi.setNoteMap(48, "pixelGrid", "hold");
	assert.deepEqual(plain(r.s1Midi.listNoteMaps().map((m) => [m.note, m.effect])), [[48, "pixelGrid"]]);
	r.s1Midi.startNoteLearn((n) => (got = n));
	r.s1Midi.cancelNoteLearn();
	assert.equal(got, null);
});

test("panel M: set / range / clear / reset defaults", () => {
	const r = rig();
	r.s1Midi.setMap(24, "chromatic", "amount");
	assert.equal(r.s1Midi.getMap(24).param, "amount");
	r.s1Midi.setMapRange(24, 0, 3);
	r.send(CC(24, 127));
	near(r.effectsConfig.chromatic.amount, 3);
	r.s1Midi.clearMap(71);
	assert.equal(r.s1Midi.getMap(71), null);
	assert.equal(r.s1Midi.isDefaultMap(71), false);
	r.s1Midi.resetMaps();
	assert.equal(r.s1Midi.getMap(71).param, "sortAmount");
	assert.equal(r.s1Midi.getMap(24), null, "reset = factory panel M, custom knobs included (as before)");
});

test("scene params: knob + key, only while the scene is on screen, key restores", () => {
	const r = rig();
	r.sceneParamMidi.startLearn("speed");
	assert.equal(r.sceneParamMidi.learning, "speed");
	r.send(CC(40, 127));
	assert.equal(r.sceneValues.plasma.speed, 4);
	assert.equal(r.sceneParamMidi.chipState("speed").label, "CC40");
	r.sceneParamMidi.startLearn("scale");
	r.send(ON(65, 127));
	assert.equal(r.sceneValues.plasma.scale, 10);
	r.send(OFF(65));
	assert.equal(r.sceneValues.plasma.scale, 2);
	r.sceneHost.currentId = "flux";
	r.send(CC(40, 0));
	assert.equal(r.sceneValues.plasma.speed, 4, "plasma off screen: untouched");
	r.sceneHost.currentId = "plasma";
	r.sceneParamMidi.clear("speed");
	assert.equal(r.sceneParamMidi.binding("speed"), null);
});

test("one learn at a time: chips see only their own", () => {
	const r = rig();
	r.sceneParamMidi.startLearn("speed");
	assert.equal(r.midiLearn.learning, null);
	r.midiLearn.startLearn("chromatic", "amount");
	assert.equal(r.sceneParamMidi.learning, null);
	r.midiLearn.cancelLearn();
	assert.equal(r.midiRouter.learning, null);
});

test("bindings survive a reload", () => {
	const r = rig();
	r.midiLearn.startLearn("chromatic", "amount");
	r.send(CC(20, 1));
	const again = rig({store: {vjMidiRouter: r.stored("vjMidiRouter")}});
	assert.ok(again.midiRouter.list().some((b) => b.num === 20 && b.target.effect === "chromatic"));
});

// ── phase 2: banks per S-1 pattern, pickup, latch, move, presets ───────────

const fxRows = (r, num) => r.midiRouter.list((b) => b.num === num && b.target.type === "fx");

test("banks: learn per pattern, same knob drives a different effect per pattern", () => {
	const r = rig({perform: true});
	r.vjPerform.set("pickup", false);
	r.send(PC(1));
	r.midiLearn.startLearn("symmetry", "rotationSpeed", null, {outMin: 0, outMax: 10});
	r.send(CC(99, 64));
	r.send(PC(2));
	r.midiLearn.startLearn("chromatic", "noiseScale", null, {outMin: 0, outMax: 10});
	r.send(CC(99, 64));
	assert.deepEqual(plain(fxRows(r, 99).map((b) => [b.bank, b.target.effect])), [["1", "symmetry"], ["2", "chromatic"]]);
	const s0 = r.effectsConfig.symmetry.rotationSpeed;
	r.send(CC(99, 127));
	assert.equal(r.effectsConfig.symmetry.rotationSpeed, s0, "pattern 2: symmetry untouched");
	near(r.effectsConfig.chromatic.noiseScale, 10);
	r.send(PC(1), CC(99, 0));
	near(r.effectsConfig.symmetry.rotationSpeed, 0);
	near(r.effectsConfig.chromatic.noiseScale, 10);
});

test("banks: global applies when the pattern has nothing on that control; pattern wins otherwise", () => {
	const r = rig({perform: true});
	r.vjPerform.set("pickup", false);
	r.send(PC(3));
	r.vjPerform.set("learnBank", "global");
	r.midiLearn.startLearn("chromatic", "amount", null, {outMin: 0, outMax: 1});
	r.send(CC(98, 0));
	r.vjPerform.set("learnBank", "pattern");
	r.midiLearn.startLearn("chromatic", "noiseScale", null, {outMin: 0, outMax: 1});
	r.send(CC(98, 0));
	r.send(CC(98, 127));
	near(r.effectsConfig.chromatic.noiseScale, 1);
	near(r.effectsConfig.chromatic.amount, 0); // pattern 3 overrides the global binding
	r.send(PC(4), CC(98, 127));
	near(r.effectsConfig.chromatic.amount, 1); // pattern 4 has nothing: global
});

test("banks: Bank lock freezes the bank; a learn before any pattern change goes global", () => {
	const r = rig({perform: true});
	r.midiLearn.startLearn("chromatic", "amount");
	r.send(CC(97, 1));
	assert.equal(fxRows(r, 97)[0].bank, "global");
	r.send(PC(5));
	r.vjPerform.set("bankLock", true);
	r.send(PC(9));
	assert.equal(r.vjPerform.state.pattern, 5);
	assert.equal(r.vjPerform.state.s1Pattern, 9);
});

test("banks: Unmap all (current pattern) keeps global and other patterns", () => {
	const r = rig({perform: true});
	r.send(PC(2));
	r.midiLearn.startLearn("chromatic", "amount");
	r.send(CC(96, 1));
	r.send(PC(3));
	r.midiLearn.startLearn("chromatic", "amount");
	r.send(CC(96, 1));
	const n = r.midiRouter.list().length;
	assert.equal(r.vjPerform.unmapCurrentPattern(), 1);
	assert.equal(r.midiRouter.list().length, n - 1);
	assert.ok(r.midiRouter.list().some((b) => b.bank === "2"));
});

test("pickup: no jump after another source moved the param; caught when crossed", () => {
	const r = rig({perform: true});
	r.send(CC(71, 100)); // first touch at 79 %: value is 20 % → blocked
	near(r.effectsConfig.pixelSort.sortAmount, 2);
	assert.match(r.vjPerform.status.pickup, /pixelSort\.sortAmount: turn down to 20%/);
	r.send(CC(71, 40)); // 31 %: still above
	near(r.effectsConfig.pixelSort.sortAmount, 2);
	r.send(CC(71, 20)); // 16 %: crossed 20 % → caught
	near(r.effectsConfig.pixelSort.sortAmount, 10 * (20 / 127));
	assert.equal(r.vjPerform.status.pickup, "");
	r.send(CC(71, 90));
	near(r.effectsConfig.pixelSort.sortAmount, 10 * (90 / 127), 1e-9);
	r.effectsConfig.pixelSort.sortAmount = 1; // mouse
	r.send(CC(71, 95));
	near(r.effectsConfig.pixelSort.sortAmount, 1, 1e-9);
	r.vjPerform.set("pickup", false);
	r.send(CC(71, 95));
	near(r.effectsConfig.pixelSort.sortAmount, 10 * (95 / 127));
});

test("latch: keys flip effects; rig controls keep hold; a key held before latch restores", () => {
	const r = rig({perform: true});
	r.s1Midi.setNoteMap(60, "chromatic", "hold");
	r.midiRouter.add({chan: 2, kind: "note", num: 70, target: {type: "rig", param: "presetSave"}});
	r.vjPerform.set("latch", true);
	r.send(ON(60), OFF(60));
	assert.equal(r.effectsConfig.chromatic.enabled, true);
	r.send(ON(60), OFF(60));
	assert.equal(r.effectsConfig.chromatic.enabled, false);
	r.send(ON(70));
	assert.equal(r.vjPerform.state.presetSave, true);
	r.send(OFF(70));
	assert.equal(r.vjPerform.state.presetSave, false, "Save stays momentary under latch");
	r.vjPerform.set("latch", false);
	r.send(ON(60));
	r.vjPerform.set("latch", true);
	r.send(OFF(60));
	assert.equal(r.effectsConfig.chromatic.enabled, false);
});

test("a key held across a pattern change still restores on release", () => {
	const r = rig({perform: true});
	r.send(PC(1));
	r.s1Midi.setNoteMap(61, "symmetry", "hold");
	r.send(ON(61), PC(2), OFF(61));
	assert.equal(r.effectsConfig.symmetry.enabled, false);
});

test("move ↑/↓: last touched effect, global order, only when enabled", () => {
	const r = rig({perform: true});
	r.vjPerform.set("pickup", false);
	const ord = () => Object.keys(r.effectsConfig);
	r.send(CC(71, 10)); // touches pixelSort (disabled)
	assert.equal(r.vjPerform.state.lastTouched, "pixelSort");
	assert.equal(r.vjPerform.moveSelected(1), false, "disabled: does not move");
	r.effectsConfig.chromatic.enabled = true;
	r.s1Midi.setNoteMap(62, "chromatic", "latch");
	r.send(ON(62), OFF(62)); // touch chromatic (now off) → on again
	r.send(ON(62), OFF(62));
	assert.equal(r.effectsConfig.chromatic.enabled, true);
	r.midiRouter.add({chan: 2, kind: "note", num: 72, target: {type: "rig", param: "moveUp"}});
	r.send(ON(72), OFF(72));
	assert.deepEqual(plain(ord()), ["pixelSort", "chromatic", "symmetry", "pixelGrid"], "passes disabled symmetry");
	r.send(ON(72), OFF(72));
	assert.deepEqual(plain(ord()).slice(0, 2), ["chromatic", "pixelSort"]);
	r.send(ON(72), OFF(72));
	assert.equal(ord()[0], "chromatic", "already first");
	assert.ok(r.saves > 0);
});

test("rig learn: learning a pulse doesn't fire it; presets save while Save is held", () => {
	const r = rig({perform: true});
	r.midiRouter.startLearn({type: "rig", param: "preset1"});
	r.send(ON(73), OFF(73));
	assert.equal(r.vjPerform.presets[1], undefined, "learn: no fire");
	r.midiRouter.add({chan: 2, kind: "note", num: 74, target: {type: "rig", param: "presetSave"}});
	r.effectsConfig.symmetry.enabled = true;
	r.send(ON(74), ON(73), OFF(73), OFF(74));
	assert.deepEqual(plain(r.vjPerform.presets[1].enabled), ["symmetry"]);
	r.effectsConfig.symmetry.enabled = false;
	r.effectsConfig.pixelGrid.enabled = true;
	r.send(ON(73), OFF(73));
	assert.equal(r.effectsConfig.symmetry.enabled, true);
	assert.equal(r.effectsConfig.pixelGrid.enabled, false);
	const again = rig({perform: true, store: {vjPerform: r.stored("vjPerform")}});
	assert.ok(again.vjPerform.presets[1], "presets persist");
});

// ── phase 3: looks per S-1 pattern ─────────────────────────────────────────

function setLook(r, first, enabled, scene) {
	r.vjPerform.recall({order: first, enabled, scene});
}

test("looks: saved per pattern, recalled on pattern change (order, effects, scene)", async () => {
	const r = rig({perform: true});
	r.send(PC(1));
	setLook(r, ["symmetry", "chromatic"], ["symmetry", "chromatic"], "plasma");
	r.vjPerform.lookSave();
	r.send(PC(2));
	setLook(r, ["pixelSort"], ["pixelSort"], "flux");
	r.vjPerform.lookSave();
	assert.equal(r.sceneHost.currentId, "flux");
	r.send(PC(1));
	assert.deepEqual(plain(Object.keys(r.effectsConfig).slice(0, 2)), ["symmetry", "chromatic"]);
	assert.deepEqual(plain(Object.keys(r.effectsConfig).filter((n) => r.effectsConfig[n].enabled)), ["symmetry", "chromatic"]);
	assert.equal(r.sceneHost.currentId, "plasma");
	assert.equal(r.vjPerform.status.look, "pattern 1: look recalled");
	r.send(PC(2));
	assert.deepEqual(plain(Object.keys(r.effectsConfig).filter((n) => r.effectsConfig[n].enabled)), ["pixelSort"]);
});

test("looks: no look / follow off leave the visuals; Save held + pattern change stores", () => {
	const r = rig({perform: true});
	r.send(PC(1));
	r.effectsConfig.chromatic.enabled = true;
	r.vjPerform.lookSave();
	r.effectsConfig.chromatic.enabled = false;
	r.effectsConfig.symmetry.enabled = true;
	r.send(PC(4));
	assert.equal(r.effectsConfig.symmetry.enabled, true);
	assert.equal(r.vjPerform.status.look, "pattern 4: no look");
	r.vjPerform.set("lookFollow", false);
	r.send(PC(1));
	assert.equal(r.effectsConfig.symmetry.enabled, true, "follow off");
	r.vjPerform.set("lookFollow", true);
	r.vjPerform.set("presetSave", true);
	r.send(PC(5));
	r.vjPerform.set("presetSave", false);
	assert.ok(r.vjPerform.looks[5], "stored in the pattern landed on");
	assert.equal(r.effectsConfig.symmetry.enabled, true, "storing doesn't recall");
	r.vjPerform.lookClear(5);
	assert.equal(r.vjPerform.looks[5], undefined);
});

test("looks: Bank lock only freezes mappings; scenes optional; held keys rebase to the look", () => {
	const r = rig({perform: true});
	r.send(PC(1));
	setLook(r, [], ["symmetry"], "flux");
	r.vjPerform.lookSave();
	r.send(PC(2));
	setLook(r, [], [], "plasma");
	r.vjPerform.set("bankLock", true);
	r.send(PC(1));
	assert.equal(r.vjPerform.state.pattern, 2);
	assert.equal(r.effectsConfig.symmetry.enabled, true);
	r.vjPerform.set("bankLock", false);
	r.send(PC(2));
	setLook(r, [], [], "plasma");
	r.vjPerform.set("lookScenes", false);
	r.send(PC(1));
	assert.equal(r.sceneHost.currentId, "plasma", "scene kept");
	r.vjPerform.set("lookScenes", true);
	// hold symmetry on (key), switch to a look that has it on, release: stays on
	r.send(PC(2));
	setLook(r, [], [], "plasma");
	r.s1Midi.setNoteMap(63, "symmetry", "hold");
	r.send(ON(63), PC(1), OFF(63));
	assert.equal(r.effectsConfig.symmetry.enabled, true);
});

test("bindings saved before the zoom cleanup follow the rename", () => {
	const r = rig({
		store: {vjMidiRouter: {version: 1, bindings: [{chan: 2, kind: "cc", num: 20, target: {type: "fx", effect: "zoom", param: "zoomOutAmount"}, bank: "global", range: {outMin: 1, outMax: 5}}]}},
	});
	assert.equal(r.midiRouter.list()[0].target.param, "zoomAmount");
	assert.equal(r.stored("vjMidiRouter").bindings[0].target.param, "zoomAmount");
});

test("aftertouch: a knob learn takes poly / channel pressure, continuous, no pickup, own slot", () => {
	const r = rig({perform: true});
	r.midiLearn.startLearn("pixelSort", "threshold", null, {outMin: 0, outMax: 1});
	r.send(POLY_AT(60, 64));
	const b = r.midiRouter.list().find((x) => x.target.param === "threshold" && x.origin === "learn");
	assert.equal(b.kind, "pressure");
	assert.equal(b.num, 60);
	assert.equal(r.midiRouter.controlLabel(b), "AT C4");
	near(r.effectsConfig.pixelSort.threshold, 64 / 127);
	r.effectsConfig.pixelSort.threshold = 0.9; // mouse: pressure still follows (no pickup)
	r.send(POLY_AT(60, 10));
	near(r.effectsConfig.pixelSort.threshold, 10 / 127);
	r.send(POLY_AT(60, 0)); // released
	near(r.effectsConfig.pixelSort.threshold, 0);
	r.send(CC(60, 127)); // CC 60 is another control
	near(r.effectsConfig.pixelSort.threshold, 0);

	r.midiLearn.startLearn("chromatic", "amount", null, {outMin: 0, outMax: 2});
	r.send(CHAN_AT(127));
	const c = r.midiRouter.list().find((x) => x.target.effect === "chromatic" && x.origin === "learn");
	assert.equal(c.kind, "pressure");
	assert.equal(r.midiRouter.controlLabel(c), "AT");
	near(r.effectsConfig.chromatic.amount, 2);
	r.send(CHAN_AT(0));
	near(r.effectsConfig.chromatic.amount, 0);
});

// ── LFOs (lfo/lfos.js): {type: "lfo", lfo, param} targets ──────────────────

test("LFO targets: learn a knob on an LFO's speed and a key on its on/off", () => {
	const r = rig({perform: true});
	vm.runInContext(src("lfo/lfos.js"), r);
	const l = r.lfos.addLfo({rate: 1});
	r.midiRouter.startLearn({type: "lfo", lfo: l.id, param: "rate"});
	r.send([0xb0 | 2, 40, 127]); // learned knob follows right away: top = fastest
	near(r.lfos.get(l.id).rate, r.lfos.RATE_MAX);
	r.send([0xb0 | 2, 40, 0]);
	near(r.lfos.get(l.id).rate, r.lfos.RATE_MIN);
	assert.equal(plain(r.midiRouter.list((b) => b.target.type === "lfo"))[0].target.lfo, l.id);
	assert.equal(r.midiRouter.targetKey({type: "lfo", lfo: l.id, param: "rate"}), `lfo:${l.id}.rate`);

	r.midiRouter.startLearn({type: "lfo", lfo: l.id, param: "enabled"});
	r.send([0x90 | 2, 60, 100]); // learn press
	r.send([0x80 | 2, 60, 0]);
	r.lfos.patchLfo(l.id, {enabled: false});
	r.send([0x90 | 2, 60, 100]); // held: on
	assert.equal(r.lfos.get(l.id).enabled, true);
	r.send([0x80 | 2, 60, 0]); // released: back to off
	assert.equal(r.lfos.get(l.id).enabled, false);

	// the LFO goes, its bindings go
	r.lfos.removeLfo(l.id);
	assert.equal(r.midiRouter.list((b) => b.target.type === "lfo").length, 0);
});
