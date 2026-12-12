# VJ Rig

Venue-agnostic live visuals: S-1–reactive shaders (MIDI + USB audio), shader effects panel, modular scenes, and optional TouchDesigner MIDI clock over OSC.

## Quick start

```bash
git submodule update --init --recursive
npm install
npm start
```

Open [http://localhost:3301](http://localhost:3301) in **Chrome or Edge** (Web MIDI). Saving files under `public/` reloads the page automatically.

Optional seed: `http://localhost:3301/?seed=my-show-seed`

## Keyboard

| Key | Action |
|-----|--------|
| `H` / `?` | Keyboard help (this list, on screen) |
| `E` | Effects panel (shader params + MIDI learn) |
| `S` | Scenes panel (scene params + MIDI learn) |
| `M` | MIDI panel (S-1 knobs + keys, Perform: banks, presets, looks) |
| `A` | Audio panel (levels, beat, FPS) |
| `O` | LFO panel (oscillators and the params they drive) |
| `P` | Plafond 3D: the output on the LED ceiling (240×20, 10 bays, diffusing plexi). Drag inside to orbit; drag the title bar to move the window (double-click: back to the bottom right), the bottom-right corner to resize it. ⚙ ▸ room sets the room size (width, height, bay depth; 2 m of floor in front of the LED ceiling for the booth), ⚙ ▸ camera the camera position (x across, y height, z = distance from the far wall); the camera always stays inside the room — `public/ceiling/ceilingView.js` |
| `L` | Loop countdown (in the audio panel) |
| `G` | Guides: symmetry debug |
| `C` | Toggle download controls |
| `Esc` | Close the open panel (cancels a pending MIDI learn first) |
| `Cmd`/`Ctrl` + `S` | Save the image |
| `0`–`9` | Scene select (buffered, e.g. `1` `2` → scene 12) |

## Roland S-1 (MIDI + USB audio)

Use the S-1 as a linked performance controller: turning Filter / LFO / ENV knobs drives both the synth and the shader FX.

**Setup**

1. USB-C to the computer; **AIRA LINK off**, then power-cycle the S-1 if ports don’t appear.
2. Set the S-1 MIDI channel to **3** (dashboard default).
3. Click the canvas once to unlock audio + MIDI permissions.

All MIDI bindings live in one table, `public/midi/midiRouter.js` (same rules as the TouchDesigner rig), stored in `localStorage` `vjMidiRouter`. The old keys (`vjS1Maps`, `vjS1NoteMaps`, `vjMidiLearns`, `vjSceneNoteMidi`) were migrated once and are left as a backup. Tests: `npm run test:midi`.

**Map panel (`M`)** — pick a shader param for each S-1 knob, in the bank being edited (see Perform below). **Reset defaults** restores the factory panel-M maps (global bank). **Clock overlay** toggles the OSC MIDI-clock HUD (formerly key M).

**Keyboard → effects** (same panel) — **Learn note**, then assign a shader effect. **Hold** (default): the effect is on while the key is down, then goes back to how it was. **Latch**: each Note On flips it; Note Off ignored.

**Perform** (top of panel M; every control has a **MIDI** chip to learn it on an S-1 key or knob):

- **Banks per S-1 pattern** — the S-1 sends a Program Change on ch 16 when its pattern changes. **Learn / edit** = *current S-1 pattern* (default) or *global*: switch the S-1 to pattern 2, learn, and those bindings only work on pattern 2 (same knob, different effect per pattern). Per knob/key the pattern's bindings win; global ones apply when the pattern has none. Until the S-1 has sent a pattern change, learns go to global. **Bank lock** freezes the bank; **Unmap all (pattern N)** clears one pattern.
- **Knob pickup** (on by default) — after a pattern change, a preset or a mouse edit, a knob only takes over once it crosses the param's current value. The panel says which way to turn.
- **Latch** — keys flip instead of hold (learn the S-1 HOLD button to it). Save / Latch themselves stay momentary.
- **↑ / ↓** — move the last effect you drove from the S-1 one place in the pass order (disabled effects included); only an enabled effect moves.
- **Presets 1–7** — hold **Save** + a preset to store the look (pass order + effects on + scene), preset alone to recall it. Param values are not stored: the knobs stay in charge.
- **Looks per S-1 pattern** — **Save look** stores the look in the current pattern (or hold Save while changing pattern). Changing pattern recalls it (**Looks follow S-1 pattern**); **Looks include the scene** off = effects only. Stored in `vjPerform`.

**Default CC map** (MIDI channel 3):

| CC | S-1 | Shader param |
|----|-----|----------------|
| 74 | Filter Cutoff | `pixelSort.threshold` |
| 71 | Filter Reso | `pixelSort.sortAmount` |
| 3 | LFO Rate | `symmetry.rotationSpeed` |
| 13 | LFO Pitch | `symmetry.rotationStartingAngle` (smoothed) |
| 73 | Env Attack | `pixelSort.invert` |
| 75 | Env Decay | `pixelSort.sampleCount` |
| 30 | Env Sustain | `symmetry.translationSpeedX/Y` |
| 72 | Env Release | `symmetry.timeMultiplier` |

**Learn** — press **learn** next to a param in panel **E** (next knob) or the **MIDI** chip in panel **V** (next knob or key). It goes to the bank being edited; a knob learned in panel E replaces that knob's panel-M map in that bank. Scene bindings only fire while their scene is on screen.

**Sound → params** — click **♪** next to a param in panel **E** (effects) or **S** (scenes) to drive it from the sound; its editor opens right under the param (click ♪ again to fold it). Every link is also listed in panel **A** (Audio → params), with:

- **source**: energy, bass, mid, treble, volume, beat (+ subBass, lowMid, highMid, presence)
- **output** min → max (**⇅** inverts: more sound → lower value)
- **ignore below** (noise floor) / **full at** (lower = more sensitive), **threshold** (nothing moves before it), **curve** (>1 softens peaks, <1 punchier), **smooth** (glide)
- a live meter: the sound level, the zone that counts, the threshold, and the value sent

**Audio depth** (panel A and Perform in panel M, MIDI-learnable) scales how much the sound moves every linked param: 0 % leaves them at their output min. A linked param shows the live dot in E / S; click it to take manual control. Links live in `localStorage` `vjAudioLinks`; the three that were hardcoded in `sketch.js` are the defaults (**Reset to default links**). Code: `public/audio/audioLinks.js` (engine) + `audioLinksPanel.js` (UI). Tests: `npm test`.

**LFOs → params** — click **∿** next to a param in panel **E** or **S** to map it to an LFO (the first one, created if needed); its editor opens under the param: which LFO, the range it sweeps (⇅ inverts), on/off. Panel **O** holds the oscillators themselves: shape (sine, triangle, saw ↗ / ↘, square, random S&H, smooth random), free rate in Hz or **sync** (one cycle every ¼ beat … 16 bars), phase, ↺ restart, with a live scope and the params each one drives. **+ map a param…** on each LFO lists the scene's params and every effect's (same ranges as the E / S sliders; a param on another LFO moves over). **MIDI** on each LFO: learn a knob for its **speed** (0.01–20 Hz on a log scale, or the cycle length when synced: knob up = faster) and a key for **on/off**. Synced LFOs follow the MIDI clock (`npm run osc:bridge`) while it runs, phase-locked to its ticks (Start realigns them on the downbeat), and the manual BPM otherwise. **LFO depth** (panel O and Perform in panel M, MIDI-learnable) scales every swing around the middle of its range. An LFO wins over a ♪ sound link on the same param; the live dot in E / S takes manual control as usual. Stored in `localStorage` `vjLfos`. Code: `public/lfo/lfos.js` (engine) + `lfoPanel.js` (UI). Tests: `npm run test:lfo`.

**Audio input** — the input opens only while something uses the sound: a ♪ link that is on (audio depth > 0) and whose effect is enabled / scene is on screen, an audio scene (Spectre), or a scene `beatAmt` above 0. Clicking ♪ to map a param opens it right away; when nothing uses it any more it closes (2 s later). Panel **A** → **Input** picks which input: Auto (S-1 if plugged in, else the default mic — the default), S-1 only (strict: no fallback to the computer's mic), Default input, a specific device, or Off (never). Stored in `localStorage` `vjAudioInput`. Code: `public/audio/audioInput.js`.

## TouchDesigner OSC clock

Terminal 1:

```bash
cp .env.example .env   # set OSC_LOCAL_ADDRESS to your LAN IP if using multicast
npm run osc:bridge
```

Terminal 2: `npm start`

**TouchDesigner OSC Out (unicast):**

- Protocol: Messaging (UDP)
- Network Address: `127.0.0.1`
- Network Port: `1337`
- Local Port: leave empty (do not bind 1337)

Bridge fans out to `ws://localhost:3302`. Sketch connects automatically when `MIDI_CLOCK_CONFIG.ENABLED` is true.

Without TD, test the pipeline:

```bash
npm run osc:test
```

## Layout

```
public/           static sketch (p5 + shaders)
public/midi/      s1Midi.js, midiClockOsc.js
public/scene/     modular scene host
public/scenes/    scene folders
public/library/   generative-utils submodule
scripts/          osc-bridge.js, osc-test.js, dev-server.js
```

## Library submodule

[`jobarbo/generative-utils`](https://github.com/jobarbo/generative-utils) is pinned under `public/library`. `midiClockOsc.js` is vendored in `public/midi/` until that util lands on the library main branch.
