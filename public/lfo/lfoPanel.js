/**
 * lfoPanel — UI for lfos.js (window.lfoPanel).
 *
 *   panel O   every LFO: name, on/off, live scope, shape, free rate (Hz) or
 *             tempo sync (cycle length in beats), phase, ↺ restart; under each
 *             one the params it drives (range, ⇅ invert, on/off, ×).
 *             Top: tempo (MIDI clock or manual BPM) and LFO depth (MIDI-learnable).
 *   ∿ chip    next to each param in panel E (injected, the panel lives in the
 *             shared library) and panel S. Click: map the param to an LFO and
 *             open its route editor right under the param; click again to fold.
 *
 * Same layout classes as the ♪ sound links (audio-link__*), cyan instead of pink.
 */
(function () {
	const L = () => window.lfos;

	// ── live views: one rAF loop while any of them is on screen ──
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
	const pct = (v) => `${Math.round(v * 100)}%`;
	const stop = (el) => {
		el.addEventListener("keydown", (e) => e.stopPropagation()); // panel shortcuts (E, S, O…)
		return el;
	};
	const describeTarget = (t) => (t.type === "fx" ? `${t.effect} · ${t.param}${t.index == null ? "" : "[" + t.index + "]"}` : `${t.scene} · ${t.param}`);
	const SHAPE_LABELS = {sine: "sine", triangle: "triangle", sawUp: "saw ↗", sawDown: "saw ↘", square: "square", random: "random (S&H)", smooth: "smooth random"};
	const beatsLabel = (b) => (b < 1 ? `1/${Math.round(1 / b)} beat` : b === 1 ? "1 beat" : b % 4 === 0 ? `${b / 4} bar${b === 4 ? "" : "s"}` : `${b} beats`);

	// rate slider is logarithmic: 0..1000 → RATE_MIN..RATE_MAX Hz
	const toRate = (s) => L().RATE_MIN * Math.pow(L().RATE_MAX / L().RATE_MIN, s / 1000);
	const toSlider = (hz) => Math.round((1000 * Math.log(hz / L().RATE_MIN)) / Math.log(L().RATE_MAX / L().RATE_MIN));
	const rateLabel = (hz) => (hz >= 1 ? `${hz.toFixed(2)} Hz` : `${(1 / hz).toFixed(1)} s`);

	function make(tag, cls, text) {
		const el = document.createElement(tag);
		if (cls) el.className = cls;
		if (text != null) el.textContent = text;
		return el;
	}

	function button(text, title, onClick, cls = "audio-link__btn") {
		const b = make("button", cls, text);
		b.type = "button";
		b.title = title;
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			onClick(e);
		});
		return b;
	}

	function checkbox(label, checked, title, onChange) {
		const wrap = make("label", "audio-link__on");
		wrap.title = title;
		const box = stop(make("input"));
		box.type = "checkbox";
		box.checked = checked;
		box.addEventListener("change", () => onChange(box.checked));
		wrap.append(box, document.createTextNode(label));
		return wrap;
	}

	function sliderRow(label, {min, max, step, value, format, title}, onInput) {
		const row = make("label", "audio-link__row");
		row.title = title || "";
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
		row.append(make("span", "audio-link__label", label), input, out);
		return {row, input, out};
	}

	/** Small waveform of the current cycle with a dot at the LFO's position. */
	function scope(lfoId, w = 120, h = 26) {
		const canvas = make("canvas", "lfo-scope");
		const dpr = window.devicePixelRatio || 1;
		canvas.width = w * dpr;
		canvas.height = h * dpr;
		canvas.style.width = `${w}px`;
		canvas.style.height = `${h}px`;
		const c2d = canvas.getContext("2d");
		watch(canvas, () => {
			const l = L().get(lfoId);
			const lv = L().live.get(lfoId);
			if (!l || !c2d) return;
			c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
			c2d.clearRect(0, 0, w, h);
			const cycles = lv?.cycles ?? l.phase;
			const start = Math.floor(cycles);
			const y = (v) => h - 3 - v * (h - 6);
			c2d.strokeStyle = l.enabled ? "rgba(103, 232, 249, 0.85)" : "rgba(255, 255, 255, 0.25)";
			c2d.lineWidth = 1.25;
			c2d.beginPath();
			for (let x = 0; x <= w; x++) {
				const v = L().shapeAt(l.shape, start + Math.min(x / w, 0.9999), l.id);
				if (x === 0) c2d.moveTo(x, y(v));
				else c2d.lineTo(x, y(v));
			}
			c2d.stroke();
			const px = (cycles - start) * w;
			c2d.fillStyle = l.enabled ? "#fbbf24" : "#666";
			c2d.beginPath();
			c2d.arc(px, y(lv?.value ?? L().shapeAt(l.shape, cycles, l.id)), 2.5, 0, Math.PI * 2);
			c2d.fill();
		});
		return canvas;
	}

	/** Editor for one route: which LFO, on/off, output range, invert, remove, live meter. */
	function routeEditor(id, {onRemove, showTarget = false, openPanel = false} = {}) {
		const route = () => L().route(id);
		const r = route();
		const root = make("div", "audio-link lfo-route");
		if (!r) return root;
		const set = (changes) => L().patchRoute(id, changes);

		const head = make("div", "audio-link__head");
		if (showTarget) head.appendChild(make("span", "lfo-route__target", `→ ${describeTarget(r.target)}`));
		else {
			const sel = stop(make("select", "midi-panel__select audio-link__feature"));
			sel.title = "Which LFO drives this param";
			for (const l of L().list()) {
				const o = make("option", null, `∿ ${l.name}`);
				o.value = String(l.id);
				sel.appendChild(o);
			}
			const fresh = make("option", null, "+ new LFO");
			fresh.value = "new";
			sel.appendChild(fresh);
			sel.value = String(r.lfo);
			sel.addEventListener("change", () => {
				if (sel.value === "new") {
					const l = L().addLfo();
					const o = make("option", null, `∿ ${l.name}`);
					o.value = String(l.id);
					sel.insertBefore(o, fresh);
					sel.value = o.value;
				}
				set({lfo: Number(sel.value)});
			});
			head.appendChild(sel);
		}
		head.appendChild(checkbox("on", r.enabled, "Pause / resume this mapping", (on) => set({enabled: on})));
		const outMin = stop(make("input", "shader-effects-panel__number audio-link__num"));
		const outMax = stop(make("input", "shader-effects-panel__number audio-link__num"));
		head.appendChild(
			button("⇅", "Invert: swap min and max", () => {
				const cur = route();
				set({outMin: cur.outMax, outMax: cur.outMin});
				outMin.value = fmt(cur.outMax);
				outMax.value = fmt(cur.outMin);
			}),
		);
		if (openPanel) head.appendChild(button("O", "Edit the LFO (shape, rate…) in panel O", () => window.lfoPanel?.open()));
		head.appendChild(
			button(
				"×",
				"Unmap this param from the LFO",
				() => {
					L().removeRoute(id);
					onRemove?.();
				},
				"audio-link__btn audio-link__btn--remove",
			),
		);

		const outRow = make("div", "audio-link__row audio-link__row--out");
		outRow.title = "Value at the LFO's low point (min) and high point (max)";
		for (const [input, key] of [
			[outMin, "outMin"],
			[outMax, "outMax"],
		]) {
			input.type = "number";
			input.step = "any";
			input.value = fmt(r[key]);
			input.addEventListener("change", () => {
				const v = Number.parseFloat(input.value);
				if (Number.isFinite(v)) set({[key]: v});
			});
		}
		outRow.append(make("span", "audio-link__label", "range"), outMin, make("span", "audio-link__arrow", "→"), outMax);

		const meter = make("div", "audio-link__meter lfo-meter");
		const level = make("div", "audio-link__level");
		meter.appendChild(level);
		const readout = make("div", "audio-link__readout", "—");
		root.append(head, outRow, meter, readout);

		watch(root, () => {
			const cur = route();
			if (!cur) return;
			const lv = L().live.get(id);
			const l = L().get(cur.lfo);
			level.style.width = pct(lv?.value ?? 0);
			readout.textContent = !cur.enabled
				? "off"
				: !l?.enabled
					? `${l?.name || "LFO"} is off`
					: lv?.paused
						? "manual control in the panel (click its ● to give it back)"
						: cur.target.type === "scene" && window.sceneHost?.currentId !== cur.target.scene
							? `waiting for scene ${cur.target.scene}`
							: lv
								? `∿ ${l.name} ${pct(lv.value)} → ${fmt(lv.out)}`
								: "…";
		});
		return root;
	}

	/** One LFO card in panel O. */
	function lfoCard(id) {
		const lfo = () => L().get(id);
		const l = lfo();
		const card = make("div", "lfo-card");
		if (!l) return card;
		const set = (changes) => L().patchLfo(id, changes);

		const head = make("div", "audio-link__head");
		const name = stop(make("input", "shader-effects-panel__number lfo-card__name"));
		name.type = "text";
		name.value = l.name;
		name.title = "Name";
		name.addEventListener("change", () => set({name: name.value.trim() || l.name}));
		name.addEventListener("keydown", (e) => e.key === "Enter" && name.blur());
		head.append(
			name,
			checkbox("on", l.enabled, "Run / stop this LFO (its params stay where they are)", (on) => set({enabled: on})),
			scope(id),
			button("↺", "Restart the cycle now (free-running only: a clock-synced LFO follows the clock)", () => L().resetPhase(id)),
			button(
				"×",
				"Delete this LFO and its mappings",
				() => {
					const n = L().routes(id).length;
					if (!n || confirm(`Delete ${lfo().name} and its ${n} mapping${n === 1 ? "" : "s"}?`)) L().removeLfo(id);
				},
				"audio-link__btn audio-link__btn--remove",
			),
		);

		const shapeRow = make("div", "audio-link__row");
		const shape = stop(make("select", "midi-panel__select audio-link__feature"));
		for (const s of L().SHAPES) {
			const o = make("option", null, SHAPE_LABELS[s] || s);
			o.value = s;
			shape.appendChild(o);
		}
		shape.value = l.shape;
		shape.addEventListener("change", () => set({shape: shape.value}));
		const sync = checkbox("sync", l.sync, "Follow the tempo (MIDI clock, or the manual BPM above)", (on) => set({sync: on}));
		shapeRow.append(make("span", "audio-link__label", "shape"), shape, sync);

		const beatsRow = make("div", "audio-link__row");
		const beats = stop(make("select", "midi-panel__select audio-link__feature"));
		for (const b of L().BEATS) {
			const o = make("option", null, beatsLabel(b));
			o.value = String(b);
			beats.appendChild(o);
		}
		beats.value = String(l.beats);
		beats.title = "One cycle every…";
		beats.addEventListener("change", () => set({beats: Number(beats.value)}));
		beatsRow.append(make("span", "audio-link__label", "cycle"), beats);

		const rate = sliderRow("rate", {min: 0, max: 1000, step: 1, value: toSlider(l.rate), format: (s) => rateLabel(toRate(s)), title: "Cycles per second (or seconds per cycle when slower than 1 Hz)"}, (s) =>
			set({rate: toRate(s)}),
		);
		const phase = sliderRow("phase", {min: 0, max: 1, step: 0.01, value: l.phase, format: (v) => `${Math.round(v * 360)}°`, title: "Shift the cycle: two LFOs at 0° and 180° move in opposition"}, (v) =>
			set({phase: v}),
		);
		const showMode = () => {
			beatsRow.hidden = !lfo()?.sync;
			rate.row.hidden = !!lfo()?.sync;
		};
		sync.querySelector("input").addEventListener("change", showMode);
		showMode();

		const routes = make("div", "lfo-card__routes");
		const mine = L().routes(id);
		if (!mine.length) routes.appendChild(make("div", "audio-links__empty", "Not mapped yet: click ∿ next to a param in E (effects) or S (scenes)."));
		for (const r of mine) routes.appendChild(routeEditor(r.id, {showTarget: true}));

		card.append(head, shapeRow, beatsRow, rate.row, phase.row, routes);
		return card;
	}

	// ── panel O ──
	const panel = {
		el: null,
		visible: false,
		_build() {
			if (this.el) return;
			const el = make("div", "shader-effects-panel lfo-panel is-hidden");
			el.id = "lfo-panel";
			el.setAttribute("aria-hidden", "true");
			el.innerHTML = `<div class="shader-effects-panel__header"><span class="shader-effects-panel__title">LFO</span><span class="shader-effects-panel__hint">O · ∿ in E / S maps a param</span></div>`;

			// tempo + depth
			const top = make("div", "lfo-panel__top");
			const tempoRow = make("div", "audio-link__row");
			tempoRow.title = "Synced LFOs follow the MIDI clock while it runs, this BPM otherwise";
			const bpm = stop(make("input", "shader-effects-panel__number lfo-panel__bpm"));
			bpm.type = "number";
			bpm.min = "20";
			bpm.max = "300";
			bpm.step = "0.1";
			bpm.value = String(L().bpm);
			bpm.addEventListener("change", () => L().setBpm(Number(bpm.value)));
			bpm.addEventListener("keydown", (e) => e.key === "Enter" && bpm.blur());
			const tempoState = make("span", "audio-link__readout lfo-panel__tempo", "");
			tempoRow.append(make("span", "audio-link__label", "manual bpm"), bpm, tempoState);

			const depthRow = make("div", "audio-link__row");
			depthRow.title = "How much every LFO moves its params: 0 parks them at the middle of their range. Learn it on an S-1 knob.";
			const depth = stop(make("input", "audio-link__range"));
			depth.type = "range";
			depth.min = "0";
			depth.max = "100";
			depth.step = "1";
			depth.addEventListener("input", () => window.vjPerform?.set("lfoDepth", Number(depth.value) / 100));
			const depthVal = make("span", "audio-link__value");
			const chipSlot = make("span", "audio-links__chip");
			depthRow.append(make("span", "audio-link__label", "lfo depth"), depth, depthVal, chipSlot);

			const actions = make("div", "audio-link__row lfo-panel__actions");
			actions.append(
				button("+ LFO", "Add an oscillator", () => L().addLfo(), "shader-effects-panel__apply midi-panel__btn"),
				button(
					"Clear all",
					"Delete every LFO and mapping",
					() => {
						if (L().list().length && confirm("Delete every LFO and every mapping?")) L().clearAll();
					},
					"shader-effects-panel__apply midi-panel__btn",
				),
			);
			top.append(tempoRow, depthRow, actions);

			const list = make("div", "shader-effects-panel__list lfo-panel__list");
			el.append(top, list);
			document.body.appendChild(el);
			this.el = el;
			this._list = list;

			watch(tempoState, () => {
				const t = L().tempo();
				tempoState.textContent = t.source === "clock" ? `MIDI clock ${t.bpm.toFixed(1)} bpm` : "no MIDI clock: manual";
				tempoState.classList.toggle("is-clock", t.source === "clock");
				if (document.activeElement !== bpm && Number(bpm.value) !== L().bpm) bpm.value = String(L().bpm);
			});
			watch(depth, () => {
				const v = Math.round((window.vjPerform?.state.lfoDepth ?? 1) * 100);
				if (document.activeElement !== depth) depth.value = String(v);
				depthVal.textContent = `${v}%`;
			});
			const renderChipSlot = () => {
				chipSlot.innerHTML = "";
				const c = window.midiPanel?._rigChip?.("lfoDepth");
				if (c) chipSlot.appendChild(c);
			};
			window.midiRouter?.onChange(() => {
				const key =
					JSON.stringify(window.midiRouter.list((b) => b.target.type === "rig" && b.target.param === "lfoDepth").map((b) => [b.kind, b.num, b.bank])) +
					(window.midiRouter.learning?.target?.param || "");
				if (key !== chipSlot._key) {
					chipSlot._key = key;
					renderChipSlot();
				}
			});
			renderChipSlot();

			L().onChange(() => this._render());
			el.addEventListener("focusout", () => setTimeout(() => this._dirty && this._render(), 0));
			this._render();
		},
		_render() {
			if (!this._list) return;
			if (this.el.contains(document.activeElement) && document.activeElement !== document.body) {
				// typing / dragging in a card: don't rebuild under the cursor
				this._dirty = true;
				return;
			}
			this._dirty = false;
			const scroll = this._list.scrollTop;
			this._list.innerHTML = "";
			const all = L().list();
			if (!all.length) this._list.appendChild(make("div", "audio-links__empty", "No LFO yet: + LFO, or click ∿ next to a param in E or S."));
			for (const l of all) this._list.appendChild(lfoCard(l.id));
			this._list.scrollTop = scroll;
		},
		toggle() {
			if (this.visible) this.hide();
			else this.show();
		},
		show() {
			this._build();
			this.visible = true;
			this.el.classList.remove("is-hidden");
			this.el.setAttribute("aria-hidden", "false");
		},
		hide() {
			this.visible = false;
			this.el?.classList.add("is-hidden");
			this.el?.setAttribute("aria-hidden", "true");
		},
		/** Open panel O and close the others (sketch.js showPanel when available). */
		open() {
			if (typeof showPanel === "function") showPanel(this);
			else this.show();
		},
	};

	// ── ∿ chips ──
	const chips = new Set();
	function renderChip(c) {
		const r = L().find(c.target);
		const l = r && L().get(r.lfo);
		c.btn.classList.toggle("is-bound", !!r);
		c.btn.classList.toggle("is-off", !!r && (!r.enabled || !l?.enabled));
		c.btn.textContent = l ? `∿ ${l.name}` : "∿";
		c.btn.title = l ? `Driven by ${l.name} — click to ${c.open ? "fold" : "edit"}` : "Map this param to an LFO";
	}

	/**
	 * ∿ chip for a param. `host` gets the route editor appended when open.
	 * @param {object} target lfos target
	 * @param {{range?: {min:number, max:number} | (() => {min:number, max:number}), host: HTMLElement}} opts
	 */
	function chip(target, {range, host}) {
		const btn = make("button", "audio-chip lfo-chip");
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
			const r = L().find(target) || L().addRoute(target, {range: typeof range === "function" ? range() : range});
			c.open = make("div", "audio-link--inline");
			c.open.appendChild(routeEditor(r.id, {onRemove: close, openPanel: true}));
			host.appendChild(c.open);
			renderChip(c);
		});
		chips.add(c);
		renderChip(c);
		return btn;
	}

	// panel E: inject a ∿ chip in every numeric control (library DOM, not modified)
	function hookEffectsPanel(fxPanel) {
		if (!fxPanel?.el || fxPanel._lfoChips) return;
		fxPanel._lfoChips = true;
		const scan = () => {
			for (const slider of fxPanel.el.querySelectorAll("input[type=range].shader-effects-panel__slider[data-effect]")) {
				const root = slider.closest(".shader-effects-panel__control");
				if (!root || root.dataset.lfoChip) continue;
				root.dataset.lfoChip = "1";
				const target = {type: "fx", effect: slider.dataset.effect, param: slider.dataset.param};
				if (slider.dataset.index != null) target.index = Number(slider.dataset.index);
				const meta = root.querySelector(".shader-effects-panel__control-meta") || root;
				meta.appendChild(chip(target, {range: () => ({min: Number(slider.min), max: Number(slider.max)}), host: root}));
			}
		};
		new MutationObserver(scan).observe(fxPanel.el, {childList: true, subtree: true});
		scan();
	}

	if (window.lfos) {
		window.lfos.onChange(() => chips.forEach((c) => (c.btn.isConnected ? renderChip(c) : chips.delete(c))));
	}

	window.lfoPanel = Object.assign(panel, {chip, routeEditor, hookEffectsPanel});
})();
