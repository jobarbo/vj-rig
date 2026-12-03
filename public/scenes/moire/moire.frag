// GLSL ES 1.00 — same dialect as library/shaders/. No #version directive.
// Moiré: two ring sets orbiting the centre in opposition, XOR-ed together.
precision highp float;

varying vec2 vTexCoord;

uniform vec2 uResolution;
uniform float uTime;
uniform float uBeat;

uniform float uFrequency;
uniform float uOffset;
uniform float uSpeed;
uniform float uThickness;
uniform float uBeatAmt;

float rings(vec2 p) {
	return step(1.0 - uThickness, fract(length(p) * uFrequency));
}

void main() {
	float shortEdge = max(min(uResolution.x, uResolution.y), 1.0);
	vec2 p = (vTexCoord - 0.5) * uResolution / shortEdge;

	float t = uTime * uSpeed;
	vec2 o = (uOffset + uBeat * uBeatAmt * 0.2) * 0.5 * vec2(cos(t), sin(t));
	float v = abs(rings(p - o) - rings(p + o)); // XOR
	gl_FragColor = vec4(vec3(v), 1.0);
}
