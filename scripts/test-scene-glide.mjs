// Tests for the scene param glide in public/scene/sceneParams.js (targets → rendered values).
//   node --test scripts/test-scene-glide.mjs
import {test} from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "scene", "sceneParams.js");
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

const DEFS = [
	{name: "zoom", min: 0.1, max: 8, value: 2.5},
	{name: "snap", min: 0, max: 10, value: 1, smooth: 0},
	{name: "slow", min: 0, max: 10, value: 0, smooth: 1},
	{name: "count", min: 0, max: 10, value: 2, integer: true},
	{name: "on", type: "bool", value: false},
];

let n = 0;
/** Fresh module + fake browser + one active scene. */
async function rig({glide} = {}) {
	const ls = new Map(glide == null ? [] : [["vjSceneGlide", String(glide)]]);
	globalThis.localStorage = {getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k)};
	const params = Object.fromEntries(DEFS.map((d) => [d.name, d.value]));
	const ctx = {params, targets: {...params}};
	globalThis.window = {sceneHost: {current: {def: {id: "plasma", meta: {params: DEFS}}, ctx}}};
	const mod = await import(`${pathToFileURL(FILE).href}?n=${n++}`);
	const step = (seconds, frames) => {
		for (let i = 0; i < frames; i++) mod.stepParams(ctx, DEFS, seconds / frames);
	};
	return {...mod, ctx, step, ls};
}

test("set moves the target, not the rendered value", async () => {
	const {sceneParams, ctx} = await rig();
	assert.equal(sceneParams.glide, 0.25);
	sceneParams.set("zoom", 6);
	assert.equal(sceneParams.get("zoom"), 6);
	assert.equal(ctx.params.zoom, 2.5);
	assert.deepEqual(sceneParams.snapshot().zoom, 6);
});

test("~95% of the way after the glide time, whatever the frame rate", async () => {
	for (const frames of [15, 60, 240]) {
		const {sceneParams, ctx, step} = await rig();
		sceneParams.set("zoom", 6.5);
		step(0.25, frames);
		near((ctx.params.zoom - 2.5) / 4, 0.95, 0.002);
	}
});

test("lands exactly on the target", async () => {
	const {sceneParams, ctx, step} = await rig();
	sceneParams.set("zoom", 6);
	step(3, 180);
	assert.equal(ctx.params.zoom, 6);
});

test("immediate, smooth: 0, integer and bool params jump", async () => {
	const {sceneParams, ctx} = await rig();
	sceneParams.set("zoom", 7, {immediate: true});
	assert.equal(ctx.params.zoom, 7);
	sceneParams.set("snap", 9);
	assert.equal(ctx.params.snap, 9);
	sceneParams.set("count", 7.4);
	assert.equal(ctx.params.count, 7);
	sceneParams.set("on", true);
	assert.equal(ctx.params.on, true);
});

test("a param's own smooth overrides the global glide", async () => {
	const {sceneParams, ctx, step} = await rig();
	sceneParams.set("slow", 10);
	step(0.25, 15);
	assert.ok(ctx.params.slow < 6, `slow glide too fast: ${ctx.params.slow}`);
	step(0.75, 45);
	near(ctx.params.slow, 9.5, 0.01);
});

test("global glide 0 jumps; setGlide clamps and persists", async () => {
	const {sceneParams, ctx, ls} = await rig({glide: 0});
	assert.equal(sceneParams.glide, 0);
	sceneParams.set("zoom", 5);
	assert.equal(ctx.params.zoom, 5);
	assert.equal(sceneParams.setGlide(9), 2);
	assert.equal(ls.get("vjSceneGlide"), "2");
	assert.equal(sceneParams.setGlide(-1), 0);
});

test("a context without targets still works (writes straight through)", async () => {
	const {sceneParams, ctx} = await rig();
	delete ctx.targets;
	sceneParams.set("zoom", 4);
	assert.equal(ctx.params.zoom, 4);
	assert.equal(sceneParams.get("zoom"), 4);
});
