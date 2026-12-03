// stack — a pile of identical flat shapes (ellipse or rect) at the same spot. At scatter 0 it reads as
// one shape; raising `scatter` pulls the layers under the top one out of the
// pile (the top one never moves). Kept simple on purpose: the ceiling is low
// resolution and the post FX add the detail. Animate it with an LFO / the
// sound on `scatter` or `rotation`.

export const meta = {
	name: "Stack",
	kind: "glsl",
	frag: "stack.frag",
	size: [512, 512],
	fit: "cover",
	smooth: true,
	flipY: false,
	params: [
		{name: "shape", label: "Shape (ellipse / rect)", min: 0, max: 1, value: 1, integer: true},
		{name: "count", label: "Layers", min: 1, max: 16, value: 8, integer: true},
		{name: "size", label: "Size", min: 0.01, max: 0.5, value: 0.1, step: 0.001},
		{name: "aspect", label: "Aspect (width / height)", min: 0.1, max: 10, value: 1, step: 0.01},
		{name: "scatter", label: "Scatter", min: 0, max: 1, value: 0, step: 0.001},
		{name: "spread", label: "Spread (max distance)", min: 0, max: 1.5, value: 0.4, step: 0.001},
		{name: "seed", label: "Seed (where they go)", min: 0, max: 64, value: 0, integer: true},
		// shake: the layers under the top one jitter; with follow = 1 each one shakes
		// as much as it has been scattered (nothing at scatter 0)
		{name: "shake", label: "Shake", min: 0, max: 0.2, value: 0, step: 0.0001},
		{name: "shakeSpeed", label: "Shake speed (per s)", min: 1, max: 60, value: 15, step: 0.1},
		{name: "shakeFollow", label: "Shake follows scatter", min: 0, max: 1, value: 1, step: 0.001},
		{name: "rotation", label: "Rotation", min: 0, max: 360, value: 0, step: 0.1},
		{name: "fade", label: "Fade lower layers", min: 0, max: 1, value: 0.5, step: 0.001},
		// colours as hue / saturation / brightness: plain numbers, so MIDI / sound / LFO can drive them
		{name: "fillHue", label: "Fill hue", min: 0, max: 360, value: 0, step: 0.1},
		{name: "fillSat", label: "Fill saturation", min: 0, max: 1, value: 0, step: 0.001},
		{name: "fillBright", label: "Fill brightness", min: 0, max: 1, value: 1, step: 0.001},
		{name: "border", label: "Border", type: "bool", value: true},
		{name: "outline", label: "Border width", min: 0, max: 0.05, value: 0.006, step: 0.0001},
		{name: "borderHue", label: "Border hue", min: 0, max: 360, value: 0, step: 0.1},
		{name: "borderSat", label: "Border saturation", min: 0, max: 1, value: 0, step: 0.001},
		{name: "borderBright", label: "Border brightness", min: 0, max: 1, value: 0, step: 0.001},
		{name: "beatAmt", label: "Beat → scatter", min: 0, max: 1, value: 0, step: 0.01},
	],
};
