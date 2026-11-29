// Tests for public/audio/audioLinks.js (sound → params), run against the real
// file (and the library's audioKnob for the equivalence check) in a fake browser.
//   npm run test:audio
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const plain = (x) => JSON.parse(JSON.stringify(x));
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

function rig({store = {}, realAudioKnob = false} = {}) {
	const ls = new Map(Object.entries(store).map(([k, v]) => [k, JSON.stringify(v)]));
	const effectsConfig = {
		zoom: {enabled: true, zoomAmount: 1, zoomOutAmount: 1}, // zoomOutAmount: the old engine's target
		pixelSort: {enabled: true, sortAmount: 0, threshold: 0.5},
		chromatic: {enabled: true, amount: 0.2},
		pixelGrid: {enabled: true, gridSize: [8, 8]},
	};
	const sceneValues = {plasma: {speed: 1}};
	const audio = {energy: 0, bass: 0, mid: 0, treble: 0, volume: 0, beat: 0};
	const ctx = {
		console: {log() {}, warn: console.warn},
		localStorage: {getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k)},
		effectsConfig,
		sceneValues,
		audio,
		receiving: true,
		// p5 helpers the library's audioKnob uses
		constrain: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
		map: (v, a, b, c, d, clamp) => {
			let t = (v - a) / (b - a);
			if (clamp) t = Math.min(1, Math.max(0, t));
			return c + (d - c) * t;
		},
	};
	ctx.window = ctx;
	ctx.shaderEffects = {
		effectsConfig,
		updateEffectParam(n, p, v) {
			if (effectsConfig[n] && effectsConfig[n][p] !== undefined) effectsConfig[n][p] = v;
		},
	};
	ctx.audioAnalyzer = {
		update() {},
		getSourceStatus: () => ({receiving: ctx.receiving}),
		get isBeat() {
			return false;
		},
		...Object.fromEntries(["bass", "mid", "treble", "volume", "energy"].map((k) => [k, 0])),
	};
	for (const k of ["bass", "mid", "treble", "volume", "energy"]) Object.defineProperty(ctx.audioAnalyzer, k, {get: () => audio[k]});
	ctx.sceneHost = {currentId: "plasma"};
	ctx.sceneParams = {
		get: (n) => sceneValues[ctx.sceneHost.currentId]?.[n],
		set: (n, v) => sceneValues[ctx.sceneHost.currentId] && (sceneValues[ctx.sceneHost.currentId][n] = v),
	};
	ctx.vjPerform = {state: {audioDepth: 1}};
	vm.createContext(ctx);
	if (realAudioKnob) {
		// the library declares its own `const audioKnob` instance: use that one, as the page does
		vm.runInContext(src("library/utils/audioKnob.js") + "\n;audioKnob.initialized = true; globalThis.__audioKnob = audioKnob;", ctx);
		ctx.ak = ctx.__audioKnob;
	} else {
		ctx.audioKnob = {
			initialized: true,
			enabled: true,
			overrides: new Set(),
			mappings: [],
			clearMappings() {
				this.mappings = [];
			},
			_getAudioValue: (f) => audio[f] ?? 0,
		};
		ctx.ak = ctx.audioKnob;
	}
	vm.runInContext(src("audio/audioLinks.js"), ctx);
	ctx.stored = (k) => JSON.parse(ls.get(k) || "null");
	return ctx;
}

test("defaults = the three links that were hardcoded in sketch.js, saved", () => {
	const r = rig();
	assert.deepEqual(
		plain(r.audioLinks.list().map((l) => [l.feature, l.target.effect, l.target.param])),
		[
			["energy", "zoom", "zoomAmount"], // was zoomOutAmount before the zoom cleanup
			["bass", "pixelSort", "sortAmount"],
			["energy", "pixelSort", "threshold"],
		],
	);
	assert.equal(r.stored("vjAudioLinks").links.length, 3);
});

