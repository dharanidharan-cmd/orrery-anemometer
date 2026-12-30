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
})();
