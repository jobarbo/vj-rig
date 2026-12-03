// GLSL ES 1.00 — same dialect as library/shaders/. No #version directive.
// Solid: one flat colour over the whole surface.
precision highp float;

varying vec2 vTexCoord;

uniform float uWhite; // 1 = white, 0 = black
uniform float uLevel; // brightness of the white
uniform float uHue;   // degrees
uniform float uSat;

vec3 hsb(float hueDeg, float s, float b) {
	vec3 k = clamp(abs(mod(hueDeg / 60.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
	return clamp(b, 0.0, 1.0) * mix(vec3(1.0), k, clamp(s, 0.0, 1.0));
}

void main() {
	float b = step(0.5, uWhite) * uLevel;
	gl_FragColor = vec4(hsb(uHue, uSat, b), 1.0);
}
