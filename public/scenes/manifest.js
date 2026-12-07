// manifest.js — the ordered scene list.
//
// Adding a scene = create the folder + add one line here. Deliberately manual
// rather than auto-discovered: ordering must be deterministic (scene 3 has to
// be scene 3 every night), and per-scene fit/size/keys can't be inferred from
// a directory listing.
//
// Fields:
//   id     required, unique. Also the default folder name under /scenes/.
//   name   label shown in logs and the panel.
//   kind   "p5" | "glsl" | "image" | "video" | "camera"
//   path   optional override, server-absolute. Defaults to `/scenes/<id>`.
//   entry  optional module filename. Defaults to `index.js`.
//   size   "host" (follow mainCanvas) | [width, height] (fixed resolution)
//   fit    "cover" | "contain" | "stretch"
//   smooth compositor imageSmoothingEnabled for this scene
//   mirror horizontally flip the composited surface (camera scenes, usually)
//
// `meta` exported by the scene module supplies defaults for size/fit/smooth;
// anything set here wins.

export const SCENES = [
	{id: "plasma", name: "Plasma", kind: "glsl"},
	{id: "stack", name: "Stack", kind: "glsl"},
	{id: "tunnel", name: "Tunnel", kind: "glsl"},
	{id: "moire", name: "Moiré", kind: "glsl"},
	{id: "flux", name: "Flux", kind: "glsl"},
	{id: "spectre", name: "Spectre", kind: "glsl"},
	{id: "camera", name: "Camera", kind: "camera"},
	{id: "caustics", name: "Caustics", kind: "glsl"},
	{id: "solid", name: "Solid", kind: "glsl"},
	// off the list, folders kept: {id: "orbit", kind: "p5"}, {id: "_spike", kind: "p5"}
];

export default SCENES;
