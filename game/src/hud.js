// hud.js — everything the pilot reads: compass tape, speed and altitude tapes,
// throttle / fuel / damage gauges, the island minimap, objective marker,
// warnings, toasts, the cockpit panel, and the menu / pause / result screens.

import { WORLD, groundHeight } from './world.js';
import { clamp, headingDegrees } from './flight-model.js';
import { MISSIONS, objectiveText, formatClock } from './missions.js';

const INK = 'rgba(8, 26, 40, 0.72)';
const PAPER = '#f4f8fb';
const AMBER = '#ffb020';
const TEAL = '#3fd2c0';

function panel(ctx, x, y, w, h, radius = 10) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.strokeStyle = 'rgba(160, 210, 235, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
}
function label(ctx, text, x, y, size, color = PAPER, align = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(4, 20, 34, 0.55)';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

// Island silhouette for the minimap, sampled once from the heightfield.
let islandCells = null;
function minimapCells() {
  if (islandCells) return islandCells;
  islandCells = [];
  for (let gz = -46; gz <= 46; gz++) {
    for (let gx = -46; gx <= 46; gx++) {
      const x = gx * 78, z = gz * 78;
      const h = groundHeight(x, z);
      if (h > 2) islandCells.push({ gx, gz, h });
    }
  }
  return islandCells;
}

export function drawHud(ctx, W, H, view) {
  const u = H / 720;
  const plane = view.plane;
  const state = view.state;
  drawCompassTape(ctx, W, u, plane);
  drawSpeedTape(ctx, H, u, plane);
  drawAltitudeTape(ctx, W, H, u, plane);
  if (view.mode !== 'cockpit') {
    drawGauges(ctx, H, u, plane);
    drawMinimap(ctx, W, H, u, view);
  }
  drawMissionPanel(ctx, u, state);
  drawObjectiveMarker(ctx, W, H, u, view);
  drawWarnings(ctx, W, H, u, plane, state);
  if (view.toast && view.time < view.toast.until) {
    const w = Math.min(W * 0.72, 620 * u);
    panel(ctx, W / 2 - w / 2, H * 0.16, w, 44 * u, 22 * u);
    label(ctx, view.toast.text, W / 2, H * 0.16 + 22 * u, 19 * u, '#ffe9b8', 'center', 700);
  }
  // Flight-path marker at screen centre.
  ctx.strokeStyle = 'rgba(120, 255, 190, 0.9)';
  ctx.lineWidth = 2 * u;
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, 13 * u, 0, Math.PI * 2);
  ctx.moveTo(W / 2 - 30 * u, H / 2); ctx.lineTo(W / 2 - 13 * u, H / 2);
  ctx.moveTo(W / 2 + 13 * u, H / 2); ctx.lineTo(W / 2 + 30 * u, H / 2);
  ctx.moveTo(W / 2, H / 2 - 13 * u); ctx.lineTo(W / 2, H / 2 - 24 * u);
  ctx.stroke();
  if (view.mode === 'cockpit') drawCockpitPanel(ctx, W, H, u, plane, view.time);
  label(ctx, 'C camera · P pause · M sound · R restart', W / 2, H - 16 * u, 13 * u, 'rgba(240,248,252,0.75)', 'center', 500);
}

function drawCompassTape(ctx, W, u, plane) {
  const w = 430 * u, x = W / 2 - w / 2, y = 14 * u, h = 40 * u;
  panel(ctx, x, y, w, h, 8 * u);
  const heading = headingDegrees(plane);
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 8 * u); ctx.clip();
  const pxPerDeg = w / 110;
  for (let deg = Math.floor((heading - 60) / 5) * 5; deg <= heading + 60; deg += 5) {
    const norm = ((deg % 360) + 360) % 360;
    const sx = W / 2 + (deg - heading) * pxPerDeg;
    if (norm % 30 === 0) {
      const names = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
      label(ctx, names[norm] || String(norm / 10).padStart(2, '0'), sx, y + 15 * u, 15 * u,
        norm === 0 ? AMBER : PAPER, 'center', 700);
      ctx.fillStyle = PAPER;
      ctx.fillRect(sx - 1, y + h - 12 * u, 2, 9 * u);
    } else {
      ctx.fillStyle = 'rgba(220,238,248,0.6)';
      ctx.fillRect(sx - 0.75, y + h - 8 * u, 1.5, 5 * u);
    }
  }
  ctx.restore();
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 8 * u, y + h + 2 * u);
  ctx.lineTo(W / 2 + 8 * u, y + h + 2 * u);
  ctx.lineTo(W / 2, y + h - 8 * u);
  ctx.fill();
  label(ctx, `${String(Math.round(heading)).padStart(3, '0')}°`, W / 2, y + h + 17 * u, 15 * u, PAPER, 'center', 800);
}

