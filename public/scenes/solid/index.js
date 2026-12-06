f; // solid — a plain flat background: black, white, or anything in between.
// `white` flips between black and white; `level` is the brightness (0 = black,
// 1 = white) so a MIDI knob / LFO / sound can fade between the two. Hue and
// saturation are there if you want a tinted flat colour, but default to grey.
// Tiny surface on purpose: every pixel is the same.

export const meta = {
	name: "Solid",
	kind: "glsl",
	frag: "solid.frag",
	size: [16, 16],
	fit: "stretch",
	smooth: false,
	flipY: false,
	params: [
		{name: "white", label: "White (off = black)", type: "bool", value: false},
		{name: "level", label: "Level (fade)", min: 0, max: 1, value: 1, step: 0.001},
		{name: "hue", label: "Hue", min: 0, max: 360, value: 0, step: 0.1},
		{name: "sat", label: "Saturation", min: 0, max: 1, value: 0, step: 0.001},
	],
};
