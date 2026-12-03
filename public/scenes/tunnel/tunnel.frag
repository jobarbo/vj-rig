// GLSL ES 1.00 — same dialect as library/shaders/. No #version directive.
// Tunnel: depth = 1 / radius, rings scrolling in depth.
precision highp float;

varying vec2 vTexCoord;

uniform vec2 uResolution;
uniform float uTime;
uniform float uBeat;

uniform float uSpeed;
uniform float uRings;
uniform float uThickness;
uniform float uFog;
uniform float uBeatAmt;

void main() {
	float shortEdge = max(min(uResolution.x, uResolution.y), 1.0);
	vec2 p = (vTexCoord - 0.5) * uResolution / shortEdge;
	float r = max(length(p), 1e-4);

	float z = 1.0 / r + uTime * uSpeed;
	float thick = clamp(uThickness + uBeat * uBeatAmt * 0.5, 0.0, 0.99);
	float ring = step(1.0 - thick, fract(z * uRings * 0.25));

	// far rings (near the centre) fade out
	float fog = mix(1.0, smoothstep(0.0, 0.35, r), clamp(uFog, 0.0, 1.0));
	gl_FragColor = vec4(vec3(ring * fog), 1.0);
}
