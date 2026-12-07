# Scenes

A **scene** is the visual content of the rig. It renders into its own off-screen
surface; the compositor blits that surface into `mainCanvas`, and `mainCanvas`
flows through the existing 19-shader post chain untouched.

Scenes never see the shader chain, and the shader chain never sees scenes. The
only point of contact is one `drawImage` per frame.

```
public/scenes/<id>/index.js   ← your scene
public/scene/                 ← the engine (don't edit to add a scene)
```

Add a scene = create a folder + add one line to [`manifest.js`](manifest.js).

---

## Keys

Digits jump to a scene by its 1-indexed position in [`manifest.js`](manifest.js).
Keystrokes buffer like a vim count: press `1` then `2` within half a second and
it resolves to scene 12, not scene 1 followed by scene 2.

| Keys | Action |
| --- | --- |
| `1` | Scene 1 |
| `1` `2` (within 500ms) | Scene 12 |
| `V` | Toggle the scene param panel |

Taken elsewhere and unavailable: `D` `E` `L` `M` `G` `C`, plus `g` and `Cmd+S`
which are bound at document level inside the library submodule.

---

## A p5 scene

```js
// public/scenes/myscene/index.js
import {Thing} from "./thing.js";        // subfolders are plain ES modules

export const meta = {
	name: "My Scene",
	kind: "p5",
	renderer: "P2D",   // or "WEBGL"
	size: "host",      // "host" follows mainCanvas | [1920, 1080] pins a resolution
	fit: "cover",      // cover | contain | stretch
	smooth: true,      // antialias when the compositor scales this scene
	params: [
		{name: "speed", label: "Speed", min: 0, max: 4, value: 1},
	],
};

export async function setup(ctx) {
	const p = ctx.p;
	p.colorMode(p.HSB, 360, 100, 100, 100);
	ctx.things = [new Thing(p.width / 2, p.height / 2)];
}

export function draw(ctx) {
	const p = ctx.p;
	p.background(0);
	for (const t of ctx.things) t.show(p, ctx.time * ctx.params.speed);
}

export function resize(ctx) {}   // optional — called after an output resize
export function dispose(ctx) {}  // optional — release anything you allocated
```

Only `meta` and `draw` are required.

### `ctx`

One live object, mutated in place. **Read through `ctx` every frame; never
destructure numbers out of it in `setup`** — you'd capture a stale copy. Object
properties (`params`, `audio`) keep a stable identity, so `const {params} = ctx`
in `setup` is fine.