function tape(ctx, x, y, w, h, u, value, step, pxPerUnit, format, title, dangerBelow) {
  panel(ctx, x, y, w, h, 8 * u);
  label(ctx, title, x + w / 2, y + 15 * u, 12 * u, 'rgba(190,222,240,0.9)', 'center', 700);
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y + 24 * u, w, h - 24 * u, 8 * u); ctx.clip();
  const cy = y + h / 2 + 10 * u;
  const first = Math.floor((value - (h / 2) / pxPerUnit) / step) * step;
  for (let v = first; v <= value + (h / 2) / pxPerUnit + step; v += step) {
    if (v < 0) continue;
    const sy = cy - (v - value) * pxPerUnit;
    if (sy < y + 34 * u || sy > y + h - 12 * u) continue;
    ctx.fillStyle = dangerBelow !== undefined && v < dangerBelow ? '#ff7a5c' : 'rgba(220,238,248,0.75)';
    ctx.fillRect(x + w - 16 * u, sy - 1, 11 * u, 2);
    label(ctx, format(v), x + w - 21 * u, sy, 13.5 * u,
      dangerBelow !== undefined && v < dangerBelow ? '#ffb09c' : PAPER, 'right', 600);
  }
  ctx.restore();
  // Current-value window.
  ctx.beginPath(); ctx.roundRect(x + 4 * u, cy - 17 * u, w - 8 * u, 34 * u, 6 * u);
  ctx.fillStyle = 'rgba(10, 40, 58, 0.92)'; ctx.fill();
  ctx.strokeStyle = AMBER; ctx.lineWidth = 1.6 * u; ctx.stroke();
  label(ctx, format(Math.round(value)), x + w / 2, cy, 21 * u, '#ffffff', 'center', 800);
}

function drawSpeedTape(ctx, H, u, plane) {
  const knots = plane.speed * 1.944;
  tape(ctx, 16 * u, H / 2 - 150 * u, 86 * u, 300 * u, u, knots, 10, 2.6 * u,
    (v) => String(v), 'SPEED KT', 45);
  if (plane.stalled) label(ctx, 'STALL', 59 * u, H / 2 + 178 * u, 17 * u, '#ff6a4d', 'center', 800);
}

function drawAltitudeTape(ctx, W, H, u, plane) {
  const feet = Math.max(0, plane.y * 3.281);
  tape(ctx, W - 102 * u, H / 2 - 150 * u, 86 * u, 300 * u, u, feet, 100, 0.62 * u,
    (v) => String(v), 'ALT FT');
  const vsi = Math.round(plane.verticalSpeed * 196.85 / 50) * 50;
  label(ctx, `${vsi >= 0 ? '+' : ''}${vsi} fpm`, W - 59 * u, H / 2 + 178 * u, 15 * u,
    vsi < -700 ? '#ff9a7a' : PAPER, 'center', 700);
  label(ctx, `AGL ${Math.round((plane.agl || 0) * 3.281)} ft`, W - 59 * u, H / 2 + 200 * u, 13 * u,
    'rgba(200,228,244,0.85)', 'center', 600);
}

function gaugeBar(ctx, x, y, w, u, frac, color, title, valueText) {
  label(ctx, title, x, y, 12.5 * u, 'rgba(190,222,240,0.95)', 'left', 700);
  label(ctx, valueText, x + w, y, 12.5 * u, PAPER, 'right', 700);
  ctx.beginPath(); ctx.roundRect(x, y + 9 * u, w, 13 * u, 6 * u);
  ctx.fillStyle = 'rgba(10, 32, 48, 0.8)'; ctx.fill();
  ctx.strokeStyle = 'rgba(160,210,235,0.4)'; ctx.lineWidth = 1; ctx.stroke();
  if (frac > 0.005) {
    ctx.beginPath();
    ctx.roundRect(x + 2, y + 11 * u, Math.max(8 * u, (w - 4) * clamp(frac, 0, 1)), 9 * u, 4 * u);
    ctx.fillStyle = color; ctx.fill();
  }
}

