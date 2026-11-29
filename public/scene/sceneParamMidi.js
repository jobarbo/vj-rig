// sceneParamMidi.js — MIDI → the active scene's params, learned from the MIDI
// chip next to each param in panel V (scene/midiChip.js).
//
// Facade over public/midi/midiRouter.js (one binding table, one listener). The
// first message after "learn" decides the kind of binding:
//   S-1 key   velocity maps across the param's min/max; key-up restores the
//             value from before the key went down (bool params: on while held)
//   knob/CC   0–127 maps across min/max
// Bindings are per scene and only fire while that scene is on screen. They go
// to vjPerform's Learn bank (current S-1 pattern or global).
//
// Old stores (vjSceneNoteMidi, vjPlasmaMidi) were migrated once by the router.

const R = () => window.midiRouter;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function noteLabel(note) {
	const n = Math.min(127, Math.max(0, Number(note) || 0));
	return `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
}

const activeId = () => window.sceneHost?.currentId || null;

const sceneRows = (param, bank) =>
	R().list((b) => b.target.type === "scene" && b.target.scene === activeId() && b.target.param === param && (!bank || R().bankOf(b) === bank));

export const sceneParamMidi = {
	/** @type {null | string} param of the active scene waiting for the next key or knob */
	get learning() {
		const l = R()?.learning;
		return l && !l.capture && l.target?.type === "scene" ? l.target.param : null;
	},

	/** Binding of a param on the active scene: the Learn bank's, else the global one. */
	binding(param) {
		const b = sceneRows(param, R().learnBank())[0] || sceneRows(param, "global")[0];
		if (!b) return null;
		return {scene: b.target.scene, param, source: b.kind, note: b.num, cc: b.num, channel: b.chan, bank: R().bankOf(b)};
	},

	/** Chip state for panel V: a key ("C4") or a knob ("CC12"), with its bank. */
	chipState(param) {
		const b = this.binding(param);
		const bank = b && b.bank !== "global" ? ` · p${b.bank}` : "";
		const ch = b ? `, channel ${b.channel + 1}` : "";
		return {
			learning: this.learning === param,
			label: !b ? null : (b.source === "note" ? noteLabel(b.note) : `CC${b.cc}`) + bank,
			title: !b
				? undefined
				: b.source === "note"
					? `S-1 key ${noteLabel(b.note)} — velocity, released = restore${ch}${bank}`
					: `CC ${b.cc}${ch}${bank}`,
		};
	},

	isCcBound(cc, channel) {
		return R().list((b) => b.target.type === "scene" && b.target.scene === activeId() && b.kind === "cc" && b.num === cc && b.chan === channel).length > 0;
	},

	startLearn(param) {
		const scene = activeId();
		if (!scene) return;
		R().startLearn({type: "scene", scene, param}, {kinds: ["cc", "note"]});
	},

	cancelLearn() {
		if (this.learning) R().cancelLearn();
	},

	/** Unbind a param of the active scene in the Learn bank. */
	clear(param) {
		const rows = sceneRows(param, R().learnBank());
		R().remove((b) => rows.includes(b));
	},

	reset(param) {
		window.sceneParams?.reset(param);
	},

	async init() {
		// a scene switch cancels a pending learn (it was for the old scene's param)
		window.sceneHost?.onChange(() => this.cancelLearn());
		return this;
	},
};

window.sceneParamMidi = sceneParamMidi;