| Field | |
| --- | --- |
| `p` | your p5 instance (`null` for image/video/camera scenes) |
| `width`, `height` | your surface size |
| `frame` | frames since **this scene** started (not the rig's `frameCount`) |
| `time`, `dt` | seconds since this scene started / since last frame (`dt` clamped to 0.1) |
| `params` | your declared params, rendered values (they glide toward `targets`) |
| `targets` | the values last requested by the panel / MIDI / presets |
| `audio` | `bass mid treble energy volume subBass lowMid highMid presence beat beatPulse spectrum` |
| `host` | `{width, height}` of `mainCanvas` — may differ from your surface |
| `id`, `base`, `asset(name)` | your scene id, folder URL, and an asset path helper |

`audio.spectrum` is a `Float32Array(120)` of log-spaced bands (30 Hz → 16 kHz,
bass first), normalised 0–1 with the same AGC as `bass`/`mid`/`treble`. One
band per LED column of half the 240-wide ceiling. It's the same array every
frame — copy it if you need history. [`spectre/`](spectre/) shows how to
smooth it and upload it to a GLSL scene as a texture.

Load assets with `ctx.asset()` so the scene folder stays relocatable:

```js
ctx.img = await new Promise((r) => ctx.p.loadImage(ctx.asset("bg.png"), r));
```

---

## Porting an existing p5 sketch

A standalone p5 `index.html` cannot drop in unchanged — that would need iframes
again. Porting is the standard, documented **instance-mode conversion**, which
is a mechanical find-replace, not a rewrite.

1. Copy the project into `public/scenes/<id>/`, rename its entry to `index.js`.
2. Delete `createCanvas(...)`, `pixelDensity(...)`, `frameRate(...)`,
   `noLoop()` and `windowResized()` — the rig owns all of those.
3. `function setup() {` → `export async function setup(ctx) { const p = ctx.p;`
4. `function draw() {` → `export function draw(ctx) { const p = ctx.p;`
5. Prefix p5 calls with `p.`:
   ```
   \b(background|fill|stroke|noStroke|noFill|rect|ellipse|circle|line|arc|point
   |push|pop|translate|rotate|scale|width|height|mouseX|mouseY|random|noise|map
   |lerp|dist|constrain|color|colorMode|blendMode|text|textSize|textAlign|image
   |beginShape|vertex|endShape|rectMode|ellipseMode|TWO_PI|PI|HALF_PI|CENTER
   |CORNER|CLOSE|HSB|HSL|RGB)\b
   ```
   → `p.$1`. **p5 constants count** (`CENTER`, `HSL`, …): in instance mode they
   live on `p`, not on `window`.
6. `frameCount` → `ctx.frame`, `millis() / 1000` → `ctx.time`.
7. Move top-level state into `ctx` (e.g. `ctx.things`) or module scope. Classes
   and helpers go in sibling files and take `p` as an argument — see
   [`orbit/mover.js`](orbit/mover.js), the reference port.
8. Add `export const meta` and one line in `manifest.js`.

There is deliberately no attempt to fake global mode: `with()` is illegal in
modules, and proxy auto-binding breaks on `this`-sensitive calls.

---

## A GLSL scene

Usually just a `meta` block and a `.frag`:

```js
// public/scenes/myshader/index.js
export const meta = {
	name: "My Shader",
	kind: "glsl",
	frag: "shader.frag",   // vert defaults to /scene/passthrough.vert
	size: [512, 512],      // a quarter of the fragments of a 1024² canvas
	fit: "cover",
	params: [{name: "speed", min: 0, max: 4, value: 1}],
};
```

```glsl
// GLSL ES 1.00 — no #version. Same dialect as library/shaders/, so fragments
// are copy-pasteable in both directions.
precision highp float;
varying vec2 vTexCoord;

uniform vec2  uResolution;
uniform float uTime;
uniform float uFrame;
uniform vec4  uAudio;   // bass, mid, treble, energy
uniform float uBeat;    // decaying 0..1 pulse

uniform float uSpeed;   // one uniform per param: name -> "u" + PascalCase

void main() {
	gl_FragColor = vec4(vec3(sin(vTexCoord.x * 10.0 + uTime * uSpeed)), 1.0);
}
```

`setUniform` on an undeclared uniform is a silent no-op, so a `.frag` may
declare fewer uniforms than the scene has params. Always write `alpha = 1.0`.

A GLSL scene gets its **own** WEBGL p5 instance and its own shader — a
`p5.Shader` throws if used on a second context, so scene shaders can never be
registered with the global `shaderManager`.

---

## Params, the panel, and live control

Press `V` to open the scene panel — a slider per declared param, positioned on
the opposite side of the screen from the shader panel (`E`). It shows and
drives whatever scene is currently active; switching scenes rebuilds it.

Every write ends in `window.sceneParams.set()`, which clamps and persists.
Sliders and audio mappings get there through
`shaderEffects.updateEffectParam("scene", paramName, value)`; MIDI bindings
(see below) call `sceneParams.set()` directly.
`"scene"` is a reserved pseudo-effect name; the guard for it lives at the top
of `updateEffectParam` in [`sketch-shaders.js`](../shaders/sketch-shaders.js)
and routes to `window.sceneParams`, clamping to the param's declared
`min`/`max` and rounding if `integer: true`. An unknown param name is a silent
no-op, same as an unknown shader param.

### Glide

Param changes don't jump: `sceneParams.set()` writes `ctx.targets`, and every
frame the host eases `ctx.params` toward it (~95% of the way after the
**glide** time, frame-rate independent). Your scene keeps reading
`ctx.params`, and the uniforms follow. `sceneParams.get()` returns the target.

- The `glide` row in panel `V` sets the global time (0–2 s, `off` = jump as
  before; double-click resets to 0.25 s). It's stored in `localStorage.vjSceneGlide`.
- Per param, `smooth: <seconds>` in `meta.params` overrides it; `smooth: 0`
  always jumps.
- `bool` and `integer` params always jump.
- LFOs and audio links write with `{immediate: true}` and skip the glide (they
  already shape their own motion).

Scene params deliberately do **not** live in `shaderEffects.effectsConfig`:
`importPanelConfig()` replaces `effectsConfig` wholesale and silently drops
unknown keys, and it runs on every boot. Keeping scene params in a separate
registry means the shader panel's import/export/persist can't touch them, and
vice versa.

### Audio-reactive params

Works exactly like mapping a shader param — `audioKnob.map()` doesn't care
that `"scene"` isn't a real effect:

```js
audioKnob.map("bass", "scene", "speed", 0, 4);
```

The panel shows the same live badge as the shader panel: a green `◉` while
audio is driving the value (slider disabled), which turns into a grey `●`
if you click it to take manual control back.

### MIDI

Each param in panel V has a **MIDI chip** on the right:

| Chip | Meaning | Click |
| --- | --- | --- |
| `MIDI` (grey) | not bound | start learning |
| `TURN…` (orange, pulsing) | listening | cancel (or `Esc`) |
| `CC74` / `C4` (blue) | bound to a knob / an S-1 key | re-learn — `×` unbinds |

While listening, the **first** MIDI message decides the kind of binding:

- **knob (CC)** — 0–127 maps across the param's `min`/`max`.
- **S-1 key** — velocity maps across `min`/`max`; releasing the key restores
  the value from before it went down (a `bool` param is on while held).

Bindings are **per scene** (`<sceneId>.<param>`, stored in `vjSceneNoteMidi`)
and only fire while that scene is on screen — binding `speed` in Plasma does
not drive `speed` in another scene. A knob bound to a scene param wins over
its Roland S-1 preset in `public/midi/s1Midi.js`.

Only one learn is armed at a time, across panel V and the shader panel E.
Shader params in panel E keep their own CC learn (`midiLearn`, keyed
`effect.param`, in `vjMidiLearns`).

Implementation: [`scene/sceneParamMidi.js`](../scene/sceneParamMidi.js) (engine)
and [`scene/midiChip.js`](../scene/midiChip.js) (the chip).

> Migration: panel P (S-1 keys → scene params) was merged into V, and its
> bindings carried over. Old CC learns from V were global by param name; each
> is adopted by a scene the first time a scene declaring that param is shown.

### Persistence and presets

Every param write is saved per scene in `localStorage` (`vjSceneParams.<id>`)
and restored the next time the scene loads, so the look survives a page
reload. The toolbar at the top of panel V:

| | |
| --- | --- |
| preset menu | load a named preset for this scene (`vjScenePresets.<id>`) |
| `save` | save the current values as a preset (prompts for a name) |
| `del` | delete the selected preset |
| `reset` | every param back to its `meta.params` default |
| `copy` | copy the current values as JSON — paste them into `meta.params` once you've found a look |

Double-click a slider to reset just that param.

---

## Hot reload

With `npm start`, saving a file of the **active** scene — its `index.js` entry,
or any `.frag`/`.vert`/`.glsl` — swaps the scene in place **without reloading
the page**: param values, `ctx.time` and every panel stay as they were.

If the new code fails (GLSL compile error, exception in `setup`), the previous
version stays on screen and the error is shown in red at the top of panel V.
Fix and save again.

Anything else (a sibling `.js` module, an asset, the engine, CSS, HTML) still
triggers a full page reload: sibling modules can't be cache-busted.

---

## Media scenes: image, video, camera

No p5 instance — the surface is the `<img>`/`<video>` element itself.

```js
export const meta = {kind: "image", src: "still.jpg", fit: "contain"};
export const meta = {kind: "video", src: "loop.mp4", fit: "cover", loop: true, muted: true};
export const meta = {kind: "camera", fit: "cover", mirror: true};
```

`src` resolves relative to the scene's own folder (via `ctx.asset()`
internally) — put media files in `public/scenes/media/` (gitignored; keeps
binaries out of the repo) and reference them from there, e.g.
`src: "../media/loop.mp4"`.