function drawGauges(ctx, H, u, plane) {
  const x = 16 * u, w = 196 * u;
  const y = H - 128 * u;
  panel(ctx, x - 6 * u, y - 16 * u, w + 12 * u, 104 * u, 10 * u);
  gaugeBar(ctx, x, y, w, u, plane.throttle, AMBER, 'THROTTLE', `${Math.round(plane.throttle * 100)}%`);
  gaugeBar(ctx, x, y + 36 * u, w, u, plane.fuel / 100,
    plane.fuel < 16 ? '#ff6a4d' : TEAL, 'FUEL', `${Math.round(plane.fuel)}%`);
  gaugeBar(ctx, x, y + 72 * u, w, u, plane.damage / 100,
    plane.damage > 55 ? '#ff6a4d' : '#e8b34b', 'DAMAGE', `${Math.round(plane.damage)}%`);
}

function drawMinimap(ctx, W, H, u, view) {
  const size = 196 * u;
  const x = W - size - 16 * u, y = H - size - 16 * u;
  panel(ctx, x, y, size, size, 12 * u);
  const scale = size / (2 * 3750);
  const toMap = (wx, wz) => [x + size / 2 + wx * scale, y + size / 2 + wz * scale];
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, size, size, 12 * u); ctx.clip();
  ctx.fillStyle = '#1d5f86';
  ctx.fillRect(x, y, size, size);
  for (const cell of minimapCells()) {
    const [mx, mz] = toMap(cell.gx * 78, cell.gz * 78);
    ctx.fillStyle = cell.h > 300 ? '#8d9296' : cell.h > 130 ? '#4d8a52' : '#79b264';
    const s = 78 * scale + 0.6;
    ctx.fillRect(mx - s / 2, mz - s / 2, s, s);
  }
  // Runway, objectives, then the plane arrow on top.
  const rw = WORLD.runway;
  const [rx0, rz0] = toMap(rw.centerX, rw.centerZ - rw.length / 2);
  const [rx1, rz1] = toMap(rw.centerX, rw.centerZ + rw.length / 2);
  ctx.strokeStyle = '#f2f5f7'; ctx.lineWidth = 3.4 * u;
  ctx.beginPath(); ctx.moveTo(rx0, rz0); ctx.lineTo(rx1, rz1); ctx.stroke();
  const state = view.state;
  if (state.id === 'rings') {
    state.rings.forEach((ring, i) => {
      const [mx, mz] = toMap(ring.x, ring.z);
      ctx.fillStyle = i < state.activeRing ? '#5cc878' : i === state.activeRing ? AMBER : 'rgba(90,200,215,0.8)';
      ctx.beginPath(); ctx.arc(mx, mz, (i === state.activeRing ? 5 : 3.4) * u, 0, Math.PI * 2); ctx.fill();
    });
  }
  if (state.id === 'airmail') {
    for (const zone of state.dropZones) {
      const [mx, mz] = toMap(zone.x, zone.z);
      ctx.fillStyle = zone.done ? '#5cc878' : AMBER;
      ctx.beginPath(); ctx.arc(mx, mz, 5 * u, 0, Math.PI * 2); ctx.fill();
    }
  }
  const plane = view.plane;
  const [px, pz] = toMap(plane.x, plane.z);
  ctx.save();
  ctx.translate(px, pz);
  ctx.rotate(plane.heading);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#12344a'; ctx.lineWidth = 1.4 * u;
  ctx.beginPath();
  ctx.moveTo(0, -10 * u); ctx.lineTo(6.5 * u, 7 * u); ctx.lineTo(0, 3.4 * u); ctx.lineTo(-6.5 * u, 7 * u);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
  label(ctx, 'N', x + size / 2, y + 13 * u, 13 * u, PAPER, 'center', 800);
  ctx.restore();
}

function drawMissionPanel(ctx, u, state) {
  const w = 348 * u;
  panel(ctx, 16 * u, 14 * u, w, 86 * u, 10 * u);
  const mission = MISSIONS.find((m) => m.id === state.id);
  label(ctx, mission ? mission.name.toUpperCase() : '', 30 * u, 34 * u, 16 * u, AMBER, 'left', 800);
  label(ctx, objectiveText(state), 30 * u, 58 * u, 15.5 * u, PAPER, 'left', 600);
  label(ctx, `Time ${formatClock(state.elapsed)}   Score ${state.score}`, 30 * u, 82 * u, 14 * u,
    'rgba(200,228,244,0.9)', 'left', 600);
}

