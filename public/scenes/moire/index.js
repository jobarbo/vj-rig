// moire — two sets of concentric rings whose centres drift apart: where they
// overlap they interfere (proposal for slot 4: swap it freely).
// Kept simple: the ceiling is low resolution and the post FX add the detail.

export const meta = {
	name: "Moiré",
	kind: "glsl",
	frag: "moire.frag",
	size: [512, 512],
	fit: "cover",
	smooth: true,
	flipY: false,
	params: [
		{name: "frequency", label: "Ring frequency", min: 2, max: 80, value: 10, step: 0.1},
		{name: "offset", label: "Centre offset", min: 0, max: 1, value: 0.2, step: 0.001},
		{name: "speed", label: "Speed", min: 0, max: 4, value: 0.3, step: 0.01},
		{name: "thickness", label: "Line thickness", min: 0.05, max: 0.95, value: 0.5, step: 0.001},
		{name: "beatAmt", label: "Beat → offset", min: 0, max: 1, value: 0, step: 0.01},
	],
};
