// Tests for public/lfo/lfos.js (LFOs → params), run against the real file in a fake browser.
//   npm run test:lfo
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

function rig({store = {}} = {}) {
	const ls = new Map(Object.entries(store).map(([k, v]) => [k, JSON.stringify(v)]));
	const effectsConfig = {
		chromatic: {enabled: true, amount: 0.5},
		pixelGrid: {enabled: true, gridSize: [8, 8]},
	};
	const sceneValues = {plasma: {speed: 1}};
	const ctx = {
		console: {log() {}, warn: console.warn},
		localStorage: {getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k)},
		performance: {now: () => 0},
		effectsConfig,
		sceneValues,
		setTimeout: () => 0,
		clearTimeout() {},
	};
	ctx.window = ctx;
	ctx.shaderEffects = {
		effectsConfig,
		updateEffectParam(n, p, v) {
			if (effectsConfig[n] && effectsConfig[n][p] !== undefined) effectsConfig[n][p] = v;
		},
	};
	ctx.sceneHost = {currentId: "plasma"};
	ctx.sceneParams = {
		get: (n) => sceneValues[ctx.sceneHost.currentId]?.[n],
		set: (n, v) => sceneValues[ctx.sceneHost.currentId] && (sceneValues[ctx.sceneHost.currentId][n] = v),
	};
	ctx.vjPerform = {state: {lfoDepth: 1}};
	ctx.audioKnob = {overrides: new Set(), getMapping: () => null};
	vm.createContext(ctx);
	vm.runInContext(src("lfo/lfos.js"), ctx);
	ctx.stored = (k) => JSON.parse(ls.get(k) || "null");
	// advance the clock frame by frame (update() caps one frame at 100 ms)
	let t = 0;
	ctx.run = (to) => {
		while (t < to) ctx.lfos.update((t = Math.min(to, t + 16)));
	};
	return ctx;
}

test("shapes over one cycle", () => {
	const {lfos} = rig();
	near(lfos.shapeAt("sine", 0), 0);
	near(lfos.shapeAt("sine", 0.5), 1);
	near(lfos.shapeAt("sine", 0.25), 0.5);
	near(lfos.shapeAt("triangle", 0.25), 0.5);
	near(lfos.shapeAt("triangle", 0.5), 1);
	near(lfos.shapeAt("sawUp", 0.3), 0.3);
	near(lfos.shapeAt("sawDown", 0.3), 0.7);
	assert.equal(lfos.shapeAt("square", 0.2), 1);
	assert.equal(lfos.shapeAt("square", 0.7), 0);
	// random: constant within a cycle, deterministic, in 0..1
	const a = lfos.shapeAt("random", 3.1, 1);
	assert.equal(lfos.shapeAt("random", 3.9, 1), a);
	assert.ok(a >= 0 && a < 1);
	// smooth random: lands on the S&H values at cycle starts
	near(lfos.shapeAt("smooth", 3, 1), a);
	near(lfos.shapeAt("smooth", 4, 1), lfos.shapeAt("random", 4, 1));
});

test("a free LFO drives an fx param across its range, per Hz", () => {
	const r = rig();
	const l = r.lfos.addLfo({shape: "sawUp", rate: 1});
	r.lfos.addRoute({type: "fx", effect: "chromatic", param: "amount"}, {lfo: l.id, outMin: 0, outMax: 2});
	r.lfos.update(0);
	r.run(250); // a quarter cycle at 1 Hz
	near(r.effectsConfig.chromatic.amount, 0.5);
	r.run(500);
	near(r.effectsConfig.chromatic.amount, 1);
	r.lfos.patchLfo(l.id, {phase: 0.25});
	r.lfos.update(500);
	near(r.effectsConfig.chromatic.amount, 1.5);
});