function drawObjectiveMarker(ctx, W, H, u, view) {
  const target = view.objective;
  if (!target || !view.project) return;
  const plane = view.plane;
  const dist = Math.hypot(plane.x - target.x, plane.y - target.y, plane.z - target.z);
  const p = view.project(target.x, target.y, target.z);
  let sx, sy, onScreen = false;
  if (p.cz > 4) {
    sx = W / 2 + (p.cx / p.cz) * view.focal;
    sy = H / 2 - (p.cy / p.cz) * view.focal;
    onScreen = sx > 60 * u && sx < W - 60 * u && sy > 70 * u && sy < H - 60 * u;
  }
  if (!onScreen) {
    // Edge arrow pointing the way to turn.
    const bearing = Math.atan2(target.x - plane.x, -(target.z - plane.z));
    let rel = bearing - plane.heading;
    rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    const ex = W / 2 + Math.sin(rel) * W * 0.36;
    const ey = H * 0.30 - Math.cos(rel) * H * 0.10;
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(rel);
    ctx.fillStyle = AMBER;
    ctx.beginPath();
    ctx.moveTo(0, -17 * u); ctx.lineTo(11 * u, 8 * u); ctx.lineTo(-11 * u, 8 * u);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    label(ctx, `${target.label} · ${Math.round(dist)} m`, ex, ey + 30 * u, 14.5 * u, '#ffe9b8', 'center', 700);
    return;
  }
  const pulse = 1 + Math.sin(view.time * 4) * 0.14;
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 2.6 * u;
  ctx.beginPath();
  const r = 17 * u * pulse;
  ctx.moveTo(sx, sy - r); ctx.lineTo(sx + r, sy); ctx.lineTo(sx, sy + r); ctx.lineTo(sx - r, sy);
  ctx.closePath(); ctx.stroke();
  ctx.fillStyle = AMBER;
  ctx.beginPath(); ctx.arc(sx, sy, 3 * u, 0, Math.PI * 2); ctx.fill();
  label(ctx, `${target.label} · ${Math.round(dist)} m`, sx, sy - r - 15 * u, 14.5 * u, '#ffe9b8', 'center', 700);
}

function drawWarnings(ctx, W, H, u, plane, state) {
  const warnings = [];
  if (plane.stalled) warnings.push(['STALL — nose down, add power', '#ff6a4d']);
  else if (!plane.onGround && plane.agl < 55 && plane.verticalSpeed < -6.5) {
    warnings.push(['PULL UP', '#ff6a4d']);
  }
  if (plane.fuel <= 0 && !plane.onGround) warnings.push(['ENGINE STARVED — glide home', '#ff6a4d']);
  else if (plane.fuel < 14 && !plane.onGround) warnings.push(['LOW FUEL', AMBER]);
  if (plane.damage > 62) warnings.push(['AIRFRAME HURTING — land soon', AMBER]);
  warnings.slice(0, 2).forEach(([text, color], i) => {
    const blink = Math.sin(performance.now() / 160) > -0.35;
    if (!blink && color === '#ff6a4d') return;
    label(ctx, text, W / 2, H * 0.245 + i * 30 * u, 21 * u, color, 'center', 800);
  });
  if (state.message && state.elapsed < state.messageUntil && !state.finished) {
    const w = Math.min(W * 0.8, 760 * u);
    panel(ctx, W / 2 - w / 2, H - 74 * u, w, 38 * u, 19 * u);
    label(ctx, state.message, W / 2, H - 55 * u, 16.5 * u, PAPER, 'center', 600);
  }
}

