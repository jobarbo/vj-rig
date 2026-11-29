// sceneMidi.js — panel E's MIDI learn ("learn" next to each shader param).
//
// Facade over public/midi/midiRouter.js, which owns the binding table and the
// MIDI listener. Keeps the API the shared library's shaderEffectsPanel calls:
// startLearn(effect, param, cb, extra) / cancelLearn() / learning / clearBinding().
//
// A learn takes the next knob (CC) and binds it in vjPerform's Learn bank
// (current S-1 pattern or global). Its range follows the panel-E slider live,
// like before. Old bindings (localStorage vjMidiLearns) were migrated once by
// the router.

const R = () => window.midiRouter;

const isFxLearn = (l) => l && !l.capture && l.target?.type === "fx";

export const midiLearn = {
	get ready() {
		return !!R();
	},

	/** @type {null | {effect:string, param:string, index?:number}} the learn this panel armed */
	get learning() {
		const l = R()?.learning;
		return isFxLearn(l) ? {effect: l.target.effect, param: l.target.param, index: l.target.index} : null;
	},

	async init() {
		return this;
	},

	isCcBound(cc, channel) {
		return R().list((b) => b.kind === "cc" && b.num === cc && b.chan === channel).length > 0;
	},

	/**
	 * Bind the next CC to effect.param. extra = {index?, type?, outMin?, outMax?, integer?}
	 * (panel E passes a fixed 0–1 range for checkboxes).
	 * Legacy: startLearn(paramName, onBound) → the active scene's param.
	 */
	startLearn(effectNameOrParam, paramNameOrCb, onBound, extra) {
		if (typeof paramNameOrCb !== "string") {
			window.sceneParamMidi?.startLearn(effectNameOrParam);
			return;
		}
		const target = {type: "fx", effect: effectNameOrParam, param: paramNameOrCb};
		if (extra?.index != null) target.index = extra.index;
		const hinted = Number.isFinite(extra?.outMin) && Number.isFinite(extra?.outMax);
		R().startLearn(
			target,
			{
				kinds: ["cc"],
				range: hinted ? {outMin: extra.outMin, outMax: extra.outMax, integer: !!extra.integer, type: extra.type} : undefined,
				live: !hinted,
			},
			() => onBound?.(),
		);
		this._cb = onBound || null;
	},

	cancelLearn() {
		if (!isFxLearn(R()?.learning)) return;
		R().cancelLearn();
		const cb = this._cb;
		this._cb = null;
		cb?.();
	},

	/** Unbind effect.param in the Learn bank. */
	clearBinding(effectNameOrParam, paramName) {
		if (paramName == null) {
			window.sceneParamMidi?.clear(effectNameOrParam);
			return;
		}
		const bank = R().learnBank();
		R().remove(
			(b) => b.target.type === "fx" && b.target.effect === effectNameOrParam && b.target.param === paramName && R().bankOf(b) === bank,
		);
	},
};

// Back-compat aliases for scenePanel / boot
export const sceneMidi = midiLearn;
window.midiLearn = midiLearn;
window.sceneMidi = sceneMidi;
