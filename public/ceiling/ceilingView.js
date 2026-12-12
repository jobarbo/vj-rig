// ceilingView.js — 3D preview of the Parking Radio LED ceiling (key P).
//
// The real ceiling: 20 horizontal LED strips of 240 LEDs, in pairs, one pair per
// bay; 10 bays front to back, separated by wooden boards that hide the strips
// up in the cavity; a textured plexi sheet closes the bottom and diffuses the
// light. The rig's final output (after every post FX) is the 240×20 picture
// those strips show: column = LED along a strip, row = strip, the top of the
// frame at the far end of the room (the back wall), as seen from the DJ booth.
//
// Per frame (only while the view is open), sketch.js hands over the output
// canvas: it is scaled down to 240×20 (= what the LEDs get), uploaded as a
// texture, and the plexi shader lights each point of its bay from that bay's
// two strips — every LED a point source `depth` metres above the plexi
// (Lambert: h / (h² + d²)^1.5), the boards stopping light at the bay's edges.
// The ceiling also lights the room: every pixel of the walls, floor and booth
// adds up 16 × 10 glowing ceiling patches (their real colour and distance), so the
// light is continuous and takes the colour of what's above it.
//
// Window at the bottom right. Lazy: sketch.js imports this module the first time P is pressed. Settings
// (diffusion, brightness, flips, view, size) live in localStorage "vjCeilingView".

import * as THREE from "../vendor/three/three.module.js";
import {OrbitControls} from "../vendor/three/addons/controls/OrbitControls.js";

// ── the room (metres) ──
// The main dimensions are settings (⚙ ▸ room): width, height, bay depth;
// the floor in front of the LED ceiling (booth space) is fixed at ROOM.front.
export const LED_COLS = 240; // LEDs per strip
export const LED_ROWS = 20; // strips
const BAYS = LED_ROWS / 2; // one pair of strips per bay
const ROOM = {
	cavity: 0.22, // board height above the plexi: hidden by the plexi, so fixed
	boardDrop: 0, // boards end flush with the plexi (it hides them: only their shadow shows)
	boardThickness: 0.035, front: 2.0,
	stripPos: [0.36, 0.64], // the two strips of a bay, as a fraction of its depth (far → near)
};
const PATCH_COLS = 16; // the room is lit by the ceiling as PATCH_COLS × 10 bays glowing patches
const CAM_MARGIN = 0.08; // the camera keeps this far from walls, floor and ceiling (m)

const STORAGE_KEY = "vjCeilingView";
const DEFAULTS = {
	depth: 0.12, // LED → plexi distance (m): more = more diffuse
	gain: 1.6, // plexi brightness
	spill: 1.0, // how much the ceiling lights the room
	frost: 0.35, // plexi texture
	flipX: false,
	flipY: false, // false: top of the frame = far end of the room
	smooth: true, // output → 240×20: average (true) or nearest pixel (false)
	// room (m)
	roomWidth: 4.5, // across the room = along a strip
	roomHeight: 2.5, // floor → plexi
	bayDepth: 0.6, // front to back, one bay (the LED ceiling is 10 bays long)
	// camera position per view (m, room coordinates: x across, y up, z = 0 at the
	// middle of the LED ceiling, + toward the booth); null = that view's default.
	// The camera z slider shows the distance from the far wall instead.
	cams: {room: null, below: null},
	view: "room", // room | below
	large: false,
	pos: null, // {x, y} top-left in px once dragged (null = bottom right)
	size: null, // {w, h} in px once resized (null = the default / large size)
};
const ROOM_KEYS = ["roomWidth", "roomHeight", "bayDepth"];

function loadSettings() {
	try {
		const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
		delete saved.front; // was a setting, now fixed (ROOM.front)
		return {...DEFAULTS, ...saved, cams: {...DEFAULTS.cams, ...(saved.cams || {})}};
	} catch (_) {
		return {...DEFAULTS, cams: {...DEFAULTS.cams}};
	}
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ── plexi shader ──
const PLEXI_VERT = /* glsl */ `
varying vec2 vPos; // plane-local: x across (-W/2..W/2), y far→near (-L/2..L/2)
void main() {
	vPos = position.xy;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const PLEXI_FRAG = /* glsl */ `
uniform sampler2D uLed; // LED_COLS × LED_ROWS, sRGB, row 0 = far strip
uniform vec2 uRoom; // width, length
uniform float uBays;
uniform vec2 uStrips; // strip positions inside a bay, 0..1 far → near
uniform float uDepth; // LED → plexi (m)
uniform float uGain;
uniform float uFrost;
uniform float uBoard; // board thickness (m): its footprint shows as a shadow line through the plexi
uniform int uTaps; // LEDs summed each side of the closest one
varying vec2 vPos;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}