test("same values as the old audioKnob.map() calls, frame by frame", () => {
	const fresh = rig({realAudioKnob: true}); // new engine, library audioKnob as the source
	const old = rig({realAudioKnob: true}); // old engine: the library's own mappings
	old.ak
		.map("energy", "zoom", "zoomOutAmount", 1.0, 5.4, 0, 1, 1.4, 0.35, 0.92)
		.map("bass", "pixelSort", "sortAmount", 0, 28, 0, 1, 2.2, 0.65)
		.map("energy", "pixelSort", "threshold", 0.55, 0.1, 0, 1, 1.2, 0.35);
	fresh.audioLinks.hookAudioKnob();
	let seed = 7;
	const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
	for (let frame = 0; frame < 200; frame++) {
		const e = rnd();
		const b = rnd();
		for (const r of [old, fresh]) {
			r.audio.energy = e;
			r.audio.bass = b;
			r.ak.update();
		}
		fresh.audioLinks.update();
		// the zoom link now drives zoomAmount (same role as the old zoomOutAmount)
		near(fresh.effectsConfig.zoom.zoomAmount, old.effectsConfig.zoom.zoomOutAmount, 1e-9);
		for (const [fx, p] of [
			["pixelSort", "sortAmount"],
			["pixelSort", "threshold"],
		]) {
			near(fresh.effectsConfig[fx][p], old.effectsConfig[fx][p], 1e-9);
		}
	}
});

test("shaping: ignore below / full at, threshold, curve, invert", () => {
	const r = rig({store: {vjAudioLinks: {links: []}}});
	const l = r.audioLinks.add({type: "fx", effect: "chromatic", param: "amount"}, {outMin: 0, outMax: 1, smooth: 0, feature: "mid"});
	const at = (input, changes = {}) => {
		r.audioLinks.patch(l.id, changes);
		r.audio.mid = input;
		r.audioLinks.update();
		return r.effectsConfig.chromatic.amount;
	};
	near(at(0.5), 0.5);
	near(at(0.1, {inMin: 0.2}), 0); // under the noise floor
	near(at(0.6, {inMin: 0.2, inMax: 0.6}), 1); // full at 60 %
	near(at(0.4), 0.5);
	near(at(0.4, {stepFrom: 0.5}), 0); // half way = threshold: not yet
	near(at(0.5, {stepFrom: 0.5}), 0.5); // 75 % of the zone → (0.75-0.5)/0.5
	near(at(0.4, {stepFrom: 0, exponent: 2}), 0.25);
	near(at(0.4, {exponent: 1, outMin: 1, outMax: 0}), 0.5); // inverted
	near(at(0.6), 0);
});

test("audio depth scales the travel from output min; 0 = params at output min", () => {
	const r = rig({store: {vjAudioLinks: {links: []}}});
	r.audioLinks.add({type: "fx", effect: "chromatic", param: "amount"}, {outMin: 0.2, outMax: 1, smooth: 0});
	r.audio.energy = 1;
	r.vjPerform.state.audioDepth = 0.5;
	r.audioLinks.update();
	near(r.effectsConfig.chromatic.amount, 0.6);
	r.vjPerform.state.audioDepth = 0;
	r.audioLinks.update();
	near(r.effectsConfig.chromatic.amount, 0.2);
});

test("manual control in the panel, no signal, off: the param is left alone", () => {
	const r = rig({store: {vjAudioLinks: {links: []}}});
	const l = r.audioLinks.add({type: "fx", effect: "chromatic", param: "amount"}, {outMin: 0, outMax: 1, smooth: 0});
	r.audio.energy = 1;
	r.ak.overrides.add("chromatic.amount");
	r.audioLinks.update();
	near(r.effectsConfig.chromatic.amount, 0.2);
	r.ak.overrides.clear();
	r.receiving = false;
	r.audioLinks.update();
	near(r.effectsConfig.chromatic.amount, 0.2);
	r.receiving = true;
	r.audioLinks.patch(l.id, {enabled: false});
	r.audioLinks.update();
	near(r.effectsConfig.chromatic.amount, 0.2);
	r.audioLinks.patch(l.id, {enabled: true});
	r.audioLinks.update();
	near(r.effectsConfig.chromatic.amount, 1);
});