// Cockpit view furniture: glareshield, lit gauges, yoke and the cowling nose.
function drawCockpitPanel(ctx, W, H, u, plane, time) {
  const panelY = H * 0.76;
  ctx.fillStyle = '#20262c';
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(0, panelY + 46 * u);
  ctx.quadraticCurveTo(W / 2, panelY - 58 * u, W, panelY + 46 * u);
  ctx.lineTo(W, H);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,176,32,0.55)';
  ctx.lineWidth = 2 * u;
  ctx.beginPath();
  ctx.moveTo(0, panelY + 46 * u);
  ctx.quadraticCurveTo(W / 2, panelY - 58 * u, W, panelY + 46 * u);
  ctx.stroke();
  // Cowling nose over the panel centre.
  ctx.fillStyle = '#e0662c';
  ctx.beginPath();
  ctx.ellipse(W / 2, panelY - 6 * u, 118 * u, 40 * u, 0, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.20)';
  ctx.beginPath();
  ctx.ellipse(W / 2 - 34 * u, panelY - 22 * u, 52 * u, 13 * u, -0.2, 0, Math.PI * 2);
  ctx.fill();

  const gauge = (cx, cy, r, title, value, min, max, unit) => {
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#10161c'; ctx.fill();
    ctx.strokeStyle = '#5a6a76'; ctx.lineWidth = 2.4 * u; ctx.stroke();
    for (let k = 0; k <= 10; k++) {
      const a = Math.PI * 0.75 + (k / 10) * Math.PI * 1.5;
      ctx.strokeStyle = 'rgba(230,242,250,0.85)';
      ctx.lineWidth = (k % 5 === 0 ? 2.4 : 1.3) * u;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r * 0.8, cy + Math.sin(a) * r * 0.8);
      ctx.lineTo(cx + Math.cos(a) * r * 0.94, cy + Math.sin(a) * r * 0.94);
      ctx.stroke();
    }
    const frac = clamp((value - min) / (max - min), 0, 1);
    const na = Math.PI * 0.75 + frac * Math.PI * 1.5;
    ctx.strokeStyle = AMBER; ctx.lineWidth = 3 * u;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(na) * r * 0.82, cy + Math.sin(na) * r * 0.82);
    ctx.stroke();
    ctx.fillStyle = '#dfe9f0';
    ctx.beginPath(); ctx.arc(cx, cy, 4.4 * u, 0, Math.PI * 2); ctx.fill();
    label(ctx, title, cx, cy + r * 0.52, 11.5 * u, 'rgba(200,228,244,0.95)', 'center', 700);
    label(ctx, unit, cx, cy - r * 0.42, 12.5 * u, PAPER, 'center', 800);
  };
  const gy = panelY + 84 * u, gr = 54 * u;
  gauge(W / 2 - 300 * u, gy, gr, 'AIRSPEED', plane.speed * 1.944, 0, 180, `${Math.round(plane.speed * 1.944)} kt`);
  gauge(W / 2 - 150 * u, gy, gr, 'ALTITUDE', plane.y * 3.281, 0, 4000, `${Math.round(plane.y * 3.281)} ft`);
  gauge(W / 2 + 150 * u, gy, gr, 'HEADING', headingDegrees(plane), 0, 360, `${String(Math.round(headingDegrees(plane))).padStart(3, '0')}°`);
  gauge(W / 2 + 300 * u, gy, gr, 'VERT SPEED', plane.verticalSpeed * 196.85, -1500, 1500,
    `${Math.round(plane.verticalSpeed * 196.85)}`);
  // Attitude ball in the middle.
  const ax = W / 2, ay = gy, ar = 58 * u;
  ctx.save();
  ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.clip();
  ctx.translate(ax, ay);
  ctx.rotate(-plane.roll);
  const pitchPx = plane.pitch * 90 * u;
  ctx.fillStyle = '#3d8fc9';
  ctx.fillRect(-ar * 1.6, -ar * 1.6 + pitchPx, ar * 3.2, ar * 1.6);
  ctx.fillStyle = '#8a6a48';
  ctx.fillRect(-ar * 1.6, pitchPx, ar * 3.2, ar * 1.6);
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2 * u;
  ctx.beginPath(); ctx.moveTo(-ar * 1.6, pitchPx); ctx.lineTo(ar * 1.6, pitchPx); ctx.stroke();
  ctx.restore();
  ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2);
  ctx.strokeStyle = '#5a6a76'; ctx.lineWidth = 2.4 * u; ctx.stroke();
  ctx.strokeStyle = AMBER; ctx.lineWidth = 3.4 * u;
  ctx.beginPath();
  ctx.moveTo(ax - 34 * u, ay); ctx.lineTo(ax - 10 * u, ay);
  ctx.moveTo(ax + 10 * u, ay); ctx.lineTo(ax + 34 * u, ay);
  ctx.stroke();
  label(ctx, 'ATTITUDE', ax, ay + ar * 0.62, 11.5 * u, 'rgba(200,228,244,0.95)', 'center', 700);
  // Throttle quadrant and warning lamps.
  const tx = W / 2 + 452 * u;
  panel(ctx, tx - 30 * u, gy - 58 * u, 60 * u, 116 * u, 8 * u);
  label(ctx, 'THR', tx, gy - 42 * u, 12 * u, PAPER, 'center', 800);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(tx - 4 * u, gy - 26 * u, 8 * u, 74 * u);
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.roundRect(tx - 17 * u, gy + 48 * u - plane.throttle * 74 * u - 8 * u, 34 * u, 16 * u, 5 * u);
  ctx.fill();
  const lamp = (lx, text, on, color) => {
    ctx.beginPath(); ctx.arc(lx, panelY + 26 * u, 8 * u, 0, Math.PI * 2);
    ctx.fillStyle = on ? color : 'rgba(255,255,255,0.14)'; ctx.fill();
    label(ctx, text, lx, panelY + 46 * u, 11 * u, on ? color : 'rgba(200,220,235,0.6)', 'center', 700);
  };
  lamp(W / 2 - 452 * u, 'STALL', !!plane.stalled, '#ff6a4d');
  lamp(W / 2 - 396 * u, 'FUEL', plane.fuel < 16, AMBER);
  lamp(W / 2 - 340 * u, 'GEAR', plane.onGround || plane.agl < 120, '#5cc878');
}

