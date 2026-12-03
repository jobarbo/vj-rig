// GLSL ES 1.00 — same dialect as library/shaders/. No #version directive.
// Stack: `count` copies of one flat shape (ellipse or rect) piled at the centre. Layer 0 is on top and
// never moves; `scatter` pushes the others out in random directions (`seed`).
precision highp float;

varying vec2 vTexCoord;

uniform vec2 uResolution;
uniform float uTime;
uniform float uBeat;

uniform float uShape;    // 0 ellipse, 1 rect
uniform float uCount;    // layers 1–16
uniform float uSize;     // half-height, short-edge units
uniform float uAspect;   // width / height (1 = circle / square)
uniform float uScatter;  // 0 = one pile, 1 = fully scattered
uniform float uSpread;   // distance at scatter 1 (short-edge units)
uniform float uSeed;
uniform float uShake;       // jitter of the lower layers, short-edge units
uniform float uShakeSpeed;  // new jitter positions per second
uniform float uShakeFollow; // 0 = same shake for all, 1 = scaled by each layer's scatter distance
uniform float uRotation; // degrees
uniform float uFade;     // lower layers fade toward black
uniform float uFillHue;  // degrees
uniform float uFillSat;
uniform float uFillBright;
uniform float uBorder;   // 1 = draw the border
uniform float uOutline;  // border width, short-edge units
uniform float uBorderHue;
uniform float uBorderSat;
uniform float uBorderBright;
uniform float uBeatAmt;

const float PI = 3.14159265;

vec3 hsb(float hueDeg, float s, float b) {
	vec3 k = clamp(abs(mod(hueDeg / 60.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
	return clamp(b, 0.0, 1.0) * mix(vec3(1.0), k, clamp(s, 0.0, 1.0));
}

float hash(float n, float seed) {
	return fract(sin(n * 12.9898 + seed * 78.233 + 0.5) * 43758.5453);
}

void main() {
	float shortEdge = max(min(uResolution.x, uResolution.y), 1.0);
	vec2 p = (vTexCoord - 0.5) * uResolution / shortEdge;
	p.y = -p.y;
	float aa = 1.5 / shortEdge;

	float count = clamp(floor(uCount + 0.5), 1.0, 16.0);
	float scatter = uScatter + uBeat * uBeatAmt;
	float rot = radians(uRotation);
	float c = cos(rot), s = sin(rot);
	vec3 col = vec3(0.0);
	vec3 fillCol = hsb(uFillHue, uFillSat, uFillBright);
	vec3 borderCol = hsb(uBorderHue, uBorderSat, uBorderBright);
	float ol = uBorder > 0.5 ? max(uOutline, 0.0) : 0.0;

	// bottom layer first, the top one (layer 0) last
	for (int k = 0; k < 16; k++) {
		if (float(k) >= count) break;
		float L = count - 1.0 - float(k);

		vec2 offset = vec2(0.0);
		if (L > 0.0) {
			float a = hash(L, uSeed) * 2.0 * PI;
			float dist = (0.3 + 0.7 * hash(L + 41.0, uSeed)) * scatter; // 0..1 of the spread
			offset = vec2(cos(a), sin(a)) * dist * uSpread;
			if (uShake > 0.0) {
				float step_ = floor(uTime * max(uShakeSpeed, 0.0));
				vec2 j = vec2(hash(L + step_ * 7.13, uSeed + 3.0), hash(L + step_ * 7.13, uSeed + 9.0)) * 2.0 - 1.0;
				offset += j * uShake * mix(1.0, min(dist, 1.0), clamp(uShakeFollow, 0.0, 1.0));
			}
		}
		vec2 q = p - offset;
		q = vec2(c * q.x + s * q.y, -s * q.x + c * q.y);

		// d < 0 inside (approximate distance, in short-edge units)
		vec2 hs = vec2(uSize * max(uAspect, 0.01), uSize);
		float d;
		if (uShape < 0.5) {
			// ellipse: scale to a unit circle, then back to a distance
			d = (length(q / hs) - 1.0) * min(hs.x, hs.y);
		} else {
			vec2 e = abs(q) - hs;
			d = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0);
		}

		float cover = 1.0 - smoothstep(-aa, aa, d);
		// inner = 1 in the fill, 0 on the border band (no band when the border is off)
		float inner = ol > 0.0 ? 1.0 - smoothstep(-ol - aa, -ol + aa, d) : 1.0;
		float depth = count > 1.0 ? L / (count - 1.0) : 0.0;
		vec3 fill = fillCol * (1.0 - clamp(uFade, 0.0, 1.0) * depth);
		col = mix(col, mix(borderCol, fill, inner), cover);
	}

	gl_FragColor = vec4(col, 1.0);
}
