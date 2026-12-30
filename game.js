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
})();
