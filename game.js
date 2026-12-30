(() => {
  'use strict';

  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

  const WIDTH = 1280;
  const HEIGHT = 720;
  const ARENA_CX = 640;
  const ARENA_CY = 360;

  const MAX_SLEW_RATE = 3.2;     // rad/s when dragging
  const KEY_ROTATE_RATE = 1.85;  // rad/s when using A/D or Left/Right
  const FINE_SCALE = 0.34;       // Shift modifier for precision alignment
  const SYNC_TOLERANCE = 2.5;    // kt max spread across all towers
  const MIN_EQUILIBRIUM_KT = 50; // kt minimum wind speed to avoid trivial 0-wind lock
  const LOCK_DURATION = 1.2;     // seconds to hold equilibrium to win

  // Palette
  const COL = {
    bgDeep: '#0a101d',
    bgMid: '#121d33',
    brassLight: '#f3d082',
    brassMid: '#c6933d',
    brassDark: '#724f1a',
    copper: '#b8683c',
    plus: '#ffb13b',
    plusGlow: 'rgba(255, 177, 59, 0.55)',
    minus: '#45d8ff',
    minusGlow: 'rgba(69, 216, 255, 0.55)',
    danger: '#ff4d5a',
    safe: '#4ee69f',
    textMain: '#f5ead0',
    textMuted: '#99aac4',
    railBase: '#5d4724',
  };

  // Procedural Web Audio Synthesizer (no external audio assets required)
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this.lastTickAt = 0;
      this.lastWarnAt = 0;
    }

    ensureCtx() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    toggleMute() {
      this.muted = !this.muted;
      return this.muted;
    }

    playGearTick(pitch = 420) {
      const ac = this.ensureCtx();
      if (!ac) return;
      const now = ac.currentTime;
      if (now - this.lastTickAt < 0.065) return;
      this.lastTickAt = now;

      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(pitch, now);
      osc.frequency.exponentialRampToValueAtTime(pitch * 0.55, now + 0.035);
      gain.gain.setValueAtTime(0.045, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.045);
    }

    playWarningTick() {
      const ac = this.ensureCtx();
      if (!ac) return;
      const now = ac.currentTime;
      if (now - this.lastWarnAt < 0.32) return;
      this.lastWarnAt = now;

      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.setValueAtTime(620, now + 0.05);
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    }

    playShortCircuit() {
      const ac = this.ensureCtx();
      if (!ac) return;
      const now = ac.currentTime;
      const osc = ac.createOscillator();
      const osc2 = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sawtooth';
      osc2.type = 'square';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.42);
      osc2.frequency.setValueAtTime(311, now);
      osc2.frequency.exponentialRampToValueAtTime(48, now + 0.42);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
      osc.connect(gain);
      osc2.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc2.start(now);
      osc.stop(now + 0.46);
      osc2.stop(now + 0.46);
    }

    playWinChord() {
      const ac = this.ensureCtx();
      if (!ac) return;
      const now = ac.currentTime;
      const freqs = [261.63, 329.63, 392.0, 523.25];
      freqs.forEach((f, idx) => {
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, now + idx * 0.06);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.06);
        gain.gain.linearRampToValueAtTime(0.08, now + idx * 0.06 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.06 + 0.85);
        osc.connect(gain);
        gain.connect(ac.destination);
        osc.start(now + idx * 0.06);
        osc.stop(now + idx * 0.06 + 0.9);
      });
    }
  }

  const sfx = new SoundEngine();

  function deg2rad(deg) {
    return (deg * Math.PI) / 180;
  }

  function rad2deg(rad) {
    let d = ((rad * 180) / Math.PI) % 360;
    if (d < 0) d += 360;
    return d;
  }

  function wrapAngle(a) {
    let r = (a + Math.PI) % (2 * Math.PI);
    if (r < 0) r += 2 * Math.PI;
    return r - Math.PI;
  }

  function windCapture(theta, ventAngle) {
    return 0.5 * (1 + Math.cos(theta - ventAngle));
  }

  // Level definitions
  function createLevelConfig(levelNum) {
    if (levelNum === 1) {
      return {
        num: 1,
        title: 'LEVEL 1 · CONTROLLED CALIBRATION',
        subtitle: 'Equalize all 3 Tower Gauges (≥ 50 kt) without matching charges touching the same rail.',
        hint: 'Retrograde Planetary Arms are docked on standby. Drag or use [A/D] / [←/→] to rotate Orreries [1] & [2].',
        orreries: [
          {
            id: 'A',
            label: 'ORRERY A',
            x: 455,
            y: 360,
            r1: 105,
            r2: 52,
            gearRatio: 2,
            gearOffset: 0,
            startAngle: deg2rad(45),
            angle: deg2rad(45),
            cupSpin: 0,
            vents: [
              { angle: deg2rad(210), towerId: 'T1', label: 'I' },
              { angle: deg2rad(330), towerId: 'T2', label: 'II' },
            ],
          },
          {
            id: 'B',
            label: 'ORRERY B',
            x: 825,
            y: 360,
            r1: 105,
            r2: 52,
            gearRatio: 2,
            gearOffset: 0,
            startAngle: deg2rad(135),
            angle: deg2rad(135),
            cupSpin: 0,
            vents: [
              { angle: deg2rad(210), towerId: 'T2', label: 'II' },
              { angle: deg2rad(330), towerId: 'T3', label: 'III' },
            ],
          },
        ],
        rails: [
          { id: 'R_UPPER', name: 'Upper Rail', y: 295, x1: 270, x2: 1010, hitHalfHeight: 6 },
          { id: 'R_LOWER', name: 'Lower Rail', y: 425, x1: 270, x2: 1010, hitHalfHeight: 6 },
        ],
        retrogradeArms: [
          {
            id: 'RETRO_DOCKED',
            label: 'STANDBY ARM',
            cx: 640,
            cy: 360,
            radius: 268,
            angle: deg2rad(-90),
            omega: 0,
            active: false,
            plusEnd: 1,
          },
        ],
        towers: [
          {
            id: 'T1',
            name: 'TOWER I',
            sub: 'WEST SPIRE',
            x: 24,
            y: 190,
            w: 176,
            h: 220,
            pipePortX: 200,
            pipePortY: 300,
            speed: 0,
            compute: (o) => 22 + 56 * windCapture(o[0].angle, deg2rad(210)),
          },
          {
            id: 'T2',
            name: 'TOWER II',
            sub: 'NORTH-EAST',
            x: 1080,
            y: 92,
            w: 176,
            h: 220,
            pipePortX: 1080,
            pipePortY: 202,
            speed: 0,
            compute: (o) =>
              13 +
              34 * windCapture(o[0].angle, deg2rad(330)) +
              34 * windCapture(o[1].angle, deg2rad(210)),
          },
          {
            id: 'T3',
            name: 'TOWER III',
            sub: 'SOUTH-EAST',
            x: 1080,
            y: 356,
            w: 176,
            h: 220,
            pipePortX: 1080,
            pipePortY: 466,
            speed: 0,
            compute: (o) => 22 + 56 * windCapture(o[1].angle, deg2rad(330)),
          },
        ],
      };
    }

    // Level 2: High-pressure finale with 3 Orreries, 4 Towers, 3 Rails, and 2 active Retrograde Arms
    return {
      num: 2,
      title: 'LEVEL 2 · RETROGRADE FINALE',
      subtitle: 'Equalize all 4 Tower Gauges (≥ 50 kt). Avoid identical charges on rails & planetary collisions!',
      hint: 'Time moves around the counter-clockwise Retrograde Planetary Arms. Hold [Shift] for fine-tuning.',
      orreries: [
        {
          id: 'A',
          label: 'ORRERY A',
          x: 360,
          y: 360,
          r1: 96,
          r2: 46,
          gearRatio: 2,
          gearOffset: Math.PI / 2,
          startAngle: deg2rad(315),
          angle: deg2rad(315),
          cupSpin: 0,
          vents: [
            { angle: deg2rad(225), towerId: 'T1', label: 'I' },
            { angle: deg2rad(135), towerId: 'T3', label: 'III' },
          ],
        },
        {
          id: 'B',
          label: 'ORRERY B',
          x: 640,
          y: 360,
          r1: 92,
          r2: 46,
          gearRatio: 2,
          gearOffset: Math.PI / 2,
          startAngle: deg2rad(270),
          angle: deg2rad(270),
          cupSpin: 0,
          vents: [
            { angle: deg2rad(270), towerId: 'T1', label: 'I/II' },
            { angle: deg2rad(90), towerId: 'T3', label: 'III/IV' },
          ],
        },
        {
          id: 'C',
          label: 'ORRERY C',
          x: 920,
          y: 360,
          r1: 96,
          r2: 46,
          gearRatio: 2,
          gearOffset: Math.PI / 2,
          startAngle: deg2rad(135),
          angle: deg2rad(135),
          cupSpin: 0,
          vents: [
            { angle: deg2rad(315), towerId: 'T2', label: 'II' },
            { angle: deg2rad(45), towerId: 'T4', label: 'IV' },
          ],
        },
      ],
      rails: [
        { id: 'R_UPPER', name: 'Upper Rail', y: 275, x1: 222, x2: 1058, hitHalfHeight: 6 },
        { id: 'R_MID', name: 'Center Rail', y: 360, x1: 222, x2: 1058, hitHalfHeight: 6 },
        { id: 'R_LOWER', name: 'Lower Rail', y: 445, x1: 222, x2: 1058, hitHalfHeight: 6 },
      ],
      retrogradeArms: [
        {
          id: 'RETRO_INNER',
          label: 'INNER RETROGRADE',
          cx: 640,
          cy: 360,
          radius: 175,
          angle: deg2rad(140),
          omega: -0.48, // counter-clockwise retrograde
          active: true,
          plusEnd: 1,
        },
        {
          id: 'RETRO_OUTER',
          label: 'OUTER RETROGRADE',
          cx: 640,
          cy: 360,
          radius: 315,
          angle: deg2rad(230), // phase-locked +90 deg from inner so they never self-short on rails
          omega: -0.48,
          active: true,
          plusEnd: -1,
        },
      ],
      towers: [
        {
          id: 'T1',
          name: 'TOWER I',
          sub: 'NORTH-WEST',
          x: 20,
          y: 92,
          w: 172,
          h: 220,
          pipePortX: 192,
          pipePortY: 202,
          speed: 0,
          compute: (o) =>
            15 +
            50 * windCapture(o[0].angle, deg2rad(225)) +
            30 * windCapture(o[1].angle, deg2rad(270)),
        },
        {
          id: 'T3',
          name: 'TOWER III',
          sub: 'SOUTH-WEST',
          x: 20,
          y: 356,
          w: 172,
          h: 220,
          pipePortX: 192,
          pipePortY: 466,
          speed: 0,
          compute: (o) =>
            15 +
            50 * windCapture(o[0].angle, deg2rad(135)) +
            30 * windCapture(o[1].angle, deg2rad(90)),
        },
        {
          id: 'T2',
          name: 'TOWER II',
          sub: 'NORTH-EAST',
          x: 1088,
          y: 92,
          w: 172,
          h: 220,
          pipePortX: 1088,
          pipePortY: 202,
          speed: 0,
          compute: (o) =>
            15 +
            50 * windCapture(o[2].angle, deg2rad(315)) +
            30 * windCapture(o[1].angle, deg2rad(270)),
        },
        {
          id: 'T4',
          name: 'TOWER IV',
          sub: 'SOUTH-EAST',
          x: 1088,
          y: 356,
          w: 172,
          h: 220,
          pipePortX: 1088,
          pipePortY: 466,
          speed: 0,
          compute: (o) =>
            15 +
            50 * windCapture(o[2].angle, deg2rad(45)) +
            30 * windCapture(o[1].angle, deg2rad(90)),
        },
      ],
    };
  }

  // Game State
  const state = {
    mode: 'TITLE', // TITLE | PLAYING | WIN_LEVEL | LOSE | VICTORY
    levelNum: 1,
    level: createLevelConfig(1),
    selectedOrreryIdx: 0,
    syncTimer: 0,
    elapsedTime: 0,
    levelTimes: { 1: 0, 2: 0 },
    retries: 0,
    failReason: '',
    failPoint: null,
    failRailId: null,
    shakeTimer: 0,
    showHelp: false,
    railStates: [],
    warnings: [],
    particles: [],
    windDots: [],
    stars: [],
    buttons: [], // Interactive canvas UI buttons for clean single-screen control
    drag: {
      active: false,
      orreryIdx: -1,
      mouseX: 0,
      mouseY: 0,
    },
    hoverOrreryIdx: -1,
    keys: new Set(),
    lastFrameTime: performance.now(),
  };

  // Populate celestial background stars once
  for (let i = 0; i < 95; i++) {
    state.stars.push({
      x: Math.random() * WIDTH,
      y: Math.random() * HEIGHT,
      r: 0.6 + Math.random() * 1.4,
      phase: Math.random() * Math.PI * 2,
      speed: 0.6 + Math.random() * 1.5,
    });
  }

  // Wind particles flowing along pipes
  function initWindDots() {
    state.windDots = [];
    for (let i = 0; i < 42; i++) {
      state.windDots.push({
        t: Math.random(),
        pipeIdx: i,
      });
    }
  }
  initWindDots();

  function spawnSparks(x, y, color, count = 28) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 240;
      state.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.45 + Math.random() * 0.5,
        maxLife: 0.95,
        color,
        r: 2 + Math.random() * 3,
      });
    }
  }

  function loadLevel(num, startPlaying = true) {
    state.levelNum = num;
    state.level = createLevelConfig(num);
    state.selectedOrreryIdx = 0;
    state.syncTimer = 0;
    state.elapsedTime = 0;
    state.failReason = '';
    state.failPoint = null;
    state.failRailId = null;
    state.shakeTimer = 0;
    state.drag.active = false;
    state.drag.orreryIdx = -1;
    state.particles = [];
    if (startPlaying) {
      state.mode = 'PLAYING';
    }
    evaluateGeometryAndPhysics();
  }

  function getOrreryKinematics(orrery) {
    const p1x = orrery.x + orrery.r1 * Math.cos(orrery.angle);
    const p1y = orrery.y + orrery.r1 * Math.sin(orrery.angle);
    const phi = orrery.gearRatio * orrery.angle + orrery.gearOffset;
    const dx = orrery.r2 * Math.cos(phi);
    const dy = orrery.r2 * Math.sin(phi);
    return {
      cupX: p1x,
      cupY: p1y,
      phi,
      plusX: p1x + dx,
      plusY: p1y + dy,
      minusX: p1x - dx,
      minusY: p1y - dy,
    };
  }

  function getRetrogradePlanets(arm) {
    const dx = arm.radius * Math.cos(arm.angle);
    const dy = arm.radius * Math.sin(arm.angle);
    const plusSign = arm.plusEnd;
    return [
      {
        x: arm.cx + plusSign * dx,
        y: arm.cy + plusSign * dy,
        charge: '+',
        radius: 14,
        ownerId: arm.id,
        label: arm.label + ' (+)',
      },
      {
        x: arm.cx - plusSign * dx,
        y: arm.cy - plusSign * dy,
        charge: '-',
        radius: 14,
        ownerId: arm.id,
        label: arm.label + ' (-)',
      },
    ];
  }

  function evaluateGeometryAndPhysics() {
    const lvl = state.level;

    // 1. Update Tower wind speeds
    let minKt = Infinity;
    let maxKt = -Infinity;
    let sumKt = 0;
    for (const tower of lvl.towers) {
      tower.speed = tower.compute(lvl.orreries);
      if (tower.speed < minKt) minKt = tower.speed;
      if (tower.speed > maxKt) maxKt = tower.speed;
      sumKt += tower.speed;
    }
    lvl.spreadKt = maxKt - minKt;
    lvl.avgKt = sumKt / lvl.towers.length;
    lvl.minKt = minKt;
    lvl.isEqualized = lvl.spreadKt <= SYNC_TOLERANCE && minKt >= MIN_EQUILIBRIUM_KT;

    // 2. Gather all charged nodes (Orrery nodes + active Retrograde Planetary orbs)
    const nodes = [];
    const cupHeads = [];
    for (const orr of lvl.orreries) {
      const k = getOrreryKinematics(orr);
      orr._kin = k;
      cupHeads.push({ x: k.cupX, y: k.cupY, radius: 15, orrery: orr });
      nodes.push({
        x: k.plusX,
        y: k.plusY,
        charge: '+',
        radius: 10,
        ownerId: orr.id,
        label: `Orrery ${orr.id} (+)`,
      });
      nodes.push({
        x: k.minusX,
        y: k.minusY,
        charge: '-',
        radius: 10,
        ownerId: orr.id,
        label: `Orrery ${orr.id} (-)`,
      });
    }

    const activePlanets = [];
    for (const arm of lvl.retrogradeArms) {
      if (!arm.active) continue;
      const planets = getRetrogradePlanets(arm);
      arm._planets = planets;
      for (const p of planets) {
        nodes.push(p);
        activePlanets.push(p);
      }
    }

    // 3. Evaluate Node-to-Rail collisions and pre-collision warnings
    state.railStates = [];
    state.warnings = [];

    for (const rail of lvl.rails) {
      const plusHits = [];
      const minusHits = [];
      const nearPlus = [];
      const nearMinus = [];

      for (const n of nodes) {
        const inX = n.x >= rail.x1 - n.radius * 0.5 && n.x <= rail.x2 + n.radius * 0.5;
        if (!inX) continue;
        const distY = Math.abs(n.y - rail.y);
        const touchThresh = rail.hitHalfHeight + n.radius * 0.55;
        if (distY <= touchThresh) {
          if (n.charge === '+') plusHits.push(n);
          else minusHits.push(n);
        } else if (distY <= 46) {
          if (n.charge === '+') nearPlus.push(n);
          else nearMinus.push(n);
        }
      }

      if (plusHits.length >= 1) {
        for (const np of nearPlus) {
          state.warnings.push({ type: 'rail', rail, node: np, charge: '+' });
        }
      }
      if (minusHits.length >= 1) {
        for (const nm of nearMinus) {
          state.warnings.push({ type: 'rail', rail, node: nm, charge: '-' });
        }
      }

      state.railStates.push({
        rail,
        plusHits,
        minusHits,
        shortPlus: plusHits.length >= 2,
        shortMinus: minusHits.length >= 2,
      });

      if (state.mode === 'PLAYING') {
        if (plusHits.length >= 2) {
          triggerLose(
            `Two (+) Positive nodes (${plusHits[0].label} & ${plusHits[1].label}) touched the ${rail.name} simultaneously!`,
            { x: (plusHits[0].x + plusHits[1].x) * 0.5, y: rail.y },
            rail.id
          );
          return;
        }
        if (minusHits.length >= 2) {
          triggerLose(
            `Two (-) Negative nodes (${minusHits[0].label} & ${minusHits[1].label}) touched the ${rail.name} simultaneously!`,
            { x: (minusHits[0].x + minusHits[1].x) * 0.5, y: rail.y },
            rail.id
          );
          return;
        }
      }
    }

    // 4. Evaluate Planet-to-CupHead sprite collisions (Level 2)
    for (const cup of cupHeads) {
      cup.orrery._planetWarn = false;
      for (const planet of activePlanets) {
        const d = Math.hypot(planet.x - cup.x, planet.y - cup.y);
        if (d < cup.radius + planet.radius) {
          if (state.mode === 'PLAYING') {
            triggerLose(
              `Retrograde Planet (${planet.label}) collided with Orrery ${cup.orrery.id}'s Anemometer Head!`,
              { x: (cup.x + planet.x) * 0.5, y: (cup.y + planet.y) * 0.5 },
              null
            );
            return;
          }
        } else if (d < 85) {
          cup.orrery._planetWarn = true;
        }
      }
    }

    if (state.mode === 'PLAYING' && (state.warnings.length > 0 || cupHeads.some((c) => c.orrery._planetWarn))) {
      sfx.playWarningTick();
    }
  }

  function triggerLose(reason, point, railId) {
    state.mode = 'LOSE';
    state.failReason = reason;
    state.failPoint = point;
    state.failRailId = railId;
    state.shakeTimer = 0.45;
    state.drag.active = false;
    spawnSparks(point.x, point.y, COL.danger, 38);
    spawnSparks(point.x, point.y, '#ffffff', 14);
    sfx.playShortCircuit();
  }

  function update(dt) {
    // Update particles always
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
      p.life -= dt;
      if (p.life <= 0) state.particles.splice(i, 1);
    }

    if (state.shakeTimer > 0) {
      state.shakeTimer = Math.max(0, state.shakeTimer - dt);
    }

    // Wind stream dots animate gently in all states
    for (const wd of state.windDots) {
      wd.t = (wd.t + dt * 0.55) % 1;
    }

    // Title screen gentle background idle motion
    if (state.mode === 'TITLE') {
      for (const orr of state.level.orreries) {
        orr.cupSpin += dt * 3.2;
      }
      evaluateGeometryAndPhysics();
      return;
    }

    if (state.mode !== 'PLAYING') {
      return;
    }

    state.elapsedTime += dt;

    const shiftHeld = state.keys.has('ShiftLeft') || state.keys.has('ShiftRight');
    let keyDir = 0;
    if (state.keys.has('KeyA') || state.keys.has('ArrowLeft')) keyDir -= 1;
    if (state.keys.has('KeyD') || state.keys.has('ArrowRight')) keyDir += 1;

    // Sub-step motion to prevent collision tunneling
    const SUBSTEPS = 4;
    const subDt = dt / SUBSTEPS;

    for (let s = 0; s < SUBSTEPS; s++) {
      if (state.mode !== 'PLAYING') break;

      // Rotate dragged orrery smoothly toward pointer
      if (state.drag.active && state.drag.orreryIdx >= 0) {
        const orr = state.level.orreries[state.drag.orreryIdx];
        const target = Math.atan2(state.drag.mouseY - orr.y, state.drag.mouseX - orr.x);
        const diff = wrapAngle(target - orr.angle);
        const maxStep = MAX_SLEW_RATE * (shiftHeld ? FINE_SCALE : 1) * subDt;
        const step = Math.abs(diff) <= maxStep ? diff : Math.sign(diff) * maxStep;
        if (Math.abs(step) > 0.0005) {
          orr.angle += step;
          sfx.playGearTick(380 + (state.drag.orreryIdx * 55));
        }
      } else if (keyDir !== 0) {
        const orr = state.level.orreries[state.selectedOrreryIdx];
        const rate = KEY_ROTATE_RATE * (shiftHeld ? FINE_SCALE : 1);
        orr.angle += keyDir * rate * subDt;
        sfx.playGearTick(380 + (state.selectedOrreryIdx * 55));
      }

      // Spin anemometer cups visually proportional to connected tower airflow
      for (const orr of state.level.orreries) {
        let localWind = 0;
        for (const v of orr.vents) {
          localWind += windCapture(orr.angle, v.angle);
        }
        orr.cupSpin += subDt * (2.5 + localWind * 6.0);
      }

      // Advance Retrograde Planetary Arms
      for (const arm of state.level.retrogradeArms) {
        if (arm.active) {
          arm.angle += arm.omega * subDt;
        }
      }

      evaluateGeometryAndPhysics();
    }

    if (state.mode !== 'PLAYING') return;

    // Check Equilibrium Sync Lock-In
    if (state.level.isEqualized) {
      state.syncTimer += dt;
      if (state.syncTimer >= LOCK_DURATION) {
        state.levelTimes[state.levelNum] = state.elapsedTime;
        sfx.playWinChord();
        spawnSparks(ARENA_CX, ARENA_CY, COL.safe, 42);
        spawnSparks(ARENA_CX, ARENA_CY, COL.brassLight, 26);
        if (state.levelNum === 1) {
          state.mode = 'WIN_LEVEL';
        } else {
          state.mode = 'VICTORY';
        }
      }
    } else {
      state.syncTimer = Math.max(0, state.syncTimer - dt * 1.8);
    }
  }

  // ===================== RENDERING =====================

  function drawRoundedRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function renderBackground(timeSec) {
    const grad = ctx.createRadialGradient(ARENA_CX, ARENA_CY, 60, ARENA_CX, ARENA_CY, 760);
    grad.addColorStop(0, '#16233d');
    grad.addColorStop(0.65, '#0d1526');
    grad.addColorStop(1, '#070b14');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Subtle twinkling observatory stars
    for (const s of state.stars) {
      const alpha = 0.16 + 0.22 * (0.5 + 0.5 * Math.sin(timeSec * s.speed + s.phase));
      ctx.fillStyle = `rgba(220, 232, 255, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Astrolabe celestial rings in arena center
    ctx.save();
    ctx.translate(ARENA_CX, ARENA_CY);
    const ringRadii = [120, 210, 290, 355];
    for (let i = 0; i < ringRadii.length; i++) {
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(198, 147, 61, 0.14)' : 'rgba(69, 216, 255, 0.09)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, ringRadii[i], 0, Math.PI * 2);
      ctx.stroke();
    }
    // Crosshairs
    ctx.strokeStyle = 'rgba(198, 147, 61, 0.08)';
    ctx.beginPath();
    ctx.moveTo(-400, 0);
    ctx.lineTo(400, 0);
    ctx.moveTo(0, -280);
    ctx.lineTo(0, 280);
    ctx.stroke();
    ctx.restore();
  }

  function renderWindPipes() {
    const lvl = state.level;
    let dotCounter = 0;

    for (const orr of lvl.orreries) {
      for (const vent of orr.vents) {
        const vx = orr.x + (orr.r1 + 18) * Math.cos(vent.angle);
        const vy = orr.y + (orr.r1 + 18) * Math.sin(vent.angle);
        const tower = lvl.towers.find((t) => t.id === vent.towerId);
        if (!tower) continue;

        const capture = windCapture(orr.angle, vent.angle);
        const cx = (vx + tower.pipePortX) * 0.5;
        const cy = vy < ARENA_CY ? Math.min(vy, tower.pipePortY) - 36 : Math.max(vy, tower.pipePortY) + 36;

        // Brass pipe casing
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(vx, vy);
        ctx.quadraticCurveTo(cx, cy, tower.pipePortX, tower.pipePortY);
        ctx.strokeStyle = 'rgba(114, 79, 26, 0.55)';
        ctx.lineWidth = 9;
        ctx.stroke();

        // Inner aether wind glow proportional to capture
        ctx.strokeStyle = `rgba(69, 216, 255, ${(0.12 + capture * 0.52).toFixed(2)})`;
        ctx.lineWidth = 2 + capture * 3.5;
        ctx.stroke();

        // Animated airflow pulses along quadratic bezier
        for (let k = 0; k < 3; k++) {
          const wd = state.windDots[(dotCounter + k) % state.windDots.length];
          const t = (wd.t + k * 0.33) % 1;
          const inv = 1 - t;
          const px = inv * inv * vx + 2 * inv * t * cx + t * t * tower.pipePortX;
          const py = inv * inv * vy + 2 * inv * t * cy + t * t * tower.pipePortY;
          ctx.fillStyle = `rgba(170, 244, 255, ${(0.25 + capture * 0.75).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(px, py, 1.8 + capture * 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
        dotCounter += 3;
        ctx.restore();
      }
    }
  }

  function renderRetrogradeTracksAndArms() {
    const lvl = state.level;
    for (const arm of lvl.retrogradeArms) {
      ctx.save();
      if (!arm.active) {
        // Level 1: Docked Standby Ring & Clamped Arm
        ctx.setLineDash([6, 8]);
        ctx.strokeStyle = 'rgba(198, 147, 61, 0.16)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(arm.cx, arm.cy, arm.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Docked brass arm at top
        const px = arm.cx + arm.radius * Math.cos(arm.angle);
        const py = arm.cy + arm.radius * Math.sin(arm.angle);
        ctx.strokeStyle = 'rgba(130, 102, 54, 0.5)';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(arm.cx, arm.cy - 20);
        ctx.lineTo(px, py);
        ctx.stroke();

        // Dock clamp badge
        drawRoundedRect(px - 108, py - 14, 216, 26, 6);
        ctx.fillStyle = 'rgba(17, 25, 42, 0.9)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(198, 147, 61, 0.55)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = COL.brassLight;
        ctx.font = 'bold 11px Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('RETROGRADE ARMS: STANDBY', px, py - 1);
        ctx.restore();
        continue;
      }

      // Active Level 2 Retrograde Orbit Track
      ctx.setLineDash([8, 8]);
      ctx.strokeStyle = 'rgba(255, 110, 96, 0.25)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(arm.cx, arm.cy, arm.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Directional counter-clockwise arrow glyphs on orbit
      for (let a = 0; a < 4; a++) {
        const ang = arm.angle + a * (Math.PI / 2) + 0.35;
        const ax = arm.cx + arm.radius * Math.cos(ang);
        const ay = arm.cy + arm.radius * Math.sin(ang);
        ctx.save();
        ctx.translate(ax, ay);
        ctx.rotate(ang - Math.PI / 2); // counter-clockwise tangent
        ctx.fillStyle = 'rgba(255, 128, 112, 0.45)';
        ctx.beginPath();
        ctx.moveTo(6, 0);
        ctx.lineTo(-4, -4);
        ctx.lineTo(-4, 4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Retrograde Brass Beam across center
      const planets = arm._planets || getRetrogradePlanets(arm);
      ctx.strokeStyle = 'rgba(184, 104, 60, 0.65)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(planets[0].x, planets[0].y);
      ctx.lineTo(planets[1].x, planets[1].y);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(243, 208, 130, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Render Charged Planetary Orbs
      for (const p of planets) {
        drawChargedNode(p.x, p.y, p.radius, p.charge, true);
      }

      ctx.restore();
    }
  }

  function renderRails() {
    for (const rs of state.railStates) {
      const { rail, plusHits, minusHits, shortPlus, shortMinus } = rs;
      const isFailed = state.failRailId === rail.id;
      const hasPlus = plusHits.length > 0;
      const hasMinus = minusHits.length > 0;

      ctx.save();

      // Outer conductor aura if energized
      if (hasPlus || hasMinus || isFailed) {
        ctx.strokeStyle = isFailed
          ? 'rgba(255, 77, 90, 0.7)'
          : hasPlus && hasMinus
            ? 'rgba(170, 235, 180, 0.35)'
            : hasPlus
              ? 'rgba(255, 177, 59, 0.45)'
              : 'rgba(69, 216, 255, 0.45)';
        ctx.lineWidth = 18;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(rail.x1, rail.y);
        ctx.lineTo(rail.x2, rail.y);
        ctx.stroke();
      }

      // Main brass rail bar
      const railGrad = ctx.createLinearGradient(0, rail.y - 5, 0, rail.y + 5);
      railGrad.addColorStop(0, '#c79744');
      railGrad.addColorStop(0.5, '#f2d38a');
      railGrad.addColorStop(1, '#6f4e1b');
      ctx.strokeStyle = isFailed ? COL.danger : railGrad;
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(rail.x1, rail.y);
      ctx.lineTo(rail.x2, rail.y);
      ctx.stroke();

      // Inner live charge filament
      if (hasPlus || hasMinus) {
        ctx.strokeStyle = shortPlus || shortMinus
          ? '#ffffff'
          : hasPlus && hasMinus
            ? '#c9ffe0'
            : hasPlus
              ? COL.plus
              : COL.minus;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(rail.x1, rail.y);
        ctx.lineTo(rail.x2, rail.y);
        ctx.stroke();
      }

      // End-cap status badges on Left & Right of Rail
      const badgeX = rail.x1 - 14;
      ctx.fillStyle = '#101829';
      ctx.strokeStyle = hasPlus || hasMinus ? '#d4a34a' : '#4a5c7a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(badgeX, rail.y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = 'bold 11px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (hasPlus && hasMinus) {
        ctx.fillStyle = '#c9ffe0';
        ctx.fillText('±', badgeX, rail.y + 0.5);
      } else if (hasPlus) {
        ctx.fillStyle = COL.plus;
        ctx.fillText('+', badgeX, rail.y + 0.5);
      } else if (hasMinus) {
        ctx.fillStyle = COL.minus;
        ctx.fillText('−', badgeX, rail.y + 0.5);
      } else {
        ctx.fillStyle = '#5e708e';
        ctx.fillText('0', badgeX, rail.y + 0.5);
      }

      // Subtle rail name tag on right end
      ctx.fillStyle = 'rgba(186, 200, 224, 0.45)';
      ctx.font = '10px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(rail.name.toUpperCase(), rail.x2 + 10, rail.y + 0.5);

      ctx.restore();
    }

    // Draw pre-collision warning tethers
    if (state.warnings.length > 0 && state.mode === 'PLAYING') {
      const pulse = 0.45 + 0.45 * Math.sin(performance.now() * 0.018);
      ctx.save();
      for (const w of state.warnings) {
        ctx.strokeStyle = `rgba(255, 77, 90, ${pulse.toFixed(2)})`;
        ctx.lineWidth = 2.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(w.node.x, w.node.y);
        ctx.lineTo(w.node.x, w.rail.y);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawChargedNode(x, y, radius, charge, isPlanet = false) {
    const isPlus = charge === '+';
    const baseCol = isPlus ? COL.plus : COL.minus;
    const glowCol = isPlus ? COL.plusGlow : COL.minusGlow;

    ctx.save();
    // Glow halo
    const g = ctx.createRadialGradient(x, y, 2, x, y, radius * 2.1);
    g.addColorStop(0, glowCol);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, radius * 2.1, 0, Math.PI * 2);
    ctx.fill();

    // Brass rim & orb body
    ctx.fillStyle = isPlanet ? '#2a1d14' : '#131d30';
    ctx.strokeStyle = baseCol;
    ctx.lineWidth = isPlanet ? 3 : 2.5;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Inner symbol (+ or -)
    ctx.fillStyle = baseCol;
    ctx.font = `bold ${isPlanet ? 16 : 13}px Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isPlus ? '+' : '−', x, y + 0.5);
    ctx.restore();
  }

  function renderOrreries() {
    const lvl = state.level;

    for (let idx = 0; idx < lvl.orreries.length; idx++) {
      const orr = lvl.orreries[idx];
      const kin = orr._kin || getOrreryKinematics(orr);
      const isSelected = idx === state.selectedOrreryIdx;
      const isHovered = idx === state.hoverOrreryIdx;

      ctx.save();

      // Selection / Hover Ring Halo
      if (isSelected || isHovered) {
        ctx.strokeStyle = isSelected ? 'rgba(243, 208, 130, 0.45)' : 'rgba(243, 208, 130, 0.22)';
        ctx.lineWidth = isSelected ? 3 : 1.5;
        ctx.beginPath();
        ctx.arc(orr.x, orr.y, orr.r1 + 26, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Main Brass Orrery Ring & Degree Ticks
      ctx.strokeStyle = 'rgba(198, 147, 61, 0.42)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(orr.x, orr.y, orr.r1, 0, Math.PI * 2);
      ctx.stroke();

      for (let deg = 0; deg < 360; deg += 15) {
        const a = deg2rad(deg);
        const inner = deg % 45 === 0 ? orr.r1 - 8 : orr.r1 - 4;
        ctx.strokeStyle = deg % 45 === 0 ? 'rgba(243, 208, 130, 0.55)' : 'rgba(198, 147, 61, 0.28)';
        ctx.lineWidth = deg % 45 === 0 ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(orr.x + inner * Math.cos(a), orr.y + inner * Math.sin(a));
        ctx.lineTo(orr.x + orr.r1 * Math.cos(a), orr.y + orr.r1 * Math.sin(a));
        ctx.stroke();
      }

      // Faint mathematical epicycle path locus (360-deg preview of + node orbit)
      ctx.beginPath();
      for (let deg = 0; deg <= 360; deg += 6) {
        const th = deg2rad(deg);
        const ph = orr.gearRatio * th + orr.gearOffset;
        const lx = orr.x + orr.r1 * Math.cos(th) + orr.r2 * Math.cos(ph);
        const ly = orr.y + orr.r1 * Math.sin(th) + orr.r2 * Math.sin(ph);
        if (deg === 0) ctx.moveTo(lx, ly);
        else ctx.lineTo(lx, ly);
      }
      ctx.strokeStyle = 'rgba(243, 208, 130, 0.11)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Wind Intake Vents on Ring Perimeter
      for (const v of orr.vents) {
        const vx = orr.x + (orr.r1 + 14) * Math.cos(v.angle);
        const vy = orr.y + (orr.r1 + 14) * Math.sin(v.angle);
        const cap = windCapture(orr.angle, v.angle);

        ctx.fillStyle = `rgba(69, 216, 255, ${(0.25 + cap * 0.7).toFixed(2)})`;
        ctx.strokeStyle = COL.brassMid;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(vx, vy, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Vent target tower label
        const tx = orr.x + (orr.r1 + 31) * Math.cos(v.angle);
        const ty = orr.y + (orr.r1 + 31) * Math.sin(v.angle);
        ctx.fillStyle = '#bfefff';
        ctx.font = 'bold 10px Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(v.label, tx, ty);
      }

      // Epicycle Local Orbit Circle around Cup-Head
      ctx.strokeStyle = 'rgba(243, 208, 130, 0.2)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(kin.cupX, kin.cupY, orr.r2, 0, Math.PI * 2);
      ctx.stroke();

      // Primary Brass Carrier Arm (Hub -> Cup-Head)
      ctx.strokeStyle = '#724f1a';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(orr.x, orr.y);
      ctx.lineTo(kin.cupX, kin.cupY);
      ctx.stroke();

      ctx.strokeStyle = isSelected ? COL.brassLight : COL.brassMid;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(orr.x, orr.y);
      ctx.lineTo(kin.cupX, kin.cupY);
      ctx.stroke();

      // Epicycle Cross-Arm (Minus Node <-> Plus Node through Cup-Head)
      ctx.strokeStyle = '#c89e4b';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(kin.minusX, kin.minusY);
      ctx.lineTo(kin.plusX, kin.plusY);
      ctx.stroke();

      // Central Brass Gear Hub
      ctx.fillStyle = '#1d273b';
      ctx.strokeStyle = isSelected ? COL.brassLight : COL.brassMid;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(orr.x, orr.y, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isSelected ? COL.brassLight : '#c9b385';
      ctx.font = 'bold 13px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(orr.id, orr.x, orr.y + 0.5);

      // Planet proximity warning ring around Anemometer Cup-Head
      if (orr._planetWarn && state.mode === 'PLAYING') {
        const pulse = 0.4 + 0.5 * Math.sin(performance.now() * 0.02);
        ctx.strokeStyle = `rgba(255, 77, 90, ${pulse.toFixed(2)})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(kin.cupX, kin.cupY, 22, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Anemometer 3-Cup Rotor Head at P1
      ctx.save();
      ctx.translate(kin.cupX, kin.cupY);
      ctx.fillStyle = '#111a2c';
      ctx.strokeStyle = COL.brassLight;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Spinning 3 anemometer cups
      for (let c = 0; c < 3; c++) {
        const ca = orr.cupSpin + c * ((Math.PI * 2) / 3);
        const cx = 10 * Math.cos(ca);
        const cy = 10 * Math.sin(ca);
        ctx.strokeStyle = '#d4a34a';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(cx, cy);
        ctx.stroke();

        ctx.fillStyle = '#45d8ff';
        ctx.beginPath();
        ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Charged Epicycle Nodes (+ and -)
      drawChargedNode(kin.plusX, kin.plusY, 10, '+', false);
      drawChargedNode(kin.minusX, kin.minusY, 10, '-', false);

      // Degree badge below hub
      const degTxt = `${Math.round(rad2deg(orr.angle))}°`;
      ctx.fillStyle = 'rgba(13, 20, 35, 0.85)';
      drawRoundedRect(orr.x - 24, orr.y + orr.r1 + 14, 48, 20, 5);
      ctx.fill();
      ctx.strokeStyle = isSelected ? 'rgba(243, 208, 130, 0.6)' : 'rgba(198, 147, 61, 0.25)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = isSelected ? COL.brassLight : '#b8c4d9';
      ctx.font = 'bold 11px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(degTxt, orr.x, orr.y + orr.r1 + 24.5);

      ctx.restore();
    }
  }

  function renderTowers() {
    const lvl = state.level;
    const eq = lvl.isEqualized;

    for (const t of lvl.towers) {
      ctx.save();
      const diffFromAvg = Math.abs(t.speed - lvl.avgKt);
      const inBand = diffFromAvg <= SYNC_TOLERANCE * 0.5 && t.speed >= MIN_EQUILIBRIUM_KT;

      // Tower Brass Card
      drawRoundedRect(t.x, t.y, t.w, t.h, 10);
      const cardGrad = ctx.createLinearGradient(t.x, t.y, t.x, t.y + t.h);
      cardGrad.addColorStop(0, '#162138');
      cardGrad.addColorStop(1, '#0e1626');
      ctx.fillStyle = cardGrad;
      ctx.fill();
      ctx.strokeStyle = eq ? COL.safe : inBand ? '#5bd3c7' : COL.brassMid;
      ctx.lineWidth = eq ? 2.5 : 1.6;
      ctx.stroke();

      // Header
      ctx.fillStyle = COL.brassLight;
      ctx.font = 'bold 13px "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(t.name, t.x + t.w / 2, t.y + 22);

      ctx.fillStyle = COL.textMuted;
      ctx.font = '10px Consolas, monospace';
      ctx.fillText(t.sub, t.x + t.w / 2, t.y + 37);

      // Analog Dial Gauge
      const dialCx = t.x + t.w * 0.42;
      const dialCy = t.y + 108;
      const dialR = 44;

      // Dial face
      ctx.fillStyle = '#090f1c';
      ctx.strokeStyle = '#724f1a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(dialCx, dialCy, dialR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Min-50kt zone arc (50 to 100 kt on 135°..405° sweep)
      const startSweep = deg2rad(135);
      const endSweep = deg2rad(405);
      const minSweep = startSweep + (MIN_EQUILIBRIUM_KT / 100) * (endSweep - startSweep);

      ctx.strokeStyle = 'rgba(78, 230, 159, 0.28)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(dialCx, dialCy, dialR - 7, minSweep, endSweep);
      ctx.stroke();

      // Average Marker on Dial
      const avgAng = startSweep + (Math.min(100, Math.max(0, lvl.avgKt)) / 100) * (endSweep - startSweep);
      ctx.strokeStyle = 'rgba(243, 208, 130, 0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(dialCx + (dialR - 13) * Math.cos(avgAng), dialCy + (dialR - 13) * Math.sin(avgAng));
      ctx.lineTo(dialCx + (dialR - 2) * Math.cos(avgAng), dialCy + (dialR - 2) * Math.sin(avgAng));
      ctx.stroke();

      // Dial Needle
      const clampedSpd = Math.min(100, Math.max(0, t.speed));
      const needleAng = startSweep + (clampedSpd / 100) * (endSweep - startSweep);
      ctx.strokeStyle = eq ? COL.safe : t.speed >= MIN_EQUILIBRIUM_KT ? '#45d8ff' : COL.plus;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(dialCx, dialCy);
      ctx.lineTo(dialCx + (dialR - 9) * Math.cos(needleAng), dialCy + (dialR - 9) * Math.sin(needleAng));
      ctx.stroke();

      ctx.fillStyle = COL.brassLight;
      ctx.beginPath();
      ctx.arc(dialCx, dialCy, 4, 0, Math.PI * 2);
      ctx.fill();

      // Vertical Pressure Bar on Right Side of Tower Card
      const barX = t.x + t.w - 34;
      const barY = t.y + 56;
      const barW = 16;
      const barH = 104;

      drawRoundedRect(barX, barY, barW, barH, 4);
      ctx.fillStyle = '#080e1a';
      ctx.fill();
      ctx.strokeStyle = '#4e5f7c';
      ctx.lineWidth = 1;
      ctx.stroke();

      const fillH = (clampedSpd / 100) * (barH - 4);
      if (fillH > 0) {
        drawRoundedRect(barX + 2, barY + barH - 2 - fillH, barW - 4, fillH, 2);
        ctx.fillStyle = eq ? COL.safe : t.speed >= MIN_EQUILIBRIUM_KT ? '#45d8ff' : COL.plus;
        ctx.fill();
      }

      // 50 kt min line
      const minY = barY + barH - (MIN_EQUILIBRIUM_KT / 100) * barH;
      ctx.strokeStyle = 'rgba(78, 230, 159, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(barX - 4, minY);
      ctx.lineTo(barX + barW + 4, minY);
      ctx.stroke();

      // Average dashed line
      const avgY = barY + barH - (Math.min(100, lvl.avgKt) / 100) * barH;
      ctx.strokeStyle = COL.brassLight;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(barX - 5, avgY);
      ctx.lineTo(barX + barW + 5, avgY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Digital Knots Readout
      drawRoundedRect(t.x + 18, t.y + 172, t.w - 36, 32, 6);
      ctx.fillStyle = '#090e1a';
      ctx.fill();
      ctx.strokeStyle = eq ? COL.safe : '#3a4a66';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = eq ? COL.safe : '#eef5ff';
      ctx.font = 'bold 17px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${t.speed.toFixed(1)} kt`, t.x + t.w / 2, t.y + 188);

      ctx.restore();
    }

    // Level 1 decorative Astrolabe Readout in bottom-left empty slot so frame feels balanced
    if (lvl.num === 1) {
      ctx.save();
      drawRoundedRect(24, 434, 176, 142, 10);
      ctx.fillStyle = 'rgba(14, 22, 38, 0.85)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(198, 147, 61, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = COL.brassLight;
      ctx.font = 'bold 11px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('CALIBRATION GUIDE', 112, 456);

      ctx.fillStyle = '#b4c2d9';
      ctx.font = '11px "Trebuchet MS", sans-serif';
      ctx.fillText('• Align Orrery A & B', 112, 482);
      ctx.fillText('• Match all 3 gauges', 112, 502);
      ctx.fillText('  within ±2.5 kt (≥50)', 112, 518);
      ctx.fillStyle = COL.plus;
      ctx.fillText('• Never touch same rail', 112, 542);
      ctx.fillText('  with matching + or −', 112, 558);
      ctx.restore();
    }
  }

  function renderHUD() {
    const lvl = state.level;
    state.buttons = [];

    // Top HUD Bar
    ctx.save();
    ctx.fillStyle = 'rgba(9, 14, 26, 0.92)';
    ctx.fillRect(0, 0, WIDTH, 66);
    ctx.strokeStyle = '#724f1a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 66);
    ctx.lineTo(WIDTH, 66);
    ctx.stroke();

    // Left: Title & Level
    ctx.fillStyle = COL.brassLight;
    ctx.font = 'bold 18px Georgia, serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('ORRERY ANEMOMETER', 22, 23);

    ctx.fillStyle = '#9bb1d4';
    ctx.font = 'bold 11px Consolas, monospace';
    ctx.fillText(lvl.title, 22, 46);

    // Center: Equalization Sync Meter
    const meterW = 330;
    const meterX = ARENA_CX - meterW / 2;
    drawRoundedRect(meterX, 10, meterW, 46, 8);
    ctx.fillStyle = '#0e1729';
    ctx.fill();
    ctx.strokeStyle = lvl.isEqualized ? COL.safe : '#4c5f80';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const spreadColor = lvl.isEqualized ? COL.safe : lvl.spreadKt <= 8 ? '#ffd369' : '#d8e3f5';
    ctx.fillStyle = spreadColor;
    ctx.font = 'bold 12px Consolas, monospace';
    ctx.textAlign = 'center';
    const statusTxt = lvl.isEqualized
      ? `EQUALIZED! LOCKING (${Math.round((state.syncTimer / LOCK_DURATION) * 100)}%)`
      : lvl.minKt < MIN_EQUILIBRIUM_KT && lvl.spreadKt <= SYNC_TOLERANCE
        ? `SPREAD ${lvl.spreadKt.toFixed(1)} kt · NEED ≥ ${MIN_EQUILIBRIUM_KT} kt`
        : `GAUGE SPREAD: ${lvl.spreadKt.toFixed(1)} kt (TARGET ≤ ${SYNC_TOLERANCE.toFixed(1)})`;
    ctx.fillText(statusTxt, ARENA_CX, 25);

    // Progress bar inside sync box
    drawRoundedRect(meterX + 16, 38, meterW - 32, 9, 4);
    ctx.fillStyle = '#080c15';
    ctx.fill();
    const prog = Math.min(1, state.syncTimer / LOCK_DURATION);
    if (prog > 0) {
      drawRoundedRect(meterX + 16, 38, (meterW - 32) * prog, 9, 4);
      ctx.fillStyle = COL.safe;
      ctx.fill();
    }

    // Right HUD Buttons
    const btnConfigs = [
      { id: 'levelSwitch', label: state.levelNum === 1 ? 'LVL 2 ▶' : '◀ LVL 1', x: 902, w: 78 },
      { id: 'restart', label: 'RESTART [R]', x: 988, w: 104 },
      { id: 'mute', label: sfx.muted ? 'SFX: OFF' : 'SFX: ON', x: 1100, w: 86 },
      { id: 'help', label: state.showHelp ? 'CLOSE [H]' : 'GUIDE [H]', x: 1194, w: 70 },
    ];

    for (const b of btnConfigs) {
      drawRoundedRect(b.x, 16, b.w, 34, 6);
      ctx.fillStyle = '#18243d';
      ctx.fill();
      ctx.strokeStyle = COL.brassMid;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = COL.brassLight;
      ctx.font = 'bold 11px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.label, b.x + b.w / 2, 33.5);
      state.buttons.push({ id: b.id, x: b.x, y: 16, w: b.w, h: 34 });
    }

    // Bottom Status Strip
    ctx.fillStyle = 'rgba(9, 14, 26, 0.88)';
    ctx.fillRect(0, HEIGHT - 44, WIDTH, 44);
    ctx.strokeStyle = 'rgba(114, 79, 26, 0.7)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, HEIGHT - 44);
    ctx.lineTo(WIDTH, HEIGHT - 44);
    ctx.stroke();

    ctx.fillStyle = '#c9d7ee';
    ctx.font = '12px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(lvl.hint, 22, HEIGHT - 22);

    const activeOrr = lvl.orreries[state.selectedOrreryIdx];
    ctx.fillStyle = COL.brassLight;
    ctx.font = 'bold 12px Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(
      `SELECTED: [${activeOrr.id}] · TIME: ${state.elapsedTime.toFixed(1)}s · DRAG / SCROLL / [A][D] + [SHIFT]`,
      WIDTH - 22,
      HEIGHT - 22
    );

    ctx.restore();
  }

  function renderParticles() {
    ctx.save();
    for (const p of state.particles) {
      const a = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function renderOverlays() {
    if (state.mode === 'PLAYING' && !state.showHelp) return;

    ctx.save();

    if (state.showHelp && state.mode === 'PLAYING') {
      ctx.fillStyle = 'rgba(6, 10, 18, 0.82)';
      ctx.fillRect(0, 66, WIDTH, HEIGHT - 110);
      drawModalCard(
        'HOW TO PLAY · ORRERY ANEMOMETER',
        [
          '1. EQUALIZE TOWERS: Rotate Orreries (Drag with Mouse, Scroll Wheel, or Keys [1-3] + [A/D] / [←/→])',
          '   so all Tower Wind-Speed Gauges match within ±2.5 kt (at ≥ 50 kt) and hold for 1.2s.',
          '2. RAIL POLARITY RULE: Each epicycle carries a (+) Amber node and (−) Cyan node.',
          '   Never allow TWO identical charges (+ & + or − & −) to touch the same Brass Rail at once!',
          '   Opposite charges (+ & −) on the same rail are safe.',
          '3. RETROGRADE PLANETS (Level 2): Avoid colliding Anemometer Heads with the moving planets,',
          '   and time rail crossings around the planets’ (+) and (−) sweeps.',
        ],
        [{ id: 'closeHelp', label: 'RESUME [H / ESC]', primary: true }]
      );
      ctx.restore();
      return;
    }

    if (state.mode === 'TITLE') {
      ctx.fillStyle = 'rgba(6, 10, 18, 0.72)';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      drawModalCard(
        'ORRERY ANEMOMETER',
        [
          'Coordinate brass epicycle-arm anemometers to equalize wind-speed gauges across all towers.',
          '',
          '• ALIGN ANEMOMETERS: Drag arms, scroll wheel, or select [1/2/3] & rotate [A/D] or [←/→].',
          '• WATCH THE RAILS: Never let two identically charged nodes (+ & + or − & −) touch the same rail.',
          '• LEVEL 1 (Tutorial): Master alignment while Retrograde Planetary Arms remain docked.',
          '• LEVEL 2 (Finale): Time every adjustment around cycling Retrograde Planetary Arms.',
        ],
        [
          { id: 'startL1', label: 'START LEVEL 1 (TUTORIAL)', primary: true },
          { id: 'startL2', label: 'JUMP TO LEVEL 2 (FINALE)', primary: false },
        ]
      );
    } else if (state.mode === 'LOSE') {
      ctx.fillStyle = 'rgba(20, 6, 10, 0.62)';
      ctx.fillRect(0, 66, WIDTH, HEIGHT - 110);
      drawModalCard(
        'SHORT-CIRCUIT / COLLISION!',
        [
          state.failReason,
          '',
          'Tip: Stagger your arm rotations or reverse direction so matching charges never overlap on a rail.',
        ],
        [{ id: 'retry', label: 'INSTANT RESTART [R / SPACE]', primary: true }]
      );
    } else if (state.mode === 'WIN_LEVEL') {
      ctx.fillStyle = 'rgba(6, 18, 16, 0.68)';
      ctx.fillRect(0, 66, WIDTH, HEIGHT - 110);
      drawModalCard(
        'LEVEL 1 CALIBRATED!',
        [
          `All 3 Tower Wind-Speed Gauges equalized in ${state.levelTimes[1].toFixed(1)}s!`,
          '',
          'Next: Level 2 activates the counter-clockwise Retrograde Planetary Arms across 3 rails and 4 towers.',
        ],
        [
          { id: 'nextLevel', label: 'ENTER LEVEL 2 [SPACE / ENTER]', primary: true },
          { id: 'retry', label: 'REPLAY LEVEL 1 [R]', primary: false },
        ]
      );
    } else if (state.mode === 'VICTORY') {
      ctx.fillStyle = 'rgba(6, 18, 16, 0.72)';
      ctx.fillRect(0, 66, WIDTH, HEIGHT - 110);
      drawModalCard(
        'GRAND ORRERY EQUALIZED!',
        [
          'You mastered both the Calibration Hall and the Retrograde Planetary Finale!',
          `Level 1 Time: ${state.levelTimes[1] ? state.levelTimes[1].toFixed(1) + 's' : 'Skipped'}   ·   Level 2 Time: ${state.levelTimes[2].toFixed(1)}s   ·   Restarts: ${state.retries}`,
        ],
        [
          { id: 'startL1', label: 'PLAY AGAIN (LEVEL 1)', primary: true },
          { id: 'startL2', label: 'REPLAY LEVEL 2 [R]', primary: false },
        ]
      );
    }

    ctx.restore();
  }

  function wrapModalLines(lines, maxTextWidth) {
    ctx.font = '14px "Trebuchet MS", sans-serif';
    const out = [];
    for (const raw of lines) {
      if (!raw) {
        out.push('');
        continue;
      }
      const words = raw.split(' ');
      let cur = '';
      for (const word of words) {
        const test = cur ? `${cur} ${word}` : word;
        if (ctx.measureText(test).width <= maxTextWidth) {
          cur = test;
        } else {
          if (cur) out.push(cur);
          cur = word;
        }
      }
      if (cur) out.push(cur);
    }
    return out;
  }

  function drawModalCard(title, rawLines, actions) {
    const w = 700;
    const wrapped = wrapModalLines(rawLines, w - 72);
    const h = 152 + wrapped.length * 24;
    const x = ARENA_CX - w / 2;
    const y = ARENA_CY - h / 2;

    drawRoundedRect(x, y, w, h, 14);
    ctx.fillStyle = 'rgba(13, 20, 36, 0.96)';
    ctx.fill();
    ctx.strokeStyle = COL.brassLight;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = COL.brassLight;
    ctx.font = 'bold 24px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, ARENA_CX, y + 38);

    ctx.strokeStyle = 'rgba(198, 147, 61, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 36, y + 62);
    ctx.lineTo(x + w - 36, y + 62);
    ctx.stroke();

    ctx.fillStyle = '#e2ebf8';
    ctx.font = '14px "Trebuchet MS", sans-serif';
    wrapped.forEach((line, i) => {
      ctx.fillText(line, ARENA_CX, y + 90 + i * 24);
    });

    const btnW = 248;
    const btnH = 40;
    const gap = 18;
    const totalW = actions.length * btnW + (actions.length - 1) * gap;
    let bx = ARENA_CX - totalW / 2;
    const by = y + h - 58;

    for (const act of actions) {
      drawRoundedRect(bx, by, btnW, btnH, 8);
      ctx.fillStyle = act.primary ? '#b87d28' : '#1b2842';
      ctx.fill();
      ctx.strokeStyle = act.primary ? COL.brassLight : COL.brassMid;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.fillStyle = act.primary ? '#0b101b' : COL.brassLight;
      ctx.font = 'bold 13px Consolas, monospace';
      ctx.fillText(act.label, bx + btnW / 2, by + btnH / 2 + 0.5);

      state.buttons.push({ id: act.id, x: bx, y: by, w: btnW, h: btnH });
      bx += btnW + gap;
    }
  }

  function render() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(WIDTH * dpr);
    const targetH = Math.round(HEIGHT * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (state.shakeTimer > 0) {
      const mag = (state.shakeTimer / 0.45) * 7;
      ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
    }

    const timeSec = performance.now() * 0.001;
    renderBackground(timeSec);
    renderWindPipes();
    renderRetrogradeTracksAndArms();
    renderRails();
    renderOrreries();
    renderTowers();
    renderParticles();

    // Highlight exact collision marker if lost
    if (state.mode === 'LOSE' && state.failPoint) {
      const pulse = 0.6 + 0.4 * Math.sin(performance.now() * 0.015);
      ctx.save();
      ctx.strokeStyle = `rgba(255, 77, 90, ${pulse.toFixed(2)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(state.failPoint.x, state.failPoint.y, 24, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    renderHUD();
    renderOverlays();
  }

  // ===================== INPUT HANDLING =====================

  function toCanvasCoords(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * WIDTH) / rect.width,
      y: ((e.clientY - rect.top) * HEIGHT) / rect.height,
    };
  }

  function findOrreryAt(x, y) {
    let bestIdx = -1;
    let bestDist = Infinity;
    state.level.orreries.forEach((orr, idx) => {
      const d = Math.hypot(x - orr.x, y - orr.y);
      if (d <= orr.r1 + 42 && d < bestDist) {
        bestDist = d;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  function handleButtonAction(id) {
    if (id === 'startL1') {
      state.retries = 0;
      loadLevel(1, true);
    } else if (id === 'startL2') {
      loadLevel(2, true);
    } else if (id === 'nextLevel') {
      loadLevel(2, true);
    } else if (id === 'retry' || id === 'restart') {
      state.retries += 1;
      loadLevel(state.levelNum, true);
    } else if (id === 'levelSwitch') {
      loadLevel(state.levelNum === 1 ? 2 : 1, true);
    } else if (id === 'mute') {
      sfx.toggleMute();
    } else if (id === 'help' || id === 'closeHelp') {
      state.showHelp = !state.showHelp;
    }
  }

  canvas.addEventListener('pointerdown', (e) => {
    sfx.ensureCtx();
    const { x, y } = toCanvasCoords(e);

    // Check HUD / Modal buttons first (top-most first)
    for (let i = state.buttons.length - 1; i >= 0; i--) {
      const b = state.buttons[i];
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        handleButtonAction(b.id);
        return;
      }
    }

    if (state.mode !== 'PLAYING' || state.showHelp) return;

    const idx = findOrreryAt(x, y);
    if (idx >= 0) {
      state.selectedOrreryIdx = idx;
      state.drag.active = true;
      state.drag.orreryIdx = idx;
      state.drag.mouseX = x;
      state.drag.mouseY = y;
      canvas.setPointerCapture(e.pointerId);
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    const { x, y } = toCanvasCoords(e);
    state.hoverOrreryIdx = state.mode === 'PLAYING' ? findOrreryAt(x, y) : -1;

    const overBtn = state.buttons.some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    canvas.style.cursor = overBtn || state.hoverOrreryIdx >= 0 ? 'pointer' : 'default';

    if (state.drag.active) {
      state.drag.mouseX = x;
      state.drag.mouseY = y;
    }
  });

  canvas.addEventListener('pointerup', (e) => {
    state.drag.active = false;
    state.drag.orreryIdx = -1;
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
  });

  canvas.addEventListener('wheel', (e) => {
    if (state.mode !== 'PLAYING' || state.showHelp) return;
    e.preventDefault();
    const { x, y } = toCanvasCoords(e);
    const idx = findOrreryAt(x, y);
    const targetIdx = idx >= 0 ? idx : state.selectedOrreryIdx;
    state.selectedOrreryIdx = targetIdx;
    const orr = state.level.orreries[targetIdx];
    const step = (e.deltaY > 0 ? 1 : -1) * (e.shiftKey ? 0.03 : 0.085);
    orr.angle += step;
    sfx.playGearTick(380 + targetIdx * 55);
    evaluateGeometryAndPhysics();
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    state.keys.add(e.code);

    if (e.code === 'KeyM') {
      sfx.toggleMute();
      return;
    }

    if (e.code === 'KeyH' || (e.code === 'Escape' && state.showHelp)) {
      if (state.mode === 'PLAYING') {
        state.showHelp = !state.showHelp;
      }
      return;
    }

    if (e.code === 'KeyR') {
      if (state.mode !== 'TITLE') {
        state.retries += 1;
        loadLevel(state.levelNum, true);
      }
      return;
    }

    if (e.code === 'Space' || e.code === 'Enter') {
      if (state.mode === 'TITLE') {
        loadLevel(1, true);
      } else if (state.mode === 'LOSE') {
        state.retries += 1;
        loadLevel(state.levelNum, true);
      } else if (state.mode === 'WIN_LEVEL') {
        loadLevel(2, true);
      } else if (state.mode === 'VICTORY') {
        state.retries = 0;
        loadLevel(1, true);
      }
      return;
    }

    if (state.mode !== 'PLAYING') return;

    if (e.code === 'Digit1') state.selectedOrreryIdx = 0;
    if (e.code === 'Digit2' && state.level.orreries.length >= 2) state.selectedOrreryIdx = 1;
    if (e.code === 'Digit3' && state.level.orreries.length >= 3) state.selectedOrreryIdx = 2;
    if (e.code === 'Tab') {
      e.preventDefault();
      state.selectedOrreryIdx = (state.selectedOrreryIdx + 1) % state.level.orreries.length;
    }
  });

  window.addEventListener('keyup', (e) => {
    state.keys.delete(e.code);
  });

  // Main Animation Loop
  function loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - state.lastFrameTime) / 1000));
    state.lastFrameTime = now;
    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  evaluateGeometryAndPhysics();
  requestAnimationFrame(loop);
})();