// ---- Full screens: menu, pause, result ----
export function menuCardRects(W, H) {
  const u = H / 720;
  const cardW = Math.min(268 * u, (W - 90 * u) / 4);
  const cardH = 168 * u;
  const totalW = cardW * 4 + 18 * u * 3;
  const x0 = W / 2 - totalW / 2;
  const y = H * 0.575;
  return MISSIONS.map((mission, i) => ({
    mission, x: x0 + i * (cardW + 18 * u), y, w: cardW, h: cardH,
  }));
}

export function drawMenu(ctx, W, H, view) {
  const u = H / 720;
  const shadeGrad = ctx.createLinearGradient(0, 0, 0, H);
  shadeGrad.addColorStop(0, 'rgba(6, 26, 44, 0.42)');
  shadeGrad.addColorStop(0.55, 'rgba(6, 26, 44, 0.10)');
  shadeGrad.addColorStop(1, 'rgba(6, 26, 44, 0.55)');
  ctx.fillStyle = shadeGrad;
  ctx.fillRect(0, 0, W, H);

  label(ctx, 'KESTREL COURIER', W / 2, H * 0.155, 74 * u, '#ffffff', 'center', 900);
  label(ctx, 'I S L A N D   A I R M A I L', W / 2, H * 0.155 + 52 * u, 21 * u, AMBER, 'center', 800);
  label(ctx, 'One little mail plane, one island, three sorties and the whole sky.',
    W / 2, H * 0.155 + 88 * u, 18.5 * u, 'rgba(240,248,252,0.92)', 'center', 500);

  const rects = menuCardRects(W, H);
  rects.forEach((rect, i) => {
    const hover = view.hoverIndex === i;
    ctx.beginPath(); ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 14 * u);
    ctx.fillStyle = hover ? 'rgba(16, 58, 84, 0.92)' : 'rgba(8, 32, 50, 0.82)';
    ctx.fill();
    ctx.strokeStyle = hover ? AMBER : 'rgba(160,210,235,0.45)';
    ctx.lineWidth = hover ? 2.6 * u : 1.4 * u;
    ctx.stroke();
    label(ctx, String(i + 1), rect.x + 20 * u, rect.y + 24 * u, 15 * u, AMBER, 'center', 900);
    wrapLabel(ctx, rect.mission.name, rect.x + rect.w / 2 + 8 * u, rect.y + 34 * u, rect.w - 52 * u, 20.5 * u, PAPER, 800, 24 * u);
    wrapLabel(ctx, rect.mission.tagline, rect.x + rect.w / 2, rect.y + 86 * u, rect.w - 30 * u, 15 * u,
      'rgba(224,240,250,0.94)', 500, 19 * u);
    wrapLabel(ctx, rect.mission.detail, rect.x + rect.w / 2, rect.y + rect.h - 24 * u, rect.w - 26 * u, 12.5 * u,
      TEAL, 700, 15 * u);
  });

  const helpY = H * 0.575 + 168 * u + 26 * u;
  panel(ctx, W / 2 - 470 * u, helpY, 940 * u, 64 * u, 12 * u);
  label(ctx, 'SHIFT / CTRL throttle · ↑ ↓ pitch · ← → bank · hold mouse to steer · SPACE drop mail · B brake',
    W / 2, helpY + 21 * u, 16.5 * u, PAPER, 'center', 650);
  label(ctx, 'C camera (chase / cockpit) · P pause · M sound · R restart · click a sortie or press 1–4',
    W / 2, helpY + 45 * u, 15 * u, 'rgba(205,232,246,0.9)', 'center', 550);
  return rects;
}

