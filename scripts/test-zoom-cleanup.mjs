// Zoom params cleanup (library catalog + ShaderEffects): old configs and old
// param names must give the same zoom as before.  npm test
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

/** The real catalog + ShaderEffects class, no p5 / WebGL needed for configs. */
function lib() {
	const ctx = {console: {log() {}, warn() {}}, performance: {now: () => 0}, window: {}, localStorage: {getItem: () => null, setItem() {}, removeItem() {}}};
	ctx.window = ctx;
	vm.createContext(ctx);
	vm.runInContext(src("library/shaders/catalog.js") + "\n;globalThis.CATALOG = SHADER_CATALOG;", ctx);
	vm.runInContext(src("library/utils/shaderEffects.js") + "\n;globalThis.SE = ShaderEffects;", ctx);
	return ctx;
}
const make = (ctx, opts) => new ctx.SE({catalog: ctx.CATALOG, defaultStack: ["zoom"], ...opts});

// Both zoom formulas of the shader, in JS (easing 4 = ease-in-out, as the default)
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const tri = (p) => {
	const ph = ((p % 24) + 24) % 24;
	return ph < 12 ? ease(ph / 12) : ease((24 - ph) / 12);
};
const oldZoom = (c, shaderTime) =>
	c.animateZoom > 0.5 ? c.zoomOutAmount + (c.zoomInAmount - c.zoomOutAmount) * tri(shaderTime * c.timeMultiplier * c.zoomSpeed) : c.zoomAmount;
const newZoom = (c, phase) => (c.animateZoom > 0.5 ? c.zoomAmount + c.zoomSwing * tri(phase) : c.zoomAmount);

test("catalog: one base, swing on top, jump-free speed", () => {
	const z = lib().CATALOG.zoom.config;
	assert.deepEqual(plain(Object.keys(z.uniforms).sort()), ["uAnimateZoom", "uCenter", "uEasingMode", "uOutOfBoundsMode", "uTime", "uZoomAmount", "uZoomSwing"]);
	assert.equal(z.uniforms.uTime, "_phase");
	for (const old of ["zoomOutAmount", "zoomInAmount", "zoomSpeed"]) assert.ok(!(old in z), old);
});

test("old configs → same zoom, every frame (animated, frozen, static)", () => {
	const ctx = lib();
	const cases = [
		{zoomAmount: 1, zoomSpeed: 0.8, zoomOutAmount: 2.25, zoomInAmount: 4.5, animateZoom: 1, timeMultiplier: 0.5}, // animated
		{zoomAmount: 0, zoomSpeed: 0.8, zoomOutAmount: 2.25, zoomInAmount: 4.5, animateZoom: 1, timeMultiplier: 0}, // vj-rig: frozen
		{zoomAmount: 1.7, zoomSpeed: 0.8, zoomOutAmount: 2.25, zoomInAmount: 4.5, animateZoom: 0, timeMultiplier: 0.3}, // static
		{zoomAmount: 1, zoomSpeed: 2, zoomOutAmount: 5, zoomInAmount: 1.5, animateZoom: 1, timeMultiplier: 0.25}, // in < out
	];
	for (const old of cases) {
		const c = ctx.CATALOG.zoom.migrate({...old});
		let phase = 0;
		for (let f = 0, t = 0; f < 400; f++, t += 0.037) {
			near(newZoom(c, phase), oldZoom(old, t), 1e-9);
			phase += 0.037 * c.timeMultiplier; // updatePhaseAccumulators
		}
	}
});

test("sketch overrides with the old names (vj-rig used {zoomAmount: 0, animateZoom: 1})", () => {
	const ctx = lib();
	const se = make(ctx, {overrides: {zoom: {zoomAmount: 0.0, animateZoom: 1.0, outOfBoundsMode: 2.0}}});
	const z = se.effectsConfig.zoom;
	assert.deepEqual(plain([z.zoomAmount, z.animateZoom, z.zoomSwing, z.timeMultiplier, z.outOfBoundsMode]), [2.25, 0, 2.25, 0, 2]);
	const fresh = make(ctx, {overrides: {zoom: {outOfBoundsMode: 2.0}}}); // new-style override: untouched
	assert.deepEqual(plain([fresh.effectsConfig.zoom.zoomAmount, fresh.effectsConfig.zoom.animateZoom]), [1, 0]);
});

test("saved panel / JSON with the old names are converted, not dropped", () => {
	const ctx = lib();
	const se = make(ctx);
	const ok = se.importPanelConfig({
		version: 1,
		order: ["zoom", "zoom2"],
		effects: {
			zoom: {enabled: true, zoomAmount: 1, zoomSpeed: 0.8, zoomOutAmount: 3, zoomInAmount: 6, animateZoom: 1, timeMultiplier: 0.5, easingMode: 1, center: [0.4, 0.6]},
			zoom2: {enabled: false, pass: "zoom", zoomAmount: 1.5, zoomOutAmount: 2.25, zoomInAmount: 4.5, animateZoom: 0, timeMultiplier: 0},
		},
	});
	assert.ok(ok);
	const z = se.effectsConfig.zoom;
	assert.deepEqual(plain([z.zoomAmount, z.zoomSwing, z.animateZoom, z.timeMultiplier, z.easingMode, z.center]), [3, 3, 1, 0.4, 1, [0.4, 0.6]]);
	assert.ok(!("zoomOutAmount" in z));
	assert.equal(z.uniforms.uTime, "_phase");
	assert.deepEqual(plain([se.effectsConfig.zoom2.zoomAmount, se.effectsConfig.zoom2.animateZoom]), [1.5, 0]);
});

test("old names written at runtime (audioKnob.map / MIDI in other sketches)", () => {
	const ctx = lib();
	const se = make(ctx);
	const z = se.effectsConfig.zoom;
	z.zoomAmount = 2;
	z.zoomSwing = 2; // old min 2, max 4
	se.updateEffectParam("zoom", "zoomOutAmount", 3);
	assert.deepEqual(plain([z.zoomAmount, z.zoomSwing]), [3, 1], "base moves, the old max stays at 4");
	se.updateEffectParam("zoom", "zoomInAmount", 6);
	assert.equal(z.zoomSwing, 3);
	se.updateEffectParam("zoom", "zoomSpeed", 1.5);
	assert.equal(z.timeMultiplier, 1.5);
	se.updateEffectParam("zoom", "nope", 1);
	assert.ok(!("nope" in z));
});

test("vj-rig: its zoom override, audio link and MIDI bindings use the new names", () => {
	assert.match(src("shaders/sketch-shaders.js"), /zoom: \{zoomAmount: 2\.25, animateZoom: 0\.0, zoomSwing: 2\.25/);
	assert.match(src("audio/audioLinks.js"), /effect: "zoom", param: "zoomAmount"/);
});
