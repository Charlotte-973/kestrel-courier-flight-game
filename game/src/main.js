// main.js — Kestrel Courier boot and game loop: menu orbit, mission flying,
// pause and result screens, particles, toasts and the autopilot used by the
// ?shot=… showcase poses (real flight states, flown by the same physics).

import { buildTerrain, buildScenery, WORLD } from './world.js';
import { stepFlight, placeAirborne, clamp } from './flight-model.js';
import { MISSIONS, startMission, updateMission, currentObjective } from './missions.js';
import { createRenderer } from './render3d.js';
import { drawHud, drawMenu, drawPause, drawResult, menuCardRects } from './hud.js';
import { createInput } from './input.js';
import { createAudio } from './audio.js';

const canvas = document.getElementById('sky-canvas');
const ctx = canvas.getContext('2d');
buildTerrain();
buildScenery();
const renderer = createRenderer(canvas);
const input = createInput(canvas);
const audio = createAudio();

const game = {
  screen: 'menu',           // menu | flying | paused | result
  state: startMission('free'),
  cameraMode: 'chase',      // chase | cockpit
  time: 0,
  toast: null,
  particles: [],
  resultAt: 0,
  hoverIndex: -1,
  autopilot: null,          // { roll, pitch, throttle } for showcase poses
  snapCamera: true,
  stallHornAt: 0,
};

function beginMission(missionId) {
  game.state = startMission(missionId);
  game.screen = 'flying';
  game.particles = [];
  game.toast = null;
  game.snapCamera = true;
  game.autopilot = null;
  audio.ensureStarted();
  audio.click();
}

function showToast(text, seconds = 3.4) {
  game.toast = { text, until: game.time + seconds };
}

function spawnParticles(x, y, z, count, options) {
  for (let i = 0; i < count; i++) {
    game.particles.push({
      x: x + (Math.random() - 0.5) * (options.spread || 2),
      y: y + (Math.random() - 0.5) * (options.spread || 2),
      z: z + (Math.random() - 0.5) * (options.spread || 2),
      vx: (Math.random() - 0.5) * (options.speed || 4),
      vy: Math.random() * (options.rise || 3),
      vz: (Math.random() - 0.5) * (options.speed || 4),
      size: options.size || 1.6,
      life: 1,
      decay: 0.5 + Math.random() * 0.7,
      color: options.colors[Math.floor(Math.random() * options.colors.length)],
      alpha: options.alpha ?? 0.65,
    });
  }
}

function updateParticles(dt) {
  for (const p of game.particles) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    p.vy += dt * 1.2;
    p.size += dt * 2.2;
    p.life -= dt * p.decay;
  }
  game.particles = game.particles.filter((p) => p.life > 0);
}

// Showcase poses: place the plane in a real flight state and let a gentle
// autopilot hold it there, so screenshots show the game as it truly renders.
function applyShotPose(shot) {
  if (shot === 'cover' || shot === 'demo') {
    game.state = startMission('rings');
    placeAirborne(game.state.plane, -640, 205, 1780, 0.15, 56);
    game.state.plane.roll = 0.14;
    game.autopilot = { roll: 0.16, pitch: 0.015, throttle: 0.78 };
    game.screen = 'flying';
  } else if (shot === 'rings') {
    game.state = startMission('rings');
    game.state.activeRing = 6;
    game.state.score = 600;
    game.state.message = '';
    placeAirborne(game.state.plane, 1986, 218, -880, 3.0, 57);
    game.state.plane.roll = -0.22;
    game.autopilot = { roll: -0.2, pitch: -0.01, throttle: 0.8 };
    game.screen = 'flying';
  } else if (shot === 'cockpit') {
    game.state = startMission('landing');
    placeAirborne(game.state.plane, WORLD.runway.centerX + 6, 128, 2080, 0.01, 43);
    game.state.plane.pitch = -0.055;
    game.state.plane.fuel = 11;
    game.autopilot = { roll: 0, pitch: -0.055, throttle: 0.34 };
    game.cameraMode = 'cockpit';
    game.screen = 'flying';
  } else if (shot === 'menu') {
    game.screen = 'menu';
  }
  game.snapCamera = true;
}

