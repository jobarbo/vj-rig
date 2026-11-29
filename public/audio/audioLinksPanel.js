/**
 * audioLinksPanel — UI for audioLinks.js (window.audioLinksPanel).
 *
 *   ♪ chip    next to each param in panel E (injected, the panel lives in the
 *             shared library) and panel S. Click: link the param to the sound
 *             (energy by default) and open its editor right under the param;
 *             click again to fold it.
 *   editor    feature, on/off, output range (⇅ inverts), sensitivity (in min /
 *             in max), threshold, curve, smoothing, with a live meter: the
 *             input level, the zone that counts, the threshold and the value sent.
 *   panel A   "Audio → params": Audio depth (MIDI-learnable) + every link.
 */
(function () {
	const AL = () => window.audioLinks;

	// ── live meters: one rAF loop while any editor / meter is on screen ──
	const watchers = new Set();
	let raf = 0;
	function tick() {
		raf = 0;
		for (const w of [...watchers]) {
			if (!w.node.isConnected) {
				watchers.delete(w);
				continue;
			}
			if (w.node.offsetParent) w.fn();
		}
		if (watchers.size) raf = requestAnimationFrame(tick);
	}
	function watch(node, fn) {
		watchers.add({node, fn});
		if (!raf) raf = requestAnimationFrame(tick);
	}

	const fmt = (n) => {
		if (!Number.isFinite(n)) return "—";
		const a = Math.abs(n);
		return a >= 100 ? n.toFixed(1) : a >= 1 ? n.toFixed(2) : n.toFixed(3);
	};
	const stop = (el) => {
		el.addEventListener("keydown", (e) => e.stopPropagation()); // panel shortcuts (E, S, M…)
		return el;
	};
	const describeTarget = (t) => (t.type === "fx" ? `${t.effect} · ${t.param}${t.index == null ? "" : "[" + t.index + "]"}` : `${t.scene} · ${t.param}`);

	function make(tag, cls, text) {
		const el = document.createElement(tag);
		if (cls) el.className = cls;
		if (text != null) el.textContent = text;
		return el;
	}

	/** A labelled 0..1-ish slider row: label | range | value. */
	function sliderRow(label, {min, max, step, value, format, title}, onInput) {
		const row = make("label", "audio-link__row");
		row.title = title || "";
		const name = make("span", "audio-link__label", label);
		const input = stop(make("input", "audio-link__range"));
		input.type = "range";
		input.min = String(min);
		input.max = String(max);
		input.step = String(step);
		input.value = String(value);
		const out = make("span", "audio-link__value", format(value));
		input.addEventListener("input", () => {
			const v = Number(input.value);
			out.textContent = format(v);
			onInput(v);
		});
		row.append(name, input, out);
		return {row, input, out};
	}

	/** Editor for one link (by id: it always reads the current version). */
	function editor(id, {onRemove} = {}) {
		const link = () => AL().get(id);
		const l = link();
		const root = make("div", "audio-link");
		if (!l) return root;
		const set = (changes) => AL().patch(id, changes);

		// head: feature, on/off, invert, remove
		const head = make("div", "audio-link__head");
		const feature = stop(make("select", "midi-panel__select audio-link__feature"));
		for (const f of AL().FEATURES) {
			const o = make("option", null, f);
			o.value = f;
			feature.appendChild(o);
		}
		feature.value = l.feature;
		feature.title = "Which part of the sound drives this param";
		feature.addEventListener("change", () => set({feature: feature.value}));
		const on = make("label", "audio-link__on");
		const onBox = stop(make("input"));
		onBox.type = "checkbox";
		onBox.checked = l.enabled;
		onBox.addEventListener("change", () => set({enabled: onBox.checked}));
		on.append(onBox, document.createTextNode("on"));
		const invert = make("button", "audio-link__btn", "⇅");
		invert.type = "button";
		invert.title = "Invert: swap output min and max (more sound → lower value)";
		const remove = make("button", "audio-link__btn audio-link__btn--remove", "×");
		remove.type = "button";
		remove.title = "Unlink this param from the sound";
		remove.addEventListener("click", (e) => {
			e.stopPropagation();
			AL().remove(id);
			onRemove?.();
		});
		head.append(feature, on, invert, remove);

		// meter: input level, the counted zone, the threshold; value sent
		const meter = make("div", "audio-link__meter");
		meter.title = "Sound level (bar), the part that counts (zone), threshold (line)";
		const zone = make("div", "audio-link__zone");
		const level = make("div", "audio-link__level");
		const thresh = make("div", "audio-link__thresh");
		meter.append(zone, level, thresh);
		const readout = make("div", "audio-link__readout", "—");

		// output range
		const outRow = make("div", "audio-link__row audio-link__row--out");
		outRow.title = "Value sent at no sound (min) and at full sound (max)";
		const outMin = stop(make("input", "shader-effects-panel__number audio-link__num"));
		const outMax = stop(make("input", "shader-effects-panel__number audio-link__num"));
		for (const [input, key] of [
			[outMin, "outMin"],
			[outMax, "outMax"],
		]) {
			input.type = "number";
			input.step = "any";
			input.value = fmt(l[key]);
			input.addEventListener("change", () => {
				const v = Number.parseFloat(input.value);
				if (Number.isFinite(v)) set({[key]: v});
			});
		}
		outRow.append(make("span", "audio-link__label", "output"), outMin, make("span", "audio-link__arrow", "→"), outMax);
		invert.addEventListener("click", (e) => {
			e.stopPropagation();
			const cur = link();
			set({outMin: cur.outMax, outMax: cur.outMin});
			outMin.value = fmt(cur.outMax);
			outMax.value = fmt(cur.outMin);
		});

		const pct = (v) => `${Math.round(v * 100)}%`;
		const inMin = sliderRow("ignore below", {min: 0, max: 1, step: 0.01, value: l.inMin, format: pct, title: "Sound under this level counts as silence (noise floor)"}, (v) => set({inMin: v}));
		const inMax = sliderRow("full at", {min: 0, max: 1, step: 0.01, value: l.inMax, format: pct, title: "Sound at this level already gives the max: lower = more sensitive"}, (v) => set({inMax: v}));
		const step = sliderRow("threshold", {min: 0, max: 0.95, step: 0.01, value: l.stepFrom, format: pct, title: "Nothing moves until the sound passes this share of its range"}, (v) => set({stepFrom: v}));
		const curve = sliderRow("curve", {min: 0.3, max: 4, step: 0.05, value: l.exponent, format: (v) => (v === 1 ? "linear" : v > 1 ? `soft ${v.toFixed(2)}` : `punchy ${v.toFixed(2)}`), title: ">1 softens the peaks, <1 makes hits punch harder"}, (v) =>
			set({exponent: v}),
		);
		const smooth = sliderRow("smooth", {min: 0, max: 0.98, step: 0.01, value: l.smooth, format: pct, title: "Glide: higher follows the sound more slowly"}, (v) => set({smooth: v}));

		root.append(head, meter, readout, outRow, inMin.row, inMax.row, step.row, curve.row, smooth.row);

		watch(root, () => {
			const cur = link();
			if (!cur) return;
			const lo = Math.min(cur.inMin, cur.inMax);
			const hi = Math.max(cur.inMin, cur.inMax);
			zone.style.left = pct(lo);
			zone.style.width = pct(hi - lo);
			thresh.style.left = pct(lo + (hi - lo) * cur.stepFrom);
			const lv = AL().live.get(id);
			level.style.width = pct(lv?.input ?? 0);
			const overridden = cur.target.type === "fx" && typeof audioKnob !== "undefined" && audioKnob.overrides?.has(`${cur.target.effect}.${cur.target.param}`);
			readout.textContent = !cur.enabled
				? "off"
				: overridden
					? "manual control in the panel (click its ● to give it back)"
					: lv
						? `sound ${pct(lv.input)} → travel ${pct(lv.t)} → ${fmt(lv.out)}`
						: "waiting for sound…";
		});
		return root;
	}

	// ── ♪ chips ──
	const chips = new Set();
	function renderChip(c) {
		const l = AL().find(c.target);
		c.btn.classList.toggle("is-bound", !!l);
		c.btn.classList.toggle("is-off", !!l && !l.enabled);
		c.btn.textContent = l ? `♪ ${l.feature}` : "♪";
		c.btn.title = l ? `Driven by the sound (${l.feature}) — click to ${c.open ? "fold" : "edit"}` : "Link this param to the sound";
	}

	/**
	 * ♪ chip for a param. `host` gets the editor appended when open.
	 * @param {object} target audioLinks target
	 * @param {{range?: {min:number, max:number}, host: HTMLElement}} opts
	 */
	function chip(target, {range, host}) {
		const btn = make("button", "audio-chip");
		btn.type = "button";
		const c = {btn, target, open: null};
		const close = () => {
			c.open?.remove();
			c.open = null;
			renderChip(c);
		};
		btn.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			if (c.open) return close();
			const l = AL().find(target) || AL().add(target, {range: typeof range === "function" ? range() : range});
			c.open = make("div", "audio-link--inline");
			c.open.appendChild(editor(l.id, {onRemove: close}));
			host.appendChild(c.open);
			renderChip(c);
		});
		chips.add(c);
		renderChip(c);
		return btn;
	}

	// ── panel E: inject a ♪ chip in every numeric control (library DOM, not modified) ──
	function hookEffectsPanel(panel) {
		if (!panel?.el || panel._audioChips) return;
		panel._audioChips = true;
		const scan = () => {
			for (const slider of panel.el.querySelectorAll("input[type=range].shader-effects-panel__slider[data-effect]")) {
				const root = slider.closest(".shader-effects-panel__control");
				if (!root || root.dataset.audioChip) continue;
				root.dataset.audioChip = "1";
				const target = {type: "fx", effect: slider.dataset.effect, param: slider.dataset.param};
				if (slider.dataset.index != null) target.index = Number(slider.dataset.index);
				const meta = root.querySelector(".shader-effects-panel__control-meta") || root;
				meta.appendChild(chip(target, {range: () => ({min: Number(slider.min), max: Number(slider.max)}), host: root}));
			}
		};
		new MutationObserver(scan).observe(panel.el, {childList: true, subtree: true});
		scan();
	}

	// ── panel A: Audio depth + every link ──
	function mountAudioPanel(panelEl) {
		if (!panelEl || panelEl.querySelector(".audio-links")) return;
		const section = make("section", "debug-panel__section audio-links");
		const title = make("div", "debug-panel__row audio-links__title");
		title.append(make("span", "debug-panel__label", "Audio → params"), make("span", "debug-panel__value audio-links__count", ""));
		const depthRow = make("div", "audio-link__row audio-links__depth");
		depthRow.title = "How much the sound moves every linked param: 0 = all stay at their output min. Learn it on an S-1 knob.";
		const depth = stop(make("input", "audio-link__range"));
		depth.type = "range";
		depth.min = "0";
		depth.max = "100";
		depth.step = "1";
		const depthVal = make("span", "audio-link__value");
		depth.addEventListener("input", () => window.vjPerform?.set("audioDepth", Number(depth.value) / 100));
		const chipSlot = make("span", "audio-links__chip");
		depthRow.append(make("span", "audio-link__label", "audio depth"), depth, depthVal, chipSlot);
		const list = make("div", "audio-links__list");
		const foot = make("div", "audio-links__foot");
		const reset = make("button", "shader-effects-panel__apply midi-panel__btn", "Reset to default links");
		reset.type = "button";
		reset.addEventListener("click", (e) => {
			e.stopPropagation();
			if (confirm("Replace every audio link with the 3 default ones?")) AL().resetToDefaults();
		});
		foot.appendChild(reset);
		section.append(title, depthRow, list, foot);
		panelEl.appendChild(section);

		const openIds = new Set();
		const renderChipSlot = () => {
			chipSlot.innerHTML = "";
			const c = window.midiPanel?._rigChip?.("audioDepth");
			if (c) chipSlot.appendChild(c);
		};
		const renderList = () => {
			if (section.contains(document.activeElement) && document.activeElement !== document.body) {
				// typing / dragging in an editor: don't rebuild under the cursor
				section._dirty = true;
				return;
			}
			section._dirty = false;
			list.innerHTML = "";
			const links = AL().list();
			title.querySelector(".audio-links__count").textContent = `${links.length} link${links.length === 1 ? "" : "s"}`;
			if (!links.length) list.appendChild(make("div", "audio-links__empty", "No link yet: click ♪ next to a param in E (effects) or S (scenes)."));
			for (const l of links) {
				const d = make("details", "audio-links__item");
				d.open = openIds.has(l.id);
				d.addEventListener("toggle", () => (d.open ? openIds.add(l.id) : openIds.delete(l.id)));
				const sum = make("summary", "audio-links__summary");
				const mini = make("span", "audio-links__mini");
				const miniFill = make("span", "audio-links__mini-fill");
				mini.appendChild(miniFill);
				sum.append(make("span", "audio-links__name", `${l.enabled ? "" : "(off) "}${l.feature} → ${describeTarget(l.target)}`), mini);
				d.append(sum, editor(l.id));
				list.appendChild(d);
				watch(mini, () => (miniFill.style.width = `${Math.round((AL().live.get(l.id)?.t ?? 0) * 100)}%`));
			}
		};
		AL().onChange(renderList);
		section.addEventListener("focusout", () => setTimeout(() => section._dirty && renderList(), 0));
		window.midiRouter?.onChange(() => {
			// relabel the depth chip after a learn (cheap: only when the label would change)
			const key = JSON.stringify(window.midiRouter.list((b) => b.target.type === "rig" && b.target.param === "audioDepth").map((b) => [b.kind, b.num, b.bank])) + (window.midiRouter.learning?.target?.param || "");
			if (key !== chipSlot._key) {
				chipSlot._key = key;
				renderChipSlot();
			}
		});
		watch(depth, () => {
			const v = Math.round((window.vjPerform?.state.audioDepth ?? 1) * 100);
			if (document.activeElement !== depth) depth.value = String(v);
			depthVal.textContent = `${v}%`;
		});
		renderChipSlot();
		renderList();
	}

	if (window.audioLinks) {
		window.audioLinks.onChange(() => chips.forEach((c) => (c.btn.isConnected ? renderChip(c) : chips.delete(c))));
	}

	window.audioLinksPanel = {chip, editor, hookEffectsPanel, mountAudioPanel};
})();