test("default route: first LFO (created), current value ± a quarter of the range", () => {
	const r = rig();
	const route = r.lfos.addRoute({type: "fx", effect: "chromatic", param: "amount"}, {range: {min: 0, max: 1}});
	assert.equal(r.lfos.list().length, 1);
	assert.equal(route.lfo, r.lfos.list()[0].id);
	near(route.outMin, 0.25);
	near(route.outMax, 0.75);
	// same target again: same route
	assert.equal(r.lfos.addRoute({type: "fx", effect: "chromatic", param: "amount"}).id, route.id);
	// near the edge: kept inside the range
	r.effectsConfig.pixelGrid.gridSize = [8, 8];
	const edge = r.lfos.addRoute({type: "fx", effect: "pixelGrid", param: "gridSize", index: 1}, {range: {min: 2, max: 10}});
	near(edge.outMin, 6);
	near(edge.outMax, 10);
});

test("array params, scene params only while that scene is on screen", () => {
	const r = rig();
	const l = r.lfos.addLfo({shape: "square", rate: 1});
	r.lfos.addRoute({type: "fx", effect: "pixelGrid", param: "gridSize", index: 1}, {lfo: l.id, outMin: 2, outMax: 20});
	r.lfos.addRoute({type: "scene", scene: "plasma", param: "speed"}, {lfo: l.id, outMin: 0, outMax: 3});
	r.lfos.update(100);
	assert.deepEqual([...r.effectsConfig.pixelGrid.gridSize], [8, 20]);
	assert.equal(r.sceneValues.plasma.speed, 3);
	r.sceneHost.currentId = "orbit";
	r.sceneValues.plasma.speed = 1;
	r.lfos.update(100);
	assert.equal(r.sceneValues.plasma.speed, 1);
});

test("depth scales around the middle; off / manual override leave the param alone", () => {
	const r = rig();
	const l = r.lfos.addLfo({shape: "square", rate: 1});
	const route = r.lfos.addRoute({type: "fx", effect: "chromatic", param: "amount"}, {lfo: l.id, outMin: 0, outMax: 1});
	r.vjPerform.state.lfoDepth = 0.5;
	r.lfos.update(100); // square high
	near(r.effectsConfig.chromatic.amount, 0.75);
	r.vjPerform.state.lfoDepth = 0;
	r.lfos.update(100);
	near(r.effectsConfig.chromatic.amount, 0.5);
	r.vjPerform.state.lfoDepth = 1;

	r.effectsConfig.chromatic.amount = 0.33;
	r.lfos.patchRoute(route.id, {enabled: false});
	r.lfos.update(100);
	near(r.effectsConfig.chromatic.amount, 0.33);
	r.lfos.patchRoute(route.id, {enabled: true});
	r.lfos.patchLfo(l.id, {enabled: false});
	r.lfos.update(100);
	near(r.effectsConfig.chromatic.amount, 0.33);
	r.lfos.patchLfo(l.id, {enabled: true});
	r.audioKnob.overrides.add("chromatic.amount");
	r.lfos.update(100);
	near(r.effectsConfig.chromatic.amount, 0.33);
	assert.equal(r.lfos.live.get(route.id).paused, true);
});

test("sync: manual BPM without clock, phase-locked to MIDI clock ticks when it runs", () => {
	const r = rig();
	const l = r.lfos.addLfo({shape: "sawUp", sync: true, beats: 4});
	r.lfos.addRoute({type: "fx", effect: "chromatic", param: "amount"}, {lfo: l.id, outMin: 0, outMax: 1});
	r.lfos.setBpm(120); // 4 beats = 2 s
	r.lfos.update(0);
	r.run(1000);
	near(r.effectsConfig.chromatic.amount, 0.5);
	// clock running at 120 BPM, 36 ticks in = 1.5 beats → 1.5 / 4 of a cycle
	r.midiClockOsc = {transport: "running", bpm: 120, tickCount: 36, _lastTickTime: 5000};
	r.lfos.update(5000);
	near(r.effectsConfig.chromatic.amount, 1.5 / 4);
	// half a tick later: interpolated
	const tickMs = 60000 / 120 / 24;
	r.lfos.update(5000 + tickMs / 2);
	near(r.effectsConfig.chromatic.amount, (36.5 / 24) / 4);
	// no tick for over half a second (cable pulled, transport stuck): back to the manual BPM
	r.performance.now = () => 6000;
	assert.equal(r.lfos.tempo().source, "manual");
	r.performance.now = () => 5100;
	assert.equal(r.lfos.tempo().source, "clock");
});