const params = new URLSearchParams(window.location.search);
if (params.has('shot')) {
  applyShotPose(params.get('shot'));
  game.timeScale = 0.12; // showcase poses drift slowly so the pose holds
} else if (params.has('demo')) applyShotPose('demo');

function autopilotControls(plane) {
  const ap = game.autopilot;
  return {
    pitchInput: clamp((ap.pitch - plane.pitch) * 3.2, -1, 1),
    rollInput: clamp(ap.roll / 1.05 + (ap.roll - plane.roll) * 1.6, -1, 1),
    throttleInput: clamp((ap.throttle - plane.throttle) * 4, -1, 1),
    brake: false, brakeKey: false, dropPressed: false,
  };
}

function handleKeys() {
  const pressed = input.pressed;
  if (pressed.size > 0) audio.ensureStarted();
  if (game.screen === 'menu') {
    for (let i = 0; i < MISSIONS.length; i++) {
      if (pressed.has(`Digit${i + 1}`)) beginMission(MISSIONS[i].id);
    }
    if (pressed.has('MouseDown') && game.hoverIndex >= 0) {
      beginMission(MISSIONS[game.hoverIndex].id);
    }
  } else if (game.screen === 'flying') {
    if (pressed.has('KeyP') || pressed.has('Escape')) game.screen = 'paused';
    if (pressed.has('KeyC')) {
      game.cameraMode = game.cameraMode === 'chase' ? 'cockpit' : 'chase';
      game.snapCamera = true;
      showToast(game.cameraMode === 'cockpit' ? 'Cockpit view' : 'Chase view', 1.6);
    }
    if (pressed.has('KeyR')) beginMission(game.state.id);
  } else if (game.screen === 'paused') {
    if (pressed.has('KeyP') || pressed.has('Escape') || pressed.has('MouseDown')) game.screen = 'flying';
    if (pressed.has('KeyR')) beginMission(game.state.id);
    if (pressed.has('KeyQ')) { game.screen = 'menu'; game.state = startMission('free'); game.snapCamera = true; }
  } else if (game.screen === 'result') {
    if (pressed.has('Enter') || pressed.has('KeyR')) beginMission(game.state.id);
    if (pressed.has('Escape') || pressed.has('KeyQ')) {
      game.screen = 'menu';
      game.state = startMission('free');
      game.snapCamera = true;
    }
  }
  if (pressed.has('KeyM')) showToast(audio.toggleMute() ? 'Sound off' : 'Sound on', 1.6);
}

