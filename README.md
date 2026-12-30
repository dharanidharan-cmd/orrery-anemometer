# Orrery Anemometer (G1473)

A single-screen 2D HTML5 Canvas action-puzzle game set inside a brass celestial observatory.

## Objective
Coordinate epicycle-arm anemometers to equalize wind-speed gauges across all towers (`±2.5 kt` spread at `≥ 50 kt`, held for `1.2 s`) without allowing two identically charged nodes (`+` & `+`, or `−` & `−`) to touch the same brass conduit rail simultaneously.

## Levels
- **Level 1 — Controlled Calibration:** 2 epicycle-arm orreries, 2 brass rails, and 3 wind towers with retrograde planetary arms docked on standby.
- **Level 2 — Retrograde Finale:** 3 epicycle-arm orreries, 3 brass rails, 4 wind towers, and 2 counter-clockwise retrograde planetary arms sweeping across the arena.

## Controls
- **Mouse:** Drag any orrery arm to steer, scroll wheel to step-adjust, click HUD buttons.
- **Keyboard:** `1`/`2`/`3` or `Tab` to select an orrery, `A`/`D` or `←`/`→` to rotate, `Shift` for fine-tuning, `R` for instant restart, `M` to mute SFX, `H` for the in-game guide.

## Running Locally
Open `index.html` in a modern browser or serve the directory with any static HTTP server.

## Project Structure
- `index.html` — Single-screen `1280×720` canvas host
- `style.css` — Viewport framing and brass bezel styles
- `game.js` — Epicycle kinematics, wind-network equations, sub-stepped collision detection, Canvas renderer, and Web Audio synthesizer