function wrapLabel(ctx, text, cx, y, maxWidth, size, color, weight, lineHeight) {
  ctx.font = `${weight} ${size}px "Segoe UI", system-ui, sans-serif`;
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    const trial = line ? `${line} ${word}` : word;
    if (ctx.measureText(trial).width > maxWidth && line) { lines.push(line); line = word; }
    else line = trial;
  }
  if (line) lines.push(line);
  lines.forEach((l, i) => label(ctx, l, cx, y + i * lineHeight, size, color, 'center', weight));
}

export function drawPause(ctx, W, H) {
  const u = H / 720;
  ctx.fillStyle = 'rgba(6, 22, 38, 0.55)';
  ctx.fillRect(0, 0, W, H);
  panel(ctx, W / 2 - 250 * u, H / 2 - 150 * u, 500 * u, 300 * u, 16 * u);
  label(ctx, 'PAUSED', W / 2, H / 2 - 96 * u, 40 * u, PAPER, 'center', 900);
  const rows = [
    'SHIFT / CTRL — throttle', 'Arrows or WASD — pitch and bank',
    'Hold mouse — steer with the yoke', 'SPACE — drop parcel · B — brake',
    'C — camera · M — sound · R — restart sortie',
  ];
  rows.forEach((row, i) => label(ctx, row, W / 2, H / 2 - 42 * u + i * 30 * u, 16.5 * u,
    'rgba(228,242,250,0.95)', 'center', 550));
  label(ctx, 'P or click to keep flying', W / 2, H / 2 + 118 * u, 16 * u, AMBER, 'center', 700);
}

export function drawResult(ctx, W, H, state) {
  const u = H / 720;
  const result = state.result;
  ctx.fillStyle = 'rgba(6, 22, 38, 0.42)';
  ctx.fillRect(0, 0, W, H);
  panel(ctx, W / 2 - 290 * u, H / 2 - 185 * u, 580 * u, 370 * u, 18 * u);
  label(ctx, result.success ? 'SORTIE COMPLETE' : 'SORTIE OVER', W / 2, H / 2 - 128 * u, 38 * u,
    result.success ? '#8fe6a8' : '#ff9a7a', 'center', 900);
  wrapLabel(ctx, result.summary, W / 2, H / 2 - 82 * u, 500 * u, 17.5 * u, PAPER, 550, 22 * u);
  if (result.success) {
    for (let i = 0; i < 3; i++) {
      drawStar(ctx, W / 2 + (i - 1) * 74 * u, H / 2 - 8 * u, 30 * u,
        i < result.stars ? AMBER : 'rgba(255,255,255,0.18)');
    }
  }
  const plane = state.plane;
  const lines = [
    `Score ${state.score}   (completion bonus ${result.bonus})`,
    `Time ${formatClock(result.time)} · Fuel left ${Math.round(plane.fuel)}% · Damage ${Math.round(plane.damage)}%`,
    plane.lastTouchdown
      ? `Touchdown sink ${plane.lastTouchdown.sink.toFixed(1)} m/s · ${Math.round(plane.lastTouchdown.offset)} m off centreline`
      : 'No touchdown recorded',
  ];
  lines.forEach((line, i) => label(ctx, line, W / 2, H / 2 + 52 * u + i * 30 * u, 16.5 * u,
    'rgba(228,242,250,0.95)', 'center', 600));
  label(ctx, 'ENTER fly it again · ESC back to the hangar', W / 2, H / 2 + 152 * u, 16 * u, AMBER, 'center', 700);
}

function drawStar(ctx, cx, cy, r, color) {
  ctx.beginPath();
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k / 10) * Math.PI * 2;
    const rad = k % 2 === 0 ? r : r * 0.45;
    const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
    if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}