test("scene params: only while the scene is on screen", () => {
	const r = rig({store: {vjAudioLinks: {links: []}}});
	r.audioLinks.add({type: "scene", scene: "plasma", param: "speed"}, {outMin: 0, outMax: 4, smooth: 0});
	r.audio.energy = 0.5;
	r.audioLinks.update();
	near(r.sceneValues.plasma.speed, 2);
	r.sceneHost.currentId = "flux";
	r.audio.energy = 1;
	r.audioLinks.update();
	near(r.sceneValues.plasma.speed, 2);
});

test("array params: one component", () => {
	const r = rig({store: {vjAudioLinks: {links: []}}});
	r.audioLinks.add({type: "fx", effect: "pixelGrid", param: "gridSize", index: 1}, {outMin: 8, outMax: 64, smooth: 0});
	r.audio.energy = 1;
	r.audioLinks.update();
	assert.deepEqual(plain(r.effectsConfig.pixelGrid.gridSize), [8, 64]);
});

test("new link: from the current value to the top of the range; one link per param", () => {
	const r = rig({store: {vjAudioLinks: {links: []}}});
	const t = {type: "fx", effect: "chromatic", param: "amount"};
	const l = r.audioLinks.add(t, {range: {min: 0, max: 1}});
	assert.deepEqual(plain([l.feature, l.outMin, l.outMax]), ["energy", 0.2, 1]);
	assert.equal(r.audioLinks.add(t).id, l.id);
	r.effectsConfig.zoom.zoomOutAmount = 5;
	const top = r.audioLinks.add({type: "fx", effect: "zoom", param: "zoomOutAmount"}, {range: {min: 1, max: 5}});
	assert.deepEqual(plain([top.outMin, top.outMax]), [5, 1], "already at the top: goes down");
});

test("edits and removals persist", () => {
	const r = rig();
	const [first] = r.audioLinks.list();
	r.audioLinks.patch(first.id, {inMax: 0.4, feature: "bass"});
	r.audioLinks.remove(r.audioLinks.list()[1].id);
	const again = rig({store: {vjAudioLinks: r.stored("vjAudioLinks")}});
	assert.equal(again.audioLinks.list().length, 2);
	assert.deepEqual(plain([again.audioLinks.list()[0].feature, again.audioLinks.list()[0].inMax]), ["bass", 0.4]);
	again.audioLinks.resetToDefaults();
	assert.equal(again.audioLinks.list().length, 3);
});

test("panels E / S see the links through audioKnob.getMapping (live dot, take control)", () => {
	const r = rig({store: {vjAudioLinks: {links: []}}});
	r.audioLinks.hookAudioKnob();
	r.audioLinks.add({type: "fx", effect: "chromatic", param: "amount"});
	r.audioLinks.add({type: "scene", scene: "plasma", param: "speed"});
	assert.equal(r.ak.getMapping("chromatic", "amount").audioFeature, "energy");
	assert.equal(r.ak.getMapping("zoom", "zoomOutAmount"), null);
	assert.ok(r.ak.getMapping("scene", "speed"));
	r.sceneHost.currentId = "flux";
	assert.equal(r.ak.getMapping("scene", "speed"), null);
});

test("links saved before the zoom cleanup follow the rename, and are re-saved", () => {
	const r = rig({store: {vjAudioLinks: {version: 1, links: [{id: 4, feature: "bass", target: {type: "fx", effect: "zoom", param: "zoomOutAmount"}, outMin: 1, outMax: 3}]}}});
	assert.equal(r.audioLinks.list()[0].target.param, "zoomAmount");
	assert.equal(r.stored("vjAudioLinks").links[0].target.param, "zoomAmount");
});
