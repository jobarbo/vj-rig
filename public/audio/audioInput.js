/**
 * audioInput — the audio input opens only while something uses the sound
 * (window.audioInput).
 *
 * Something uses it when, right now:
 *   - a ♪ sound link is on, audio depth > 0, and its target is in play
 *     (its effect is enabled / its scene is on screen)
 *   - the scene on screen is an audio visualiser (meta.audio, e.g. Spectre)
 *   - a scene param flagged `audio: true` or named beatAmt is above 0
 * Otherwise nothing is open and the browser doesn't use the microphone.
 * Clicking ♪ to map a param is a user gesture, so the input opens right then.
 * Once nothing uses it any more it closes, after CLOSE_DELAY_MS (so flicking an
 * effect off and on doesn't cut the stream).
 *
 * Panel A "Input" picks WHICH input (stored in localStorage "vjAudioInput"):
 *   auto     S-1 USB audio when plugged in, else the default input (default)
 *   s1       the S-1 only: not plugged in = stays closed
 *   default  the system's default input (usually the built-in microphone)
 *   device   one specific input, by deviceId — strict as well
 *   off      never, whatever uses it
 */
(function () {
	const STORAGE_KEY = "vjAudioInput";
	const SOURCES = ["auto", "off", "s1", "default", "device"];
	const CHECK_MS = 250;
	const CLOSE_DELAY_MS = 2000;

	const getters = {};
	const g = (name) => {
		try {
			// eslint-disable-next-line no-new-func
			getters[name] ||= Function(`return typeof ${name} !== "undefined" ? ${name} : undefined`);
			return getters[name]() ?? window[name];
		} catch (_) {
			return window[name];
		}
	};

	let choice = {source: "auto"};
	let openKey = null; // what is open now ("s1", "device:<id>"…), null = closed
	let unusedSince = 0;
	let lastCheck = 0;
	let lastUsers = [];
	const listeners = new Set();

	function load() {
		try {
			const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
			if (saved && SOURCES.includes(saved.source)) choice = saved;
		} catch (_) {
			/* keep auto */
		}
		if (choice.source === "device" && !choice.deviceId) choice = {source: "auto"};
	}

	function save() {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(choice));
		} catch (err) {
			console.warn("[audioInput] failed to persist:", err);
		}
	}

	// ── who uses the sound right now ──
	function targetInPlay(t) {
		if (t.type === "scene") return window.sceneHost?.currentId === t.scene;
		return !!g("shaderEffects")?.effectsConfig?.[t.effect]?.enabled;
	}

	/** What uses the sound right now (labels for the panel); empty = nothing. */
	function users() {
		const out = [];
		const depth = window.vjPerform?.state.audioDepth ?? 1;
		if (depth > 0) {
			for (const l of window.audioLinks?.list() || []) {
				if (l.enabled && targetInPlay(l.target)) out.push(`♪ ${l.target.type === "fx" ? l.target.effect : l.target.scene}.${l.target.param}`);
			}
		}
		const cur = window.sceneHost?.current;
		if (cur) {
			if (cur.def?.meta?.audio || cur.def?.audio) out.push(`scene ${cur.def.id}`);
			for (const def of cur.def?.meta?.params || []) {
				if ((def.audio || def.name === "beatAmt") && Number(cur.ctx?.params?.[def.name]) > 0) out.push(`${cur.def.id}.${def.name}`);
			}
		}
		return out;
	}

	// ── open / close ──
	const keyOf = (c) => (c.source === "device" ? `device:${c.deviceId}` : c.source);

	function open() {
		const ak = g("audioKnob");
		if (!ak || !g("audioAnalyzer")) return;
		if (choice.source === "s1") ak.setSource("s1", {strict: true});
		else if (choice.source === "device") ak.setSource("microphone", {deviceId: choice.deviceId, strict: true});
		else if (choice.source === "default") ak.setSource("microphone");
		else ak.setSource("s1"); // auto: the S-1 if found, else the default input
		ak.beatPulse = 0;
		openKey = keyOf(choice);
		console.log(`[audioInput] open (${openKey}) for: ${lastUsers.join(", ")}`);
	}

	function close() {
		g("audioAnalyzer")?.stop();
		const ak = g("audioKnob");
		if (ak) ak.beatPulse = 0;
		if (openKey) console.log("[audioInput] closed: nothing uses the sound");
		openKey = null;
	}

	/** Open / close to match what uses the sound. `now` = act without the close delay. */
	function check({now = false} = {}) {
		lastCheck = performance.now();
		lastUsers = users();
		const wanted = choice.source !== "off" && lastUsers.length > 0;
		if (wanted) {
			unusedSince = 0;
			if (openKey !== keyOf(choice)) open();
		} else if (openKey) {
			if (now || choice.source === "off") close();
			else if (!unusedSince) unusedSince = lastCheck;
			else if (lastCheck - unusedSince >= CLOSE_DELAY_MS) close();
		}
		for (const fn of listeners) fn();
	}

	/** Panel loop: re-check a few times a second (effects on/off, scene changes…). */
	function update() {
		if (performance.now() - lastCheck >= CHECK_MS) check();
	}

	function set(next) {
		choice = next.source === "device" ? {source: "device", deviceId: next.deviceId, label: next.label || ""} : {source: next.source};
		save();
		if (openKey) close(); // reopen with the new input if it's still needed
		check({now: true});
	}

	/** Audio inputs the browser lists (labels stay empty until the mic was allowed once). */
	async function devices() {
		if (!navigator.mediaDevices?.enumerateDevices) return [];
		try {
			return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications");
		} catch (_) {
			return [];
		}
	}

	// ── panel A: "Input" row at the top of the audio section ──
	function mountPanel(panelEl) {
		const section = panelEl?.querySelector('[data-section="audio"]');
		if (!section || section.querySelector(".audio-input")) return;
		const row = document.createElement("div");
		row.className = "debug-panel__row audio-input";
		row.title = "Which input to listen to. It only opens while something uses the sound (a ♪ link in play, an audio scene).";
		const label = document.createElement("span");
		label.className = "debug-panel__label";
		label.textContent = "Input";
		const sel = document.createElement("select");
		sel.className = "midi-panel__select audio-input__select";
		sel.addEventListener("keydown", (e) => e.stopPropagation()); // panel shortcuts
		row.append(label, sel);
		const status = document.createElement("div");
		status.className = "debug-panel__row audio-input__status";
		section.insertBefore(status, section.firstChild);
		section.insertBefore(row, section.firstChild);

		const fill = async () => {
			const list = await devices();
			sel.innerHTML = "";
			for (const [v, t] of [
				["auto", "Auto (S-1, else mic)"],
				["s1", "S-1 (USB audio) only"],
				["default", "Default input (mic)"],
				["off", "Off (never)"],
			])
				sel.appendChild(new Option(t, v));
			list.forEach((d, i) => sel.appendChild(new Option(d.label || `Input ${i + 1}`, `device:${d.deviceId}`)));
			// a saved device that isn't plugged in right now still shows as chosen
			if (choice.source === "device" && !list.some((d) => d.deviceId === choice.deviceId)) {
				sel.appendChild(new Option(`${choice.label || "Saved input"} (not found)`, `device:${choice.deviceId}`));
			}
			sel.value = keyOf(choice);
		};
		const renderStatus = () => {
			const text = choice.source === "off" ? "off: never listens" : openKey ? `listening for ${lastUsers.join(", ") || "…"}` : "closed: nothing uses the sound (click ♪ next to a param)";
			if (status.textContent !== text) status.textContent = text;
		};
		sel.addEventListener("pointerdown", fill);
		sel.addEventListener("focus", fill);
		sel.addEventListener("change", () => {
			const v = sel.value;
			if (v.startsWith("device:")) set({source: "device", deviceId: v.slice(7), label: sel.selectedOptions[0]?.textContent || ""});
			else set({source: v});
			sel.blur();
		});
		navigator.mediaDevices?.addEventListener?.("devicechange", fill);
		listeners.add(renderStatus);
		fill();
		renderStatus();
	}

	load();

	window.audioInput = {
		get choice() {
			return {...choice};
		},
		get isOpen() {
			return !!openKey;
		},
		users,
		set,
		check,
		update,
		devices,
		mountPanel,
		/** Boot: the analyzer starts in its "input off" state until something uses the sound. */
		init() {
			g("audioAnalyzer")?.stop();
			// a new / removed / toggled ♪ link: decide now (inside the click, so the browser lets the mic open)
			if (!this._hooked) {
				this._hooked = true;
				window.audioLinks?.onChange(() => check());
			}
			check({now: true});
		},
	};
})();