function stepFlying(dt) {
  const state = game.state;
  const plane = state.plane;
  input.mouse.steer = true;
  const controls = game.autopilot ? autopilotControls(plane) : input.flightControls();
  controls.brake = controls.brakeKey && plane.onGround;

  const events = [];
  const subSteps = 2;
  for (let i = 0; i < subSteps; i++) {
    events.push(...stepFlight(plane, controls, dt / subSteps));
  }
  const toasts = updateMission(state, dt, events, { dropPressed: controls.dropPressed });
  for (const toast of toasts) {
    showToast(toast.text);
    if (toast.kind === 'ring') {
      audio.ringChime();
      spawnParticles(plane.x, plane.y, plane.z, 26, {
        colors: ['#ffd76a', '#ffb020', '#fff3cf'], size: 1.1, speed: 9, spread: 6, alpha: 0.9,
      });
    }
    if (toast.kind === 'drop') audio.dropWhistle();
  }
  if (events.includes('touchdown')) {
    const firmness = clamp((plane.lastTouchdown?.sink || 2) / 8, 0, 1);
    audio.touchdownThump(firmness);
    spawnParticles(plane.x, plane.y - 1.6, plane.z, 22, {
      colors: ['#e8e2d4', '#cfc8b8', '#ffffff'], size: 1.8, speed: 7, spread: 4, alpha: 0.55,
    });
  }
  if (events.includes('crash') || events.includes('splash')) {
    audio.crashBang();
    spawnParticles(plane.x, plane.y, plane.z, 60, {
      colors: ['#ff8a4d', '#ffb020', '#5a5a5a', '#2e2e2e'], size: 2.6, speed: 13, spread: 5, rise: 8, alpha: 0.8,
    });
  }
  // Exhaust puffs at full power, wingtip ribbons in a hard bank.
  if (plane.throttle > 0.72 && plane.speed < 34 && Math.random() < 0.5) {
    spawnParticles(plane.x, plane.y - 0.4, plane.z, 1, {
      colors: ['rgba(220,225,230,0.8)'], size: 0.9, speed: 1.5, spread: 0.6, alpha: 0.4,
    });
  }
  if (Math.abs(plane.roll) > 0.72 && plane.speed > 42 && Math.random() < 0.8) {
    const side = Math.sign(plane.roll);
    spawnParticles(
      plane.x + Math.cos(plane.heading) * side * 5.4,
      plane.y + 0.4,
      plane.z + Math.sin(plane.heading) * side * 5.4,
      1, { colors: ['#ffffff'], size: 0.8, speed: 0.6, spread: 0.4, alpha: 0.5 },
    );
  }
  if (plane.crashed && Math.random() < 0.35) {
    spawnParticles(plane.x, plane.y + 1, plane.z, 2, {
      colors: ['#3a3a3a', '#666666', '#ff8a4d'], size: 2.2, speed: 2, spread: 3, rise: 6, alpha: 0.6,
    });
  }
  if (plane.stalled && game.time > game.stallHornAt) {
    audio.stallHorn(true);
    game.stallHornAt = game.time + 0.42;
  }
  audio.updateEngine(plane.throttle, plane.speed, !plane.crashed);
  if (state.finished && game.screen === 'flying') {
    game.resultAt = game.time + 1.4;
    game.screen = 'result-wait';
    if (state.result.success) audio.successJingle();
  }
}

let lastTimestamp = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - lastTimestamp) / 1000, 0.001, 0.05);
  lastTimestamp = now;
  game.time += dt;

  handleKeys();
  if (game.screen === 'flying' || game.screen === 'result-wait' || game.screen === 'result') {
    if (game.screen !== 'result') stepFlying(dt * (game.timeScale || 1));
    if (game.screen === 'result-wait' && game.time >= game.resultAt) game.screen = 'result';
  } else {
    audio.updateEngine(0, 0, false);
    // Menu backdrop: the Kestrel parked on the strip, prop ticking over.
    game.state.plane.propAngle += dt * 2.2;
  }
  updateParticles(dt);

  const { width: W, height: H } = renderer.size;
  // Menu hover from the mouse position, in canvas pixels.
  if (game.screen === 'menu') {
    const mx = input.mouse.x * W, my = input.mouse.y * H;
    game.hoverIndex = menuCardRects(W, H).findIndex(
      (r) => mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h,
    );
  }

  const inFlight = game.screen !== 'menu';
  const rendered = renderer.draw({
    plane: game.state.plane,
    mode: game.screen === 'menu' ? 'orbit' : game.cameraMode,
    time: game.time,
    rings: game.state.id === 'rings' && inFlight ? game.state.rings : null,
    activeRing: game.state.activeRing,
    dropZones: game.state.id === 'airmail' && inFlight ? game.state.dropZones : null,
    parcels: game.state.parcels,
    particles: game.particles,
    showPlane: game.cameraMode !== 'cockpit' || game.screen === 'menu',
    snapCamera: game.snapCamera,
  });
  game.snapCamera = false;

  if (game.screen === 'menu') {
    drawMenu(ctx, W, H, { hoverIndex: game.hoverIndex });
  } else {
    drawHud(ctx, W, H, {
      plane: game.state.plane,
      state: game.state,
      mode: game.cameraMode,
      time: game.time,
      toast: game.toast,
      objective: currentObjective(game.state),
      project: rendered.project,
      focal: rendered.focal,
    });
    if (game.screen === 'paused') drawPause(ctx, W, H);
    if (game.screen === 'result') drawResult(ctx, W, H, game.state);
  }
  input.endFrame();
}
requestAnimationFrame(frame);
