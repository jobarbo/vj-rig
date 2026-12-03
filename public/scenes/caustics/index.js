// caustics — minimal underwater light: a web of thin bright lines on black.
// Built from the edges of slowly drifting Voronoi cells, bent by a soft wave
// warp. `width` sets how thin the lines are, `glow` the soft halo around them; a second layer
// (`layers` = 2) crosses over the first for the denser, real-water look.
// `mode` 1 / 2 swaps the cells for wavy horizontal / vertical lines that
// squeeze together and spread apart. `scroll` slides everything across the
// lines at a steady rate, like a scanline (negative = other direction).

export const meta = {
	name: "Caustics",
	kind: "glsl",
	frag: "caustics.frag",
	size: [512, 512],
	fit: "cover",
	smooth: true,
	flipY: false,
	params: [
		{name: "mode", label: "Mode (voronoi / horiz / vert)", min: 0, max: 2, value: 0, integer: true},
		{name: "scale", label: "Scale (cells)", min: 1, max: 20, value: 5, step: 0.01},
		{name: "speed", label: "Speed", min: 0, max: 3, value: 0.4, step: 0.001},
		{name: "scroll", label: "Scroll (scanline, lines/s)", min: -4, max: 4, value: 0, step: 0.001},
		{name: "width", label: "Line width", min: 0.002, max: 0.3, value: 0.04, step: 0.001},
		{name: "glow", label: "Halo", min: 0, max: 1, value: 0.3, step: 0.001},
		{name: "warp", label: "Wave warp", min: 0, max: 1, value: 0.35, step: 0.001},
		{name: "layers", label: "Layers", min: 1, max: 2, value: 1, integer: true},
		{name: "level", label: "Brightness", min: 0, max: 2, value: 1, step: 0.001},
		{name: "bg", label: "Background level", min: 0, max: 0.3, value: 0, step: 0.001},
		{name: "hue", label: "Hue", min: 0, max: 360, value: 190, step: 0.1},
		{name: "sat", label: "Saturation", min: 0, max: 1, value: 0, step: 0.001},
		{name: "beatAmt", label: "Beat → brightness", min: 0, max: 1, value: 0, step: 0.01},
	],
};

// Wave phase and scroll position are integrated here, frame by frame, instead
// of `time * speed` in the shader: turning the speed / scroll knob live then
// changes the rate smoothly rather than jumping everything to a new position.
export function draw(ctx, shader) {
	ctx.phase = (ctx.phase || 0) + ctx.dt * ctx.params.speed;
	ctx.scrollPos = (ctx.scrollPos || 0) + ctx.dt * ctx.params.scroll;
	shader.setUniform("uPhase", ctx.phase);
	shader.setUniform("uScrollPos", ctx.scrollPos);
}