// light on the plexi from one strip, dz metres away (front/back)
vec3 strip(int row, float x, float dz) {
	ivec2 size = textureSize(uLed, 0);
	float pitch = uRoom.x / float(size.x);
	float c = x / pitch - 0.5; // LED index under this point
	int c0 = int(floor(c + 0.5));
	float h = uDepth;
	float h2dz2 = h * h + dz * dz;
	vec3 sum = vec3(0.0);
	for (int k = -32; k <= 32; k++) {
		if (k < -uTaps || k > uTaps) continue;
		int ci = c0 + k;
		if (ci < 0 || ci >= size.x) continue;
		float dx = (float(ci) - c) * pitch;
		float w = h / pow(h2dz2 + dx * dx, 1.5);
		sum += texelFetch(uLed, ivec2(ci, row), 0).rgb * w;
	}
	// a full white strip right above → 1.0
	return sum * pitch * h * 0.5;
}

void main() {
	float x = vPos.x + 0.5 * uRoom.x;
	float t = clamp((vPos.y + 0.5 * uRoom.y) / uRoom.y, 0.0, 0.99999); // 0 far → 1 near
	float bay = floor(t * uBays);
	float local = fract(t * uBays);
	float bayDepth = uRoom.y / uBays;
	int r0 = int(bay) * 2;
	vec3 col = strip(r0, x, (local - uStrips.x) * bayDepth) + strip(r0 + 1, x, (local - uStrips.y) * bayDepth);
	// light bouncing inside the white cavity: a soft fill of the whole bay
	vec3 fill = (strip(r0, x, bayDepth * 0.5) + strip(r0 + 1, x, bayDepth * 0.5)) * 0.35;
	col += fill;
	// the boards sit flush on the plexi: no LED light gets through where they touch it,
	// only a little that the plastic carries sideways (soft edge ~6 mm)
	float edge = min(local, 1.0 - local) * bayDepth;
	col *= mix(0.12, 1.0, smoothstep(0.5 * uBoard - 0.003, 0.5 * uBoard + 0.003, edge));
	// textured plexi: soft clouds + fine grain
	vec2 p = vec2(x, t * uRoom.y);
	float f = noise(p * 3.0) * 0.6 + noise(p * 9.0) * 0.3 + noise(p * 40.0) * 0.1;
	col *= 1.0 + uFrost * (f - 0.5);
	// the plastic itself, barely visible when the LEDs are off
	col = col * uGain + vec3(0.012);
	gl_FragColor = vec4(col, 1.0);
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`;

// ── light from the ceiling onto the room (prepended to the room materials) ──
const CEILING_LIGHT_GLSL = /* glsl */ `
uniform sampler2D uPatch; // PATCH_COLS × bays, linear RGB, row 0 = far bay
uniform vec4 uCeil; // W, L, H, bay depth
uniform float uSpill;
varying vec3 vCeilPos;
varying vec3 vCeilNormal;
vec3 ceilingLight(vec3 p, vec3 n) {
	ivec2 size = textureSize(uPatch, 0);
	vec2 cell = vec2(uCeil.x / float(size.x), uCeil.w);
	float area = cell.x * cell.y;
	float soft = 0.25 * area; // spreads each patch over its own size: no hot spots up close
	vec3 sum = vec3(0.0);
	for (int bay = 0; bay < 16; bay++) {
		if (bay >= size.y) break;
		for (int k = 0; k < 32; k++) {
			if (k >= size.x) break;
			vec3 c = vec3(-0.5 * uCeil.x + (float(k) + 0.5) * cell.x, uCeil.z, -0.5 * uCeil.y + (float(bay) + 0.5) * cell.y);
			vec3 v = c - p;
			float d2 = dot(v, v) + soft;
			float d = sqrt(d2);
			float cosSurface = max(dot(n, v) / d, 0.0);
			float cosCeiling = max(v.y / d, 0.0); // the plexi emits downward
			sum += texelFetch(uPatch, ivec2(k, bay), 0).rgb * (cosSurface * cosCeiling / d2);
		}
	}
	// a uniform ceiling of radiance L → irradiance ≈ π L on the floor; / π for a Lambert surface
	return sum * area * uSpill / 3.14159265;
}
`;

// ── wall lattice (the white trellis panels) ──
function latticeTexture() {
	const c = document.createElement("canvas");
	c.width = c.height = 128;
	const g = c.getContext("2d");
	g.fillStyle = "#77777f"; // the gaps: the wall behind the trellis, in its shadow
	g.fillRect(0, 0, 128, 128);
	g.fillStyle = "#f2f2f2";
	for (let i = 0; i < 4; i++) {
		g.fillRect(i * 32, 0, 10, 128);
		g.fillRect(0, i * 32, 128, 10);
	}
	const tex = new THREE.CanvasTexture(c);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
	tex.anisotropy = 4;
	return tex;
}

class CeilingView {
	constructor() {
		this.settings = loadSettings();
		this.visible = false;
		this.el = null;
		this.renderer = null;
	}

	// ── UI ──
	_build() {
		if (this.el) return;
		const el = document.createElement("div");
		el.className = "shader-effects-panel ceiling-view is-hidden";
		const sl = (key, label, min, max, step, title, kind) => this._slider(key, label, min, max, step, title, kind);
		el.innerHTML = `
			<div class="shader-effects-panel__header ceiling-view__bar" title="Drag to move · double-click: back to the bottom right">
				<span><span class="shader-effects-panel__title">Plafond 3D</span> <span class="shader-effects-panel__hint">P</span></span>
				<span class="ceiling-view__tools">
					<button type="button" class="shader-effects-panel__apply midi-panel__btn" data-act="view" title="Room view (booth) / looking straight up"></button>
					<button type="button" class="audio-link__btn" data-act="reset" title="Reset the camera of this view">↺</button>
					<button type="button" class="audio-link__btn" data-act="settings" title="Settings">⚙</button>
					<button type="button" class="audio-link__btn" data-act="large" title="Bigger / smaller (back to a standard size)"></button>
					<button type="button" class="audio-link__btn audio-link__btn--remove" data-act="close" title="Close (P)">×</button>
				</span>
			</div>
			<div class="ceiling-view__settings" hidden>
				<details class="midi-panel__section" open>
					<summary class="midi-panel__section-title">light</summary>
					<div class="midi-panel__section-body">
						<div class="ceiling-view__pair">
							${sl("depth", "diffusion", 0.02, 0.3, 0.005, "LED → plexi distance (m): more = softer, wider glow")}
							${sl("gain", "brightness", 0.2, 4, 0.05, "Plexi brightness")}
						</div>
						<div class="ceiling-view__pair">
							${sl("spill", "room light", 0, 3, 0.05, "How much the ceiling lights the walls, boards and floor")}
							${sl("frost", "texture", 0, 1, 0.01, "Plexi texture (soft clouds + grain)")}
						</div>
						<div class="audio-link__row ceiling-view__checks">
							<span class="audio-link__label">mapping</span>
							<label class="audio-link__on" title="Mirror the output left / right on the ceiling"><input type="checkbox" data-key="flipX" />flip ↔</label>
							<label class="audio-link__on" title="Off: top of the frame = far end of the room. On: top = booth end"><input type="checkbox" data-key="flipY" />flip ↕</label>
							<label class="audio-link__on" title="Output → 240×20: average the pixels (on) or take the nearest one (off)"><input type="checkbox" data-key="smooth" />average</label>
						</div>
					</div>
				</details>
				<details class="midi-panel__section" open>
					<summary class="midi-panel__section-title">room · metres</summary>
					<div class="midi-panel__section-body">
						<div class="ceiling-view__triple">
							${sl("roomWidth", "width", 1.5, 10, 0.05, "Across the room = along a strip")}
							${sl("roomHeight", "height", 1.8, 5, 0.05, "Floor → plexi")}
							${sl("bayDepth", "bay", 0.2, 1.5, 0.01, "Bay depth, front to back: the LED ceiling is 10 bays long")}
						</div>
					</div>
				</details>
				<details class="midi-panel__section" open>
					<summary class="midi-panel__section-title">camera · <span data-ref="camView"></span> · metres</summary>
					<div class="midi-panel__section-body">
						<div class="ceiling-view__triple">
							${sl("camX", "x", -5, 5, 0.01, "Left − / right +", "cam")}
							${sl("camY", "y", 0, 5, 0.01, "Height above the floor", "cam")}
							${sl("camZ", "z", 0, 10, 0.01, "Distance from the far wall (the booth is at the other end)", "cam")}
						</div>
					</div>
				</details>
				<div class="audio-link__row ceiling-view__foot">
					<span class="audio-link__readout">drag in the view to orbit · right-drag to pan · wheel to zoom</span>
					<button type="button" class="shader-effects-panel__apply midi-panel__btn" data-act="defaults" title="Light, room and cameras back to their defaults">defaults</button>
				</div>
			</div>
			<div class="ceiling-view__stage"></div>
			<canvas class="ceiling-view__leds" width="${LED_COLS}" height="${LED_ROWS}" title="What the LEDs get: 240 × 20"></canvas>
			<div class="ceiling-view__grip" title="Drag to resize"></div>`;
		document.body.appendChild(el);
		this.el = el;
		this.stage = el.querySelector(".ceiling-view__stage");
		this.ledCanvas = el.querySelector(".ceiling-view__leds");
		this.ledCtx = this.ledCanvas.getContext("2d", {willReadFrequently: true});
		this.settingsEl = el.querySelector(".ceiling-view__settings");

		el.addEventListener("click", (e) => {
			const act = e.target.closest("button")?.dataset.act;
			if (act === "close") this.hide();
			else if (act === "large") this._set({large: this.settings.size ? this.settings.large : !this.settings.large, size: null});
			else if (act === "view") this._set({view: this.settings.view === "room" ? "below" : "room"}, true);
			else if (act === "reset") this._set({cams: {...this.settings.cams, [this.settings.view]: null}}, true);
			else if (act === "settings") {
				this.settingsEl.hidden = !this.settingsEl.hidden;
				this._syncUi();
			}
			else if (act === "defaults") this._set({...DEFAULTS, cams: {...DEFAULTS.cams}, view: this.settings.view, large: this.settings.large, pos: this.settings.pos, size: this.settings.size}, true);
		});
		el.addEventListener("input", (e) => {
			const cam = e.target.dataset.cam;
			if (cam) {
				// camera sliders: move the camera of the current view (kept inside the room)
				if (!this.camera) return;
				const p = this.camera.position.clone();
				const axis = cam.slice(3).toLowerCase();
				p[axis] = Number(e.target.value) - this._camOffset(axis);
				this._moveCamera(p);
				this._saveCamera();
				return;
			}
			const key = e.target.dataset.key;
			if (!key) return;
			this._set({[key]: e.target.type === "checkbox" ? e.target.checked : Number(e.target.value)});
		});
		// keys typed in the view's inputs must not reach the rig's shortcuts
		el.addEventListener("keydown", (e) => e.stopPropagation());
		this._initDragResize();
		window.addEventListener("resize", () => this._place());
		this._syncUi();
	}

	// ── move (title bar) / resize (corner grip) ──
	_initDragResize() {
		const bar = this.el.querySelector(".ceiling-view__bar");
		const grip = this.el.querySelector(".ceiling-view__grip");
		const track = (handle, onMove, onEnd) => {
			handle.addEventListener("pointerdown", (e) => {
				if (e.button !== 0 || e.target.closest("button")) return;
				e.preventDefault();
				handle.setPointerCapture(e.pointerId);
				const r = this.el.getBoundingClientRect();
				const start = {x: e.clientX, y: e.clientY, left: r.left, top: r.top, w: r.width, h: this.stage.getBoundingClientRect().height};
				this.el.classList.add("is-dragging");
				const move = (ev) => onMove(ev.clientX - start.x, ev.clientY - start.y, start);
				const up = () => {
					handle.removeEventListener("pointermove", move);
					handle.removeEventListener("pointerup", up);
					handle.removeEventListener("pointercancel", up);
					this.el.classList.remove("is-dragging");
					onEnd();
				};
				handle.addEventListener("pointermove", move);
				handle.addEventListener("pointerup", up);
				handle.addEventListener("pointercancel", up);
			});
		};
		const save = () => this._set({pos: this.settings.pos, size: this.settings.size});
		track(
			bar,
			(dx, dy, st) => {
				this.settings.pos = {x: st.left + dx, y: st.top + dy};
				this._place();
			},
			save,
		);
		track(
			grip,
			(dx, dy, st) => {
				// keep the top-left corner where it is while the size changes
				this.settings.pos = {x: st.left, y: st.top};
				this.settings.size = {w: Math.max(280, st.w + dx), h: Math.max(120, st.h + dy)};
				this._place();
			},
			save,
		);
		bar.addEventListener("dblclick", (e) => {
			if (!e.target.closest("button")) this._set({pos: null}); // back to the bottom right
		});
	}

	/** Apply the stored position / size, kept inside the window. */
	_place() {
		const el = this.el;
		if (!el) return;
		const {pos, size} = this.settings;
		el.classList.toggle("is-sized", !!size);
		el.style.width = size ? `${Math.min(size.w, window.innerWidth - 8)}px` : "";
		this.stage.style.height = size ? `${size.h}px` : "";
		if (!pos) {
			el.style.left = el.style.top = "";
			el.style.right = el.style.bottom = "";
			return;
		}
		const r = el.getBoundingClientRect();
		const x = Math.min(Math.max(0, pos.x), Math.max(0, window.innerWidth - Math.min(r.width, window.innerWidth)));
		const y = Math.min(Math.max(0, pos.y), Math.max(0, window.innerHeight - 30)); // the title bar stays reachable
		el.style.left = `${x}px`;
		el.style.top = `${y}px`;
		el.style.right = el.style.bottom = "auto";
	}

	/** One slider row, built like the A / O panels' rows (label · range · value). */
	_slider(key, label, min, max, step, title = "", kind = "key") {
		return `<label class="audio-link__row" title="${title}"><span class="audio-link__label">${label}</span><input type="range" class="audio-link__range" data-${kind}="${key}" min="${min}" max="${max}" step="${step}" /><span class="audio-link__value" data-out="${key}"></span></label>`;
	}

	_syncUi() {
		const s = this.settings;
		for (const input of this.el.querySelectorAll("[data-key]")) {
			if (input.type === "checkbox") input.checked = !!s[input.dataset.key];
			else input.value = String(s[input.dataset.key]);
		}
		for (const out of this.el.querySelectorAll("[data-out]")) {
			if (out.dataset.out in s) out.textContent = Number(s[out.dataset.out]).toFixed(2);
		}
		this.el.classList.toggle("is-large", !!s.large);
		this._place();
		this.el.querySelector('[data-act="large"]').textContent = s.large ? "⤡" : "⤢";
		this.el.querySelector('[data-act="settings"]').classList.toggle("is-on", !this.settingsEl.hidden);
		this.el.querySelector('[data-act="view"]').textContent = s.view === "room" ? "salle" : "dessous";
		this.el.querySelector('[data-ref="camView"]').textContent = s.view === "room" ? "salle" : "dessous";
		this._syncCamUi(true);
	}

	/** Camera sliders: ranges = the room's bounds, values = where the camera is now. */
	_syncCamUi(ranges = false) {
		if (!this.el || !this.camera || this.settingsEl.hidden) return;
		const b = this._bounds();
		for (const axis of ["x", "y", "z"]) {
			const key = "cam" + axis.toUpperCase();
			const input = this.el.querySelector(`[data-cam="${key}"]`);
			const o = this._camOffset(axis);
			if (ranges) {
				input.min = String((b.min[axis] + o).toFixed(2));
				input.max = String((b.max[axis] + o).toFixed(2));
			}
			const v = this.camera.position[axis] + o;
			if (document.activeElement !== input) input.value = String(v);
			const out = this.el.querySelector(`[data-out="${key}"]`);
			const txt = v.toFixed(2);
			if (out.textContent !== txt) out.textContent = txt;
		}
	}

	/** Slider value − world coordinate: z is shown from the far wall (world z = 0 is mid-ceiling). */
	_camOffset(axis) {
		return axis === "z" ? (this.settings.bayDepth * BAYS) / 2 : 0;
	}

	_set(changes, recamera = false) {
		const resized = ("large" in changes && changes.large !== this.settings.large) || "size" in changes;
		const rebuild = ROOM_KEYS.some((k) => k in changes && changes[k] !== this.settings[k]);
		Object.assign(this.settings, changes);
		this._persist();
		if (rebuild && this.renderer) {
			this._buildRoom();
			if (!recamera) {
				this._moveCamera(this.camera.position, this.controls.target); // back inside the new walls
				this._saveCamera();
			}
		}
		this._syncUi();
		if (this.plexi) this._applyUniforms();
		if (resized) requestAnimationFrame(() => this._resize());
		if (recamera) this._placeCamera();
	}

	_persist() {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
		} catch (_) {
			/* not persisted */
		}
	}

	// ── 3D scene ──
	_initThree() {
		if (this.renderer) return;
		const renderer = new THREE.WebGLRenderer({antialias: true, powerPreference: "high-performance"});
		renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
		renderer.toneMapping = THREE.ACESFilmicToneMapping;
		renderer.outputColorSpace = THREE.SRGBColorSpace;
		this.stage.appendChild(renderer.domElement);
		this.renderer = renderer;

		const scene = new THREE.Scene();
		scene.background = new THREE.Color(0x050507);
		scene.add(new THREE.AmbientLight(0xffffff, 0.02));
		this.scene = scene;
		this.camera = new THREE.PerspectiveCamera(84, 16 / 9, 0.05, 60); // wide, like the booth cam
		this.controls = new OrbitControls(this.camera, renderer.domElement);
		this.controls.enableDamping = true;
		this.controls.addEventListener("end", () => this._saveCamera());

		// LEDs: what the strips get, updated every frame
		this.ledTex = new THREE.CanvasTexture(this.ledCanvas);
		this.ledTex.colorSpace = THREE.SRGBColorSpace;
		this.ledTex.flipY = false; // texel row 0 = canvas row 0 = far strip
		this.ledTex.minFilter = this.ledTex.magFilter = THREE.NearestFilter;
		this.ledTex.generateMipmaps = false;

		// plexi: one sheet under the whole LED ceiling, facing down
		this.plexi = new THREE.ShaderMaterial({
			vertexShader: PLEXI_VERT,
			fragmentShader: PLEXI_FRAG,
			uniforms: {
				uLed: {value: this.ledTex},
				uRoom: {value: new THREE.Vector2(1, 1)},
				uBays: {value: BAYS},
				uStrips: {value: new THREE.Vector2(...ROOM.stripPos)},
				uDepth: {value: 0.12},
				uGain: {value: 1},
				uFrost: {value: 0.3},
				uBoard: {value: ROOM.boardThickness},
				uTaps: {value: 8},
			},
		});
		this.lattice = latticeTexture();

		// light from the ceiling onto the room: each bay split in PATCH_COLS patches,
		// their average colour (linear) in a small float texture, summed per pixel by
		// every room surface (see ceilingLit)
		this.patchData = new Float32Array(PATCH_COLS * BAYS * 4);
		this.patchTex = new THREE.DataTexture(this.patchData, PATCH_COLS, BAYS, THREE.RGBAFormat, THREE.FloatType);
		this.patchTex.minFilter = this.patchTex.magFilter = THREE.NearestFilter;
		this.ceilUniforms = {
			uPatch: {value: this.patchTex},
			uCeil: {value: new THREE.Vector4(1, 1, 1, 1)}, // W, L, H, bay depth
			uSpill: {value: 1},
		};

		this._buildRoom();
		this._applyUniforms();
		this._placeCamera();
		this._resizeObserver = new ResizeObserver(() => this._resize());
		this._resizeObserver.observe(this.stage);
		this._resize();
	}

	/** Room size from the settings: W across, H floor → plexi, L = the 10 bays, F = booth area. */
	_dims() {
		const s = this.settings;
		return {W: s.roomWidth, H: s.roomHeight, D: s.bayDepth, L: s.bayDepth * BAYS, F: ROOM.front, C: ROOM.cavity};
	}

	/** (Re)build everything that depends on the room's size. */
	_buildRoom() {
		const {W, H, D, L, F, C} = this._dims();
		if (this.room) {
			this.scene.remove(this.room);
			this.room.traverse((o) => {
				o.geometry?.dispose();
				if (o.material && o.material !== this.plexi) {
					o.material.map?.dispose();
					o.material.dispose();
				}
			});
		}
		const room = new THREE.Group();
		this.room = room;
		this.ceilUniforms.uCeil.value.set(W, L, H, D);
		const lit = (params) => this._ceilingLit(new THREE.MeshStandardMaterial(params));
		this.scene.add(room);

		this.plexi.uniforms.uRoom.value.set(W, L);
		const plexi = new THREE.Mesh(new THREE.PlaneGeometry(W, L), this.plexi);
		plexi.rotation.x = Math.PI / 2; // normal down; local +y → world +z (near)
		plexi.position.y = H;
		room.add(plexi);

		// boards between the bays (and at both ends), flush with the top of the plexi
		const wood = lit({color: 0xe9e4dc, roughness: 0.8});
		const boardGeo = new THREE.BoxGeometry(W, C - 0.002, ROOM.boardThickness);
		for (let i = 0; i <= BAYS; i++) {
			const b = new THREE.Mesh(boardGeo, wood);
			b.position.set(0, H + 0.002 + (C - 0.002) / 2, -L / 2 + i * D);
			room.add(b);
		}

		// trellis walls, back wall with the two monitors, floor, the booth
		const wallMat = (repeatX, repeatY) => {
			const map = this.lattice.clone();
			map.repeat.set(repeatX, repeatY);
			map.needsUpdate = true;
			return lit({map, roughness: 0.85});
		};
		const side = new THREE.PlaneGeometry(L + F, H);
		const left = new THREE.Mesh(side, wallMat((L + F) / 0.3, H / 0.3)); // ~7 cm squares
		left.rotation.y = Math.PI / 2;
		left.position.set(-W / 2, H / 2, F / 2);
		const right = new THREE.Mesh(side, left.material);
		right.rotation.y = -Math.PI / 2;
		right.position.set(W / 2, H / 2, F / 2);
		const back = new THREE.Mesh(new THREE.PlaneGeometry(W, H), lit({color: 0xeeeeee, roughness: 0.9}));
		back.position.set(0, H / 2, -L / 2);
		const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, L + F), lit({color: 0x2a2a2e, roughness: 0.95}));
		floor.rotation.x = -Math.PI / 2;
		floor.position.z = F / 2;
		room.add(left, right, back, floor);
		if (F > 0) {
			// plain ceiling over the booth, flush with the bottom of the boards, and the front wall
			const front = new THREE.Mesh(new THREE.PlaneGeometry(W, F), lit({color: 0xdddddd, roughness: 0.9}));
			front.rotation.x = Math.PI / 2;
			front.position.set(0, H - ROOM.boardDrop, L / 2 + F / 2);
			room.add(front);
		}
		const frontWall = new THREE.Mesh(new THREE.PlaneGeometry(W, H), lit({color: 0xeeeeee, roughness: 0.9}));
		frontWall.rotation.y = Math.PI;
		frontWall.position.set(0, H / 2, L / 2 + F);
		room.add(frontWall);
		const black = lit({color: 0x111114, roughness: 0.6});
		for (const sx of [-W / 4, W / 4]) {
			const spk = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.22, 0.25), black);
			spk.position.set(sx, Math.min(1.45, H * 0.6), -L / 2 + 0.2);
			room.add(spk);
		}
		const booth = new THREE.Mesh(new THREE.BoxGeometry(Math.min(2.0, W - 0.4), 0.95, 0.7), black);
		booth.position.set(0, 0.475, L / 2 + Math.min(0.2, Math.max(0, F - 0.4)));
		room.add(booth);

	}

	/**
	 * A room material lit by the ceiling: every pixel adds up the light of the
	 * PATCH_COLS × 10 ceiling patches (each a small Lambert emitter: cos at the
	 * ceiling × cos at the surface / distance², softened by the patch size so the
	 * top of the walls doesn't show hot spots). Continuous, no seams; no shadows.
	 */
	_ceilingLit(material) {
		const uniforms = this.ceilUniforms;
		material.onBeforeCompile = (shader) => {
			Object.assign(shader.uniforms, uniforms);
			shader.vertexShader = "varying vec3 vCeilPos;\nvarying vec3 vCeilNormal;\n" + shader.vertexShader.replace(
				"#include <project_vertex>",
				"#include <project_vertex>\n\tvCeilPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n\tvCeilNormal = normalize(mat3(modelMatrix) * objectNormal);",
			);
			shader.fragmentShader =
				CEILING_LIGHT_GLSL +
				shader.fragmentShader.replace(
					"#include <lights_fragment_end>",
					"#include <lights_fragment_end>\n\treflectedLight.indirectDiffuse += ceilingLight(vCeilPos, normalize(vCeilNormal)) * material.diffuseColor;",
				);
		};
		material.customProgramCacheKey = () => "ceilingLit";
		return material;
	}

	_applyUniforms() {
		const s = this.settings;
		const u = this.plexi.uniforms;
		u.uDepth.value = s.depth;
		u.uGain.value = s.gain;
		u.uFrost.value = s.frost;
		// enough LEDs each side to cover the light cone (~3 × depth), capped at 32
		u.uTaps.value = Math.min(32, Math.ceil((3 * s.depth) / (s.roomWidth / LED_COLS)));
	}

	// ── camera: always inside the room ──
	/** The box the camera may move in: the room minus a margin, under the boards. */
	_bounds() {
		const {W, H, L, F} = this._dims();
		const m = CAM_MARGIN;
		return {
			min: {x: -W / 2 + m, y: m, z: -L / 2 + m},
			max: {x: W / 2 - m, y: H - ROOM.boardDrop - m, z: L / 2 + F - m},
		};
	}

	_clampInto(v, b) {
		v.set(clamp(v.x, b.min.x, b.max.x), clamp(v.y, b.min.y, b.max.y), clamp(v.z, b.min.z, b.max.z));
		return v;
	}

	/** Put the camera at `pos` (and the orbit target at `target`), both kept inside the room. */
	_moveCamera(pos, target = this.controls.target) {
		const b = this._bounds();
		const {H} = this._dims();
		// drop any orbit momentum still gliding (damping), or it would carry the camera off
		pos = pos.clone();
		target = target.clone();
		const damping = this.controls.enableDamping;
		this.controls.enableDamping = false;
		this.controls.update();
		this.controls.enableDamping = damping;
		this.camera.position.copy(this._clampInto(pos.clone(), b));
		// the target may sit on the ceiling (what we look at), not above it
		const t = target.clone();
		t.set(clamp(t.x, b.min.x, b.max.x), clamp(t.y, b.min.y, H), clamp(t.z, b.min.z, b.max.z));
		this.controls.target.copy(t);
		this.camera.lookAt(t);
		this.controls.update();
		this._clampInto(this.camera.position, b);
	}

	_saveCamera() {
		const p = this.camera.position;
		const t = this.controls.target;
		const r = (v) => Math.round(v * 1000) / 1000;
		this.settings.cams = {...this.settings.cams, [this.settings.view]: {x: r(p.x), y: r(p.y), z: r(p.z), tx: r(t.x), ty: r(t.y), tz: r(t.z)}};
		this._persist();
		this._syncCamUi();
	}

	/** Default camera of a view, for the current room. */
	_defaultCamera(view) {
		const {W, H, L, F} = this._dims();
		if (view === "below") {
			// head tilted back under the middle, facing the far end: left stays left,
			// the far end is at the bottom of the view (as when you look up in the room)
			return {pos: new THREE.Vector3(0, 0.3, 0.001), target: new THREE.Vector3(0, H, 0)};
		}
		// the booth camera: at the back of the booth area, looking down the room
		const z = L / 2 + Math.max(0, F - 0.3);
		return {pos: new THREE.Vector3(0, Math.min(1.45, H * 0.6), z), target: new THREE.Vector3(0, H * 0.8, -L / 2 + Math.min(1.0, L / 3))};
	}

	_placeCamera() {
		if (!this.camera) return;
		const view = this.settings.view;
		const {W, H, L} = this._dims();
		if (view === "below") {
			// wide enough, from just above the floor, to take in the whole ceiling (max 120°)
			const dist = H - 0.3;
			const vFit = 2 * Math.atan((1.06 * L) / 2 / dist);
			const hFit = 2 * Math.atan((1.06 * W) / 2 / dist / this.camera.aspect);
			this.camera.fov = Math.min(120, THREE.MathUtils.radToDeg(Math.max(vFit, hFit)));
			this.camera.up.set(0, 0, 1);
		} else {
			this.camera.fov = 84;
			this.camera.up.set(0, 1, 0);
		}
		this.camera.updateProjectionMatrix();
		const saved = this.settings.cams?.[view];
		const def = this._defaultCamera(view);
		const pos = saved ? new THREE.Vector3(saved.x, saved.y, saved.z) : def.pos;
		const target = saved && saved.tx != null ? new THREE.Vector3(saved.tx, saved.ty, saved.tz) : def.target;
		this._moveCamera(pos, target);
		this._syncCamUi(true);
	}

	_resize() {
		if (!this.renderer) return;
		const w = Math.max(1, this.stage.clientWidth);
		const h = Math.max(1, this.stage.clientHeight);
		this.renderer.setSize(w, h, false);
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
	}

	// ── per frame ──
	/** Called by sketch.js right after the output is drawn (same task: the WebGL buffer is still there). */
	frame(source) {
		if (!this.visible || !this.renderer || !source || !source.width) return;
		const s = this.settings;
		const g = this.ledCtx;
		g.save();
		g.imageSmoothingEnabled = !!s.smooth;
		g.imageSmoothingQuality = "high";
		g.setTransform(s.flipX ? -1 : 1, 0, 0, s.flipY ? -1 : 1, s.flipX ? LED_COLS : 0, s.flipY ? LED_ROWS : 0);
		try {
			g.drawImage(source, 0, 0, LED_COLS, LED_ROWS);
		} catch (_) {
			/* source not ready */
		}
		g.restore();
		this.ledTex.needsUpdate = true;
		this._colourLights();
		this.controls.update();
		// orbit / pan / zoom never leave the room
		const b = this._bounds();
		this._clampInto(this.camera.position, b);
		const t = this.controls.target;
		t.set(clamp(t.x, b.min.x, b.max.x), clamp(t.y, b.min.y, this.settings.roomHeight), clamp(t.z, b.min.z, b.max.z));
		this.renderer.render(this.scene, this.camera);
		this._syncCamUi();
	}

	/** Average each ceiling patch (2 strips × 240/PATCH_COLS LEDs), linear RGB, into patchTex. */
	_colourLights() {
		const data = this.ledCtx.getImageData(0, 0, LED_COLS, LED_ROWS).data;
		const lin = this._lin || (this._lin = Float32Array.from({length: 256}, (_, i) => {
			const c = i / 255; // sRGB → linear
			return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		}));
		const out = this.patchData;
		const per = LED_COLS / PATCH_COLS;
		for (let bay = 0; bay < BAYS; bay++) {
			for (let k = 0; k < PATCH_COLS; k++) {
				let r = 0;
				let g = 0;
				let b = 0;
				for (const row of [bay * 2, bay * 2 + 1]) {
					for (let x = Math.round(k * per); x < Math.round((k + 1) * per); x++) {
						const i = (row * LED_COLS + x) * 4;
						r += lin[data[i]];
						g += lin[data[i + 1]];
						b += lin[data[i + 2]];
					}
				}
				const n = 2 * (Math.round((k + 1) * per) - Math.round(k * per));
				const o = (bay * PATCH_COLS + k) * 4;
				out[o] = r / n;
				out[o + 1] = g / n;
				out[o + 2] = b / n;
				out[o + 3] = 1;
			}
		}
		this.patchTex.needsUpdate = true;
		this.ceilUniforms.uSpill.value = this.settings.spill * this.settings.gain;
	}

	// ── panel API (same shape as the rig's panels) ──
	show() {
		this._build();
		this.visible = true;
		this.el.classList.remove("is-hidden");
		this._initThree();
		this._resize();
	}

	hide() {
		this.visible = false;
		this.el?.classList.add("is-hidden");
	}

	toggle() {
		if (this.visible) this.hide();
		else this.show();
	}
}

export const ceilingView = new CeilingView();
window.ceilingView = ceilingView;