Camera scenes need no `src`. When more than one camera is available, a device
picker appears at the top of the scene panel while a camera scene is active;
choosing a device reloads the scene. `getUserMedia` requires a secure
context — `localhost` is fine, a bare LAN IP (`http://<ip>:3301`) is not.

[`camera/index.js`](camera/index.js) is the reference scene for this kind.

---

## Rules the engine enforces for you

You cannot get these wrong; the loader handles them:

- `pixelDensity(1)` is forced after `createCanvas` (p5 otherwise defaults to
  `ceil(devicePixelRatio)`, silently rendering at 4× on retina).
- `noLoop()` — the master `draw()` drives your scene via `redraw()`.
- Readiness — your `draw` is not wired until the instance can actually render.
- Errors — a scene that throws is caught, logged, and quarantined after 5
  failures. It can never freeze the rig.
- Disposal — `p.remove()` on switch, so WebGL contexts don't leak.

## LED ceiling (240×20, strips in pairs)

[`spectre/`](spectre/) renders at the ceiling's native `size: [240, 20]` with
`fit: "stretch"` and `smooth: false`, and quantises to 240×10 logical cells
(`ledColumns`/`ledRows`) because the strips are wired in pairs. To preview it
undistorted, set `CANVAS_CONFIG.ARTWORK_RATIO = 12` (240 / 20) in
[`sketch.js`](../sketch.js). [`flux/`](flux/) has the same `pixelate` toggle.

## Gotchas

- **Media files** belong in `public/scenes/media/`, which is gitignored.
- **`import()` caches by URL** for the page lifetime. Hot reload busts the
  scene's entry module only — which is why a change to a sibling `.js` falls
  back to a full reload.
- **Use `.js`**, never `.mjs` — `.mjs` is missing from the dev server MIME map.
- **Camera permission is per-scene-load**: switching to a camera scene twice
  prompts (or reuses a grant) each time; there's no persistent "keep this
  camera open in the background" mode.
