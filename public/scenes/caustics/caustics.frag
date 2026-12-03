// GLSL ES 1.00 — same dialect as library/shaders/. No #version directive.
// Caustics: thin bright lines along the edges of drifting Voronoi cells
// (F2 - F1), bent by a sine warp. Black background, one colour.
precision highp float;

varying vec2 vTexCoord;

uniform vec2 uResolution;
uniform float uTime;
uniform float uBeat;

uniform float uScale;
uniform float uSpeed;
uniform float uWidth;
uniform float uGlow;   // halo around the lines, 0 = crisp only
uniform float uWarp;
uniform float uMode;   // 0 voronoi, 1 horizontal bands, 2 vertical bands
uniform float uPhase;     // integrated speed (index.js)
uniform float uScrollPos; // integrated scroll, in lines (index.js)
uniform float uLayers;
uniform float uLevel;
uniform float uBg;
uniform float uHue;
uniform float uSat;
uniform float uBeatAmt;

const float TAU = 6.2831853;

vec2 hash2(vec2 p) {
	p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
	return fract(sin(p) * 43758.5453);
}

vec3 hsb(float hueDeg, float s, float b) {
	vec3 k = clamp(abs(mod(hueDeg / 60.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
	return max(b, 0.0) * mix(vec3(1.0), k, clamp(s, 0.0, 1.0));
}

// distance between nearest and second-nearest cell point: ~0 on the edges
float edge(vec2 p, float t) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	float f1 = 8.0;
	float f2 = 8.0;
	for (int y = -1; y <= 1; y++) {
		for (int x = -1; x <= 1; x++) {
			vec2 g = vec2(float(x), float(y));
			vec2 h = hash2(i + g);
			vec2 o = 0.5 + 0.4 * sin(t + TAU * h);
			float d = length(g + o - f);
			if (d < f1) { f2 = f1; f1 = d; }
			else if (d < f2) { f2 = d; }
		}
	}
	return f2 - f1;
}

// wavy parallel lines running along x: a few travelling sines bend each line,
// and since the bend also depends on y, neighbouring lines squeeze together
// and spread apart like light under a moving surface. ~0 on a line.
float bands(vec2 p, float t) {
	float y = p.y;
	y += 0.30 * sin(p.x * 0.9 + t * 1.0 + p.y * 0.6);
	y += 0.18 * sin(p.x * 1.7 - t * 0.8 + p.y * 1.1 + 1.3);
	y += 0.10 * sin(p.x * 3.1 + t * 1.3 - p.y * 0.4 + 4.1);
	float f = fract(y);
	return min(f, 1.0 - f) * 0.8;
}

float lines(vec2 p, float t) {
	// soft wave warp, like the surface bending the light
	p += uWarp * 0.35 * vec2(sin(p.y * 1.3 + t * 0.7), cos(p.x * 1.1 - t * 0.6));
	float d;
	if (uMode < 0.5) d = edge(p, t);
	else if (uMode < 1.5) d = bands(p, t);
	else d = bands(p.yx, t);
	float w = max(uWidth, 0.001);
	float core = 1.0 - smoothstep(0.0, w, d); // the crisp line
	float halo = exp(-d / (w * 4.0));         // soft light around it
	return core + uGlow * 0.5 * halo;
}

void main() {
	vec2 uv = vTexCoord;
	uv.x *= uResolution.x / uResolution.y;
	float t = uPhase;

	vec2 p = uv * uScale;
	// scanline translation: slide across the lines (up/down for horizontal,
	// left/right for vertical, up/down for voronoi). Independent of `speed`.
	float sc = uScrollPos;
	p += uMode > 1.5 ? vec2(sc, 0.0) : vec2(0.0, sc);
	float c = lines(p, t);
	if (uLayers > 1.5) {
		// second sheet: rotated, a bit larger, slower; the crossings glow
		vec2 q = mat2(0.8, -0.6, 0.6, 0.8) * p * 0.8 + 17.0;
		float c2 = lines(q, t * 0.8 + 3.0);
		c = max(c, c2) * 0.7 + c * c2 * 0.6;
	}

	float b = uLevel * (1.0 + uBeatAmt * uBeat);
	vec3 col = hsb(uHue, uSat, uBg + c * b);
	gl_FragColor = vec4(col, 1.0);
}
