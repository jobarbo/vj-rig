// tunnel — rings rushing at the viewer (proposal for slot 3: swap it freely).
// Kept simple: the ceiling is low resolution and the post FX add the detail.

export const meta = {
	name: "Tunnel",
	kind: "glsl",
	frag: "tunnel.frag",
	size: [512, 512],
	fit: "cover",
	smooth: true,
	flipY: false,
	params: [
		{name: "speed", label: "Speed", min: -4, max: 4, value: 0.6, step: 0.01},
		{name: "rings", label: "Ring density", min: 0.5, max: 12, value: 3, step: 0.01},
		{name: "thickness", label: "Ring thickness", min: 0.02, max: 0.98, value: 0.35, step: 0.001},
		{name: "fog", label: "Fog (fade at depth)", min: 0, max: 1, value: 0.6, step: 0.001},
		{name: "beatAmt", label: "Beat → thickness", min: 0, max: 1, value: 0, step: 0.01},
	],
};