test("persisted, removing an LFO removes its routes, panels see the mapping", () => {
	const r = rig();
	const l = r.lfos.addLfo({name: "wobble"});
	r.lfos.addRoute({type: "fx", effect: "chromatic", param: "amount"}, {lfo: l.id});
	r.lfos.save();
	const saved = r.stored("vjLfos");
	assert.equal(saved.lfos[0].name, "wobble");
	assert.equal(saved.routes.length, 1);

	const again = rig({store: {vjLfos: saved}});
	assert.equal(again.lfos.list()[0].name, "wobble");
	assert.equal(again.lfos.routes().length, 1);
	again.lfos.hookAudioKnob();
	assert.equal(again.audioKnob.getMapping("chromatic", "amount").label, "∿ wobble");
	assert.equal(again.audioKnob.getMapping("chromatic", "other"), null);
	// new ids don't collide with loaded ones
	const l2 = again.lfos.addLfo();
	assert.ok(![l.id, saved.routes[0].id].includes(l2.id));

	again.lfos.removeLfo(l.id);
	assert.equal(again.lfos.routes().length, 0);
	assert.equal(again.stored("vjLfos").routes.length, 0);
});

test("MIDI: a knob sweeps the speed (log Hz, or synced cycle steps), a key flips on/off", () => {
	const r = rig();
	const l = r.lfos.addLfo({rate: 1});
	const rate = r.lfos.describe({type: "lfo", lfo: l.id, param: "rate"});
	rate.set(0);
	near(r.lfos.get(l.id).rate, r.lfos.RATE_MIN);
	rate.set(1);
	near(r.lfos.get(l.id).rate, r.lfos.RATE_MAX, 1e-9);
	rate.set(0.5);
	near(r.lfos.get(l.id).rate, Math.sqrt(r.lfos.RATE_MIN * r.lfos.RATE_MAX), 1e-9);
	near(rate.get(), 0.5); // pickup reads the same scale back
	// synced: knob up = shorter cycle
	r.lfos.patchLfo(l.id, {sync: true});
	rate.set(1);
	assert.equal(r.lfos.get(l.id).beats, r.lfos.BEATS[0]);
	rate.set(0);
	assert.equal(r.lfos.get(l.id).beats, r.lfos.BEATS.at(-1));
	near(rate.get(), 0);

	const on = r.lfos.describe({type: "lfo", lfo: l.id, param: "enabled"});
	assert.equal(on.toggle, true);
	on.set(false);
	assert.equal(r.lfos.get(l.id).enabled, false);
	assert.equal(on.get(), false);
	assert.equal(r.lfos.describe({type: "lfo", lfo: 999, param: "rate"}), null);
	assert.equal(r.lfos.describe({type: "lfo", lfo: l.id, param: "nope"}), null);
});

test("deleting an LFO drops its MIDI bindings, not the others", () => {
	const r = rig();
	const a = r.lfos.addLfo();
	const b = r.lfos.addLfo();
	let bindings = [
		{target: {type: "lfo", lfo: a.id, param: "rate"}},
		{target: {type: "lfo", lfo: b.id, param: "rate"}},
		{target: {type: "rig", param: "lfoDepth"}},
	];
	r.midiRouter = {remove: (pred) => (bindings = bindings.filter((x) => !pred(x)))};
	r.lfos.removeLfo(a.id);
	assert.deepEqual(bindings.map((x) => x.target.lfo ?? x.target.param), [b.id, "lfoDepth"]);
	r.lfos.clearAll();
	assert.deepEqual(bindings.map((x) => x.target.param), ["lfoDepth"]);
});
