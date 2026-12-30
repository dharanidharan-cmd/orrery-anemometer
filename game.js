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

})();
