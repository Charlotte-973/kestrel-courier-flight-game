// render3d.js — the painter's-algorithm 3D renderer: sky, sea, low-poly island,
// runway with approach lights, town, lighthouse, windmill, target rings and the
// aircraft, all projected by hand onto a 2D canvas. No libraries, no assets.

import { WORLD, terrainGrid, gridVertex, groundHeight, scenery, ROADS } from './world.js';
import { emitAircraftPolygons, planeBasis, localToWorld } from './aircraft.js';
import { clamp } from './flight-model.js';

const HORIZON = [198, 226, 242];
const SEA = [38, 116, 156];

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let W = canvas.width, H = canvas.height;
  let focal = H * 0.92;

  function resize() {
    const dpr = Math.min(1.6, window.devicePixelRatio || 1);
    W = Math.round(window.innerWidth * dpr);
    H = Math.round(window.innerHeight * dpr);
    canvas.width = W; canvas.height = H;
    focal = H * 0.92;
  }
  window.addEventListener('resize', resize);
  resize();

  // Camera state is smoothed here so it never fights the pilot.
  const cam = { x: 0, y: 60, z: 1600, yaw: 0, pitch: -0.08, roll: 0, ready: false };

  function shade(base, normal, dist, gloss) {
    const sun = WORLD.sunDirection;
    let lit = 0.58 + 0.55 * Math.max(0, normal[0] * sun[0] + normal[1] * sun[1] + normal[2] * sun[2]);
    if (gloss) lit += 0.35;
    const fog = 1 - Math.exp(-dist / 2350);
    const r = base[0] * lit * (1 - fog) + HORIZON[0] * fog;
    const g = base[1] * lit * (1 - fog) + HORIZON[1] * fog;
    const b = base[2] * lit * (1 - fog) + HORIZON[2] * fog;
    return `rgb(${r | 0},${g | 0},${b | 0})`;
  }
  function fogged(base, dist, lit = 1) {
    const fog = 1 - Math.exp(-dist / 2350);
    const r = base[0] * lit * (1 - fog) + HORIZON[0] * fog;
    const g = base[1] * lit * (1 - fog) + HORIZON[1] * fog;
    const b = base[2] * lit * (1 - fog) + HORIZON[2] * fog;
    return `rgb(${r | 0},${g | 0},${b | 0})`;
  }

  /**
   * Draw one frame.
   * view: { plane, mode: 'chase'|'cockpit'|'orbit', time, rings, activeRing,
   *         dropZones, parcels, particles, showPlane }
   */
  function draw(view) {
    const plane = view.plane;
    updateCamera(view);
    const basis = cameraBasis();
    const items = [];
    const project = makeProjector(basis);

    drawSky(view, basis);
    collectSea(items, project);
    collectTerrain(items, project);
    collectRoads(items, project);
    collectRunway(items, project, view);
    collectBuildings(items, project, view);
    collectTrees(items, project);
    collectClouds(items, project, view);
    if (view.rings) collectRings(items, project, view);
    if (view.dropZones) collectDropZones(items, project, view);
    collectParcels(items, project, view);
    if (view.showPlane !== false) {
      emitAircraftPolygons(plane, (pts, color, opts = {}) => {
        pushPolygon(items, project, pts, color, opts);
      }, view.time);
      collectPlaneShadow(items, project, plane);
    }

    items.sort((a, b) => b.depth - a.depth);
    for (const item of items) {
      if (item.kind === 'poly') {
        ctx.globalAlpha = item.alpha ?? 1;
        ctx.beginPath();
        ctx.moveTo(item.pts[0], item.pts[1]);
        for (let i = 2; i < item.pts.length; i += 2) ctx.lineTo(item.pts[i], item.pts[i + 1]);
        ctx.closePath();
        ctx.fillStyle = item.fill;
        ctx.fill();
        if (item.stroke) { ctx.strokeStyle = item.stroke; ctx.lineWidth = item.lw || 1; ctx.stroke(); }
      } else if (item.kind === 'glow') {
        const grad = ctx.createRadialGradient(item.x, item.y, 0, item.x, item.y, item.r);
        grad.addColorStop(0, item.color);
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.arc(item.x, item.y, item.r, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(item.x, item.y, Math.max(1.2, item.r * 0.16), 0, Math.PI * 2); ctx.fill();
      } else if (item.kind === 'cloud') {
        ctx.globalAlpha = item.alpha;
        ctx.fillStyle = '#ffffff';
        for (const puff of item.puffs) {
          ctx.beginPath();
          ctx.ellipse(item.x + puff[0], item.y + puff[1], puff[2], puff[2] * 0.52, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = item.alpha * 0.4;
        ctx.fillStyle = '#cfe2f2';
        ctx.beginPath();
        ctx.ellipse(item.x, item.y + item.r * 0.3, item.r * 1.25, item.r * 0.34, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (item.kind === 'ellipse') {
        ctx.globalAlpha = item.alpha;
        ctx.fillStyle = item.fill;
        ctx.beginPath();
        ctx.ellipse(item.x, item.y, item.rx, item.ry, item.rot || 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    drawParticles(view, project);
    return { project, width: W, height: H, focal };
  }

  function updateCamera(view) {
    const plane = view.plane;
    let tx, ty, tz, tyaw, tpitch, troll = 0, snap = !cam.ready || view.snapCamera;
    if (view.mode === 'orbit') {
      const a = view.time * 0.045 + 0.75;
      tx = plane.x + Math.sin(a) * 38; tz = plane.z + Math.cos(a) * 38;
      ty = plane.y + 11 + Math.sin(view.time * 0.13) * 2.5;
      tyaw = Math.atan2(plane.x - tx, -(plane.z - tz));
      tpitch = -0.24;
    } else if (view.mode === 'cockpit') {
      const basis = planeBasis(plane);
      const head = localToWorld(plane, basis, 0, 0.78, -0.9);
      tx = head[0]; ty = head[1]; tz = head[2];
      tyaw = plane.heading; tpitch = plane.pitch - 0.03; troll = plane.roll;
      snap = true;
    } else {
      // Chase: behind and above, looking past the plane at where she is going.
      const back = 12.8, up = 4.4;
      tx = plane.x - Math.sin(plane.heading) * back;
      tz = plane.z + Math.cos(plane.heading) * back;
      ty = plane.y + up - plane.pitch * 7;
      tyaw = plane.heading;
      tpitch = plane.pitch * 0.55 - 0.115;
      troll = plane.roll * 0.38;
    }
    if (snap) {
      cam.x = tx; cam.y = ty; cam.z = tz; cam.yaw = tyaw; cam.pitch = tpitch; cam.roll = troll;
      cam.ready = true;
    } else {
      const k = view.mode === 'orbit' ? 0.25 : 0.16;
      cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k; cam.z += (tz - cam.z) * k;
      cam.yaw += angleDelta(cam.yaw, tyaw) * (view.mode === 'orbit' ? 0.3 : 0.20);
      cam.pitch += (tpitch - cam.pitch) * 0.14;
      cam.roll += (troll - cam.roll) * 0.16;
    }
    const floor = groundHeight(cam.x, cam.z) + 2.4;
    if (cam.y < floor) cam.y = floor;
  }

  function cameraBasis() {
    const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw);
    const sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch);
    const fwd = [sy * cp, sp, -cy * cp];
    const rightFlat = [cy, 0, sy];
    const up0 = cross(rightFlat, fwd);
    const cr = Math.cos(cam.roll), sr = Math.sin(cam.roll);
    const right = rightFlat.map((v, i) => v * cr - up0[i] * sr);
    const up = up0.map((v, i) => v * cr + rightFlat[i] * sr);
    return { fwd, right, up };
  }

  function makeProjector(basis) {
    return function project(x, y, z) {
      const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
      const cz = dx * basis.fwd[0] + dy * basis.fwd[1] + dz * basis.fwd[2];
      const cx = dx * basis.right[0] + dy * basis.right[1] + dz * basis.right[2];
      const cyv = dx * basis.up[0] + dy * basis.up[1] + dz * basis.up[2];
      return { cx, cy: cyv, cz };
    };
  }
  function toScreen(p) {
    return [W / 2 + (p.cx / p.cz) * focal, H / 2 - (p.cy / p.cz) * focal];
  }

  // Clip a camera-space polygon against the near plane, then queue it.
  function pushPolygon(items, project, worldPts, baseColor, opts = {}) {
    if (opts.alpha === 0) return;
    if (worldPts.length === 1) { // a glowing point: nav light, lamp, beacon
      const p = project(worldPts[0][0], worldPts[0][1], worldPts[0][2]);
      if (p.cz < 1) return;
      const [sx, sy] = toScreen(p);
      const r = clamp((opts.glow || 6) * focal / p.cz * 0.05, 2.5, 30);
      items.push({ kind: 'glow', depth: p.cz, x: sx, y: sy, r, color: rgba(baseColor, 0.85) });
      return;
    }
    let pts = worldPts.map((w) => project(w[0], w[1], w[2]));
    const near = 0.7;
    const clipped = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      if (a.cz >= near) clipped.push(a);
      if ((a.cz >= near) !== (b.cz >= near)) {
        const t = (near - a.cz) / (b.cz - a.cz);
        clipped.push({
          cx: a.cx + (b.cx - a.cx) * t,
          cy: a.cy + (b.cy - a.cy) * t,
          cz: near,
        });
      }
    }
    if (clipped.length < 3) return;
    let depth = 0;
    const screen = [];
    for (const p of clipped) {
      depth += p.cz;
      const [sx, sy] = toScreen(p);
      screen.push(sx, sy);
    }
    depth /= clipped.length;
    if (depth > 9000) return;
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (let i = 0; i < screen.length; i += 2) {
      if (screen[i] < minX) minX = screen[i];
      if (screen[i] > maxX) maxX = screen[i];
      if (screen[i + 1] < minY) minY = screen[i + 1];
      if (screen[i + 1] > maxY) maxY = screen[i + 1];
    }
    if (maxX < -60 || minX > W + 60 || maxY < -60 || minY > H + 60) return;
    // Back-face cull by signed screen area when the caller knows the winding.
    if (opts.cull) {
      let area = 0;
      for (let i = 0; i < screen.length; i += 2) {
        const j = (i + 2) % screen.length;
        area += screen[i] * screen[j + 1] - screen[j] * screen[i + 1];
      }
      if (area > 0) return;
    }
    let fill;
    if (opts.flat) fill = fogged(baseColor, depth, opts.lit ?? 1);
    else {
      const n = faceNormal(worldPts);
      fill = shade(baseColor, n, depth, opts.gloss);
    }
    items.push({
      kind: 'poly', depth, pts: screen, fill,
      alpha: opts.alpha, stroke: opts.stroke, lw: opts.lw,
    });
  }

  function drawSky(view, basis) {
    const horizonY = H / 2 + Math.tan(-cam.pitch) * focal;
    const grad = ctx.createLinearGradient(0, 0, 0, Math.max(horizonY, 1));
    grad.addColorStop(0, '#2f7fc4');
    grad.addColorStop(0.45, '#6db3e2');
    grad.addColorStop(0.82, '#bfe0f2');
    grad.addColorStop(1, '#e8f3f8');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    // Sun disc with a warm halo, placed by its true direction.
    const sun = WORLD.sunDirection;
    const cz = sun[0] * basis.fwd[0] + sun[1] * basis.fwd[1] + sun[2] * basis.fwd[2];
    if (cz > 0.05) {
      const cx = sun[0] * basis.right[0] + sun[1] * basis.right[1] + sun[2] * basis.right[2];
      const cy = sun[0] * basis.up[0] + sun[1] * basis.up[1] + sun[2] * basis.up[2];
      const sx = W / 2 + (cx / cz) * focal, sy = H / 2 - (cy / cz) * focal;
      const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, H * 0.42);
      halo.addColorStop(0, 'rgba(255,246,214,0.85)');
      halo.addColorStop(0.12, 'rgba(255,240,196,0.38)');
      halo.addColorStop(1, 'rgba(255,240,196,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fff8e2';
      ctx.beginPath(); ctx.arc(sx, sy, H * 0.032, 0, Math.PI * 2); ctx.fill();
    }
  }

  function collectSea(items, project) {
    const cell = 620, reach = 6200;
    const cx0 = Math.round(cam.x / cell), cz0 = Math.round(cam.z / cell);
    const span = Math.ceil(reach / cell);
    for (let j = cz0 - span; j <= cz0 + span; j++) {
      for (let i = cx0 - span; i <= cx0 + span; i++) {
        const x = i * cell, z = j * cell;
        const d = Math.hypot(x - cam.x, z - cam.z);
        if (d > reach) continue;
        // Skip any cell touching land, so the sea never paints over terrain.
        if (Math.abs(x) < 3800 && Math.abs(z) < 3800
          && (groundHeight(x, z) > 0.5
            || groundHeight(x - cell / 2, z - cell / 2) > 2
            || groundHeight(x + cell / 2, z - cell / 2) > 2
            || groundHeight(x + cell / 2, z + cell / 2) > 2
            || groundHeight(x - cell / 2, z + cell / 2) > 2)) continue;
        const wave = 1;
        pushPolygon(items, project, [
          [x - cell / 2, 0, z - cell / 2], [x + cell / 2, 0, z - cell / 2],
          [x + cell / 2, 0, z + cell / 2], [x - cell / 2, 0, z + cell / 2],
        ], SEA, { flat: true, lit: wave });
      }
    }
    // Whitecap flecks so the water reads as water, not a blue floor.
    for (let k = 0; k < 130; k++) {
      const a = k * 2.39996, r = 240 + (k * 173) % 2100;
      const x = cam.x + Math.cos(a) * r, z = cam.z + Math.sin(a) * r;
      if (groundHeight(x, z) > 1.5) continue;
      const p = project(x, 0.4, z);
      if (p.cz < 4) continue;
      const [sx, sy] = toScreen(p);
      const len = clamp(focal * 7 / p.cz, 1.5, 15);
      items.push({
        kind: 'ellipse', depth: p.cz - 0.5, x: sx, y: sy,
        rx: len, ry: Math.max(0.7, len * 0.16), alpha: 0.32, fill: '#dff2fa',
      });
    }
    for (const boat of scenery.boats) {
      const d = Math.hypot(boat.x - cam.x, boat.z - cam.z);
      if (d > 4200) continue;
      const c = Math.cos(boat.rot), s = Math.sin(boat.rot);
      const hull = [[-16, 0, -4], [16, 0, -4], [20, 3.4, 0], [16, 0, 4], [-16, 0, 4], [-20, 3.4, 0]];
      pushPolygon(items, project, hull.map(([lx, ly, lz]) => [
        boat.x + lx * c - lz * s, ly + 0.6, boat.z + lx * s + lz * c,
      ]), boat.hue > 0.5 ? [196, 84, 62] : [70, 110, 150]);
      pushPolygon(items, project, [
        [boat.x, 3, boat.z], [boat.x, 21, boat.z],
        [boat.x + 13 * c, 4, boat.z + 13 * s],
      ], [248, 246, 238]);
    }
  }

  function collectTerrain(items, project) {
    const N = terrainGrid.size, cell = WORLD.cell;
    const ci = Math.round((cam.x + WORLD.extent) / cell);
    const cj = Math.round((cam.z + WORLD.extent) / cell);
    const nearR = 22, farR = 56; // cells: full detail near, 2x2 blocks beyond
    for (let j = cj - farR; j < cj + farR; j += 1) {
      for (let i = ci - farR; i < ci + farR; i += 1) {
        const di = i - ci, dj = j - cj;
        const distCells = Math.hypot(di, dj);
        if (distCells > farR) continue;
        const step = distCells <= nearR ? 1 : 2;
        if (step === 2 && ((i & 1) || (j & 1))) continue;
        if (i < 0 || j < 0 || i + step >= N || j + step >= N) continue;
        const a = gridVertex(i, j), b = gridVertex(i + step, j);
        const c = gridVertex(i + step, j + step), d = gridVertex(i, j + step);
        const midY = (a.y + b.y + c.y + d.y) / 4;
        if (midY < -7) continue; // deep seabed hides under the sea plane
        const color = terrainGrid.quadColors[j * (N - 1) + i];
        pushPolygon(items, project, [
          [a.x, a.y, a.z], [b.x, b.y, b.z], [c.x, c.y, c.z], [d.x, d.y, d.z],
        ], color, { flat: true });
      }
    }
  }

  function ribbon(items, project, path, width, color, lift = 0.35) {
    for (let s = 0; s < path.length - 1; s++) {
      const [ax, az] = path[s], [bx, bz] = path[s + 1];
      const dx = bx - ax, dz = bz - az;
      const len = Math.hypot(dx, dz) || 1;
      const px = (-dz / len) * width / 2, pz = (dx / len) * width / 2;
      const steps = Math.max(1, Math.round(len / 90));
      for (let k = 0; k < steps; k++) {
        const t0 = k / steps, t1 = (k + 1) / steps;
        const x0 = ax + dx * t0, z0 = az + dz * t0;
        const x1 = ax + dx * t1, z1 = az + dz * t1;
        pushPolygon(items, project, [
          [x0 - px, groundHeight(x0 - px, z0 - pz) + lift, z0 - pz],
          [x0 + px, groundHeight(x0 + px, z0 + pz) + lift, z0 + pz],
          [x1 + px, groundHeight(x1 + px, z1 + pz) + lift, z1 + pz],
          [x1 - px, groundHeight(x1 - px, z1 - pz) + lift, z1 - pz],
        ], color, { flat: true });
      }
    }
  }

  function collectRoads(items, project) {
    for (const road of ROADS) {
      ribbon(items, project, road, 11, [150, 140, 124]);
      ribbon(items, project, road, 8.4, [96, 96, 100], 0.5);
    }
  }

  function collectRunway(items, project, view) {
    const rw = WORLD.runway;
    const x0 = rw.centerX - rw.width / 2, x1 = rw.centerX + rw.width / 2;
    const z0 = rw.centerZ - rw.length / 2, z1 = rw.centerZ + rw.length / 2;
    const y = rw.elevation + 0.55;
    // Apron and taxiway first, asphalt strip in shaded segments on top.
    pushPolygon(items, project, [
      [x1 + 8, y - 0.15, rw.centerZ + 130], [x1 + 150, y - 0.15, rw.centerZ + 130],
      [x1 + 150, y - 0.15, rw.centerZ + 330], [x1 + 8, y - 0.15, rw.centerZ + 330],
    ], [128, 128, 130], { flat: true });
    const segs = 12;
    for (let s = 0; s < segs; s++) {
      const za = z0 + (rw.length / segs) * s, zb = z0 + (rw.length / segs) * (s + 1);
      pushPolygon(items, project, [
        [x0, y, za], [x1, y, za], [x1, y, zb], [x0, y, zb],
      ], s % 2 ? [62, 66, 72] : [68, 72, 78], { flat: true });
    }
    const paint = [244, 246, 248];
    const strip = (xa, za, xb, zb, color = paint, lift = 0.22) => pushPolygon(items, project, [
      [xa, y + lift, za], [xb, y + lift, za], [xb, y + lift, zb], [xa, y + lift, zb],
    ], color, { flat: true });
    strip(x0 + 1.2, z0, x0 + 2.1, z1); strip(x1 - 2.1, z0, x1 - 1.2, z1); // edge lines
    for (let z = z0 + 60; z < z1 - 50; z += 62) {
      strip(rw.centerX - 0.65, z, rw.centerX + 0.65, z + 30);            // centreline dashes
    }
    for (const endZ of [z0, z1]) {                                       // threshold piano keys
      const dir = endZ === z0 ? 1 : -1;
      for (let k = 0; k < 6; k++) {
        const xa = x0 + 4 + k * 6.4;
        strip(xa, endZ + dir * 6, xa + 3.4, endZ + dir * 44);
      }
      // Touchdown zone bars.
      strip(rw.centerX - 11, endZ + dir * 120, rw.centerX - 6, endZ + dir * 152);
      strip(rw.centerX + 6, endZ + dir * 120, rw.centerX + 11, endZ + dir * 152);
    }
    // Edge lights and the south approach light bar, glowing.
    for (let z = z0; z <= z1; z += 76) {
      pushPolygon(items, project, [[x0 - 2.6, y + 1.1, z]], [255, 226, 150], { glow: 5 });
      pushPolygon(items, project, [[x1 + 2.6, y + 1.1, z]], [255, 226, 150], { glow: 5 });
    }
    for (let k = 1; k <= 5; k++) {
      pushPolygon(items, project, [[rw.centerX, y + 1.4, z1 + k * 58]], [255, 244, 200], { glow: 9 });
      pushPolygon(items, project, [[rw.centerX - 13, y + 1.4, z1 + k * 58]], [255, 244, 200], { glow: 6 });
      pushPolygon(items, project, [[rw.centerX + 13, y + 1.4, z1 + k * 58]], [255, 244, 200], { glow: 6 });
    }
    // PAPI glide-path lights beside the south threshold: white = high, red = low.
    const plane = view.plane;
    const glide = plane ? Math.atan2(plane.y - y, Math.max(1, plane.z - z1)) : 0.06;
    for (let k = 0; k < 4; k++) {
      const onPath = glide > 0.045 + k * 0.012;
      pushPolygon(items, project, [[x0 - 9 - k * 4.2, y + 1.3, z1 - 118]], onPath ? [255, 252, 240] : [255, 64, 48], { glow: 8 });
    }
    // Windsock, hangars, tower and fuel drums make it an airfield, not a strip.
    const sockX = x1 + 34, sockZ = rw.centerZ + 60;
    pushPolygon(items, project, [
      [sockX - 0.4, y, sockZ], [sockX + 0.4, y, sockZ], [sockX + 0.4, y + 11, sockZ], [sockX - 0.4, y + 11, sockZ],
    ], [210, 214, 218]);
    const flap = Math.sin(view.time * 3.1) * 0.16;
    pushPolygon(items, project, [
      [sockX, y + 11.4, sockZ], [sockX + 8.5, y + 10.6 + flap * 3, sockZ + 1.6],
      [sockX + 8.5, y + 9.4 + flap * 3, sockZ + 1.6], [sockX, y + 9.8, sockZ],
    ], [240, 118, 40]);
    pushPolygon(items, project, [
      [sockX + 2.8, y + 11.15, sockZ + 0.55], [sockX + 5.4, y + 10.95 + flap * 3, sockZ + 1.05],
      [sockX + 5.4, y + 9.75 + flap * 3, sockZ + 1.05], [sockX + 2.8, y + 9.95, sockZ + 0.55],
    ], [248, 246, 240]);
  }

  function box(items, project, cx, cy, cz, w, h, d, rot, wallColor, roofColor) {
    const c = Math.cos(rot), s = Math.sin(rot);
    const corner = (lx, ly, lz) => [cx + lx * c - lz * s, cy + ly, cz + lx * s + lz * c];
    const hw = w / 2, hd = d / 2;
    const faces = [
      [[-hw, 0, -hd], [hw, 0, -hd], [hw, h, -hd], [-hw, h, -hd]],
      [[hw, 0, hd], [-hw, 0, hd], [-hw, h, hd], [hw, h, hd]],
      [[hw, 0, -hd], [hw, 0, hd], [hw, h, hd], [hw, h, -hd]],
      [[-hw, 0, hd], [-hw, 0, -hd], [-hw, h, -hd], [-hw, h, hd]],
    ];
    for (const face of faces) {
      pushPolygon(items, project, face.map(([lx, ly, lz]) => corner(lx, ly, lz)), wallColor);
    }
    if (roofColor) {
      const rh = h + Math.min(w, d) * 0.34;
      pushPolygon(items, project, [corner(-hw - 0.7, h, -hd - 0.7), corner(hw + 0.7, h, -hd - 0.7), corner(hw + 0.7, rh, 0), corner(-hw - 0.7, rh, 0)], roofColor);
      pushPolygon(items, project, [corner(hw + 0.7, h, hd + 0.7), corner(-hw - 0.7, h, hd + 0.7), corner(-hw - 0.7, rh, 0), corner(hw + 0.7, rh, 0)], roofColor);
      pushPolygon(items, project, [corner(-hw, h, -hd), corner(-hw, rh, 0), corner(-hw, h, hd)], wallColor);
      pushPolygon(items, project, [corner(hw, h, hd), corner(hw, rh, 0), corner(hw, h, -hd)], wallColor);
    }
    // Lit windows on the two long walls.
    const winColor = [255, 214, 130];
    for (const sideZ of [-hd - 0.06, hd + 0.06]) {
      const cols = Math.max(2, Math.floor(w / 6));
      for (let k = 0; k < cols; k++) {
        const lx = -hw + (k + 0.5) * (w / cols);
        pushPolygon(items, project, [
          corner(lx - 1.1, h * 0.38, sideZ), corner(lx + 1.1, h * 0.38, sideZ),
          corner(lx + 1.1, h * 0.72, sideZ), corner(lx - 1.1, h * 0.72, sideZ),
        ], winColor, { flat: true, lit: 1.06 });
      }
    }
  }

  function collectBuildings(items, project, view) {
    for (const house of scenery.houses) {
      if (Math.hypot(house.x - cam.x, house.z - cam.z) > 2800) continue;
      box(items, project, house.x, house.y - 0.4, house.z, house.w, house.h, house.d, house.rot, house.wall, house.roof);
    }
    const rw = WORLD.runway, y = rw.elevation;
    // Two hangars and the little tower by the apron.
    box(items, project, rw.centerX + 118, y, rw.centerZ + 190, 52, 17, 40, 0, [198, 204, 208], [120, 128, 136]);
    box(items, project, rw.centerX + 118, y, rw.centerZ + 262, 44, 14, 34, 0, [214, 206, 188], [168, 84, 58]);
    pushPolygon(items, project, [
      [rw.centerX + 76, y, rw.centerZ + 172], [rw.centerX + 76, y, rw.centerZ + 208],
      [rw.centerX + 76, y + 13, rw.centerZ + 208], [rw.centerX + 76, y + 13, rw.centerZ + 172],
    ], [88, 96, 104]); // hangar door
    box(items, project, rw.centerX + 66, y, rw.centerZ + 118, 13, 30, 13, 0, [238, 232, 216], null);
    box(items, project, rw.centerX + 66, y + 30, rw.centerZ + 118, 16, 6.5, 16, 0, [64, 96, 112], [52, 58, 66]);
    pushPolygon(items, project, [[rw.centerX + 66, y + 40, rw.centerZ + 118]], [255, 90, 70], { glow: 7 });
    for (let k = 0; k < 6; k++) { // fuel drums
      box(items, project, rw.centerX + 52 + (k % 3) * 4.4, y, rw.centerZ + 300 + Math.floor(k / 3) * 4.4, 3, 4.4, 3, 0.4, k % 2 ? [196, 70, 52] : [58, 110, 140], null);
    }
    collectLighthouse(items, project, view);
    collectWindmill(items, project, view);
  }

  function collectLighthouse(items, project, view) {
    const { x, z } = WORLD.lighthouse;
    const baseY = groundHeight(x, z);
    if (Math.hypot(x - cam.x, z - cam.z) > 5200) return;
    const bands = 5, height = 58;
    for (let b = 0; b < bands; b++) {
      const y0 = baseY + (height / bands) * b, y1 = baseY + (height / bands) * (b + 1);
      const r0 = 7.5 - b * 0.85, r1 = 7.5 - (b + 1) * 0.85;
      const color = b % 2 ? [246, 242, 234] : [204, 58, 48];
      for (let k = 0; k < 8; k++) {
        const a0 = (k / 8) * Math.PI * 2, a1 = ((k + 1) / 8) * Math.PI * 2;
        pushPolygon(items, project, [
          [x + Math.cos(a0) * r0, y0, z + Math.sin(a0) * r0],
          [x + Math.cos(a1) * r0, y0, z + Math.sin(a1) * r0],
          [x + Math.cos(a1) * r1, y1, z + Math.sin(a1) * r1],
          [x + Math.cos(a0) * r1, y1, z + Math.sin(a0) * r1],
        ], color);
      }
    }
    box(items, project, x, baseY + height, z, 8, 6, 8, 0.4, [52, 58, 66], [40, 44, 50]);
    const sweep = 0.6 + 0.4 * Math.sin(view.time * 0.9);
    pushPolygon(items, project, [[x, baseY + height + 3, z]], [255, 240, 180], { glow: 16 * sweep + 6 });
    box(items, project, x + 22, baseY - 1, z + 14, 20, 11, 15, 0.5, [242, 234, 214], [186, 92, 66]);
  }

  function collectWindmill(items, project, view) {
    const { x, z } = WORLD.windmill;
    const baseY = groundHeight(x, z);
    if (Math.hypot(x - cam.x, z - cam.z) > 4200) return;
    for (let k = 0; k < 8; k++) {
      const a0 = (k / 8) * Math.PI * 2, a1 = ((k + 1) / 8) * Math.PI * 2;
      pushPolygon(items, project, [
        [x + Math.cos(a0) * 9, baseY, z + Math.sin(a0) * 9],
        [x + Math.cos(a1) * 9, baseY, z + Math.sin(a1) * 9],
        [x + Math.cos(a1) * 5.4, baseY + 34, z + Math.sin(a1) * 5.4],
        [x + Math.cos(a0) * 5.4, baseY + 34, z + Math.sin(a0) * 5.4],
      ], [240, 234, 218]);
    }
    box(items, project, x, baseY + 34, z, 11, 7, 11, 0.3, [150, 96, 64], [120, 74, 50]);
    // Four lattice sails turning lazily, facing south-west into the breeze.
    const hub = [x - 7.5, baseY + 37.5, z + 7.5];
    const spin = view.time * 0.55;
    for (let b = 0; b < 4; b++) {
      const a = spin + b * Math.PI / 2;
      const dx = Math.cos(a), dy = Math.sin(a);
      const tip = [hub[0] + dx * 21 - dy * 2, hub[1] + dy * 21, hub[2] + dx * 2 + dy * 0];
      const mid = [hub[0] + dx * 7, hub[1] + dy * 7, hub[2]];
      pushPolygon(items, project, [
        hub, mid,
        [tip[0] - dy * 3.4, tip[1] + dx * 0, tip[2] - dx * 3.4],
        [tip[0] + dy * 1.2, tip[1], tip[2] + dx * 1.2],
      ], [248, 244, 230]);
    }
    pushPolygon(items, project, [hub], [255, 220, 150], { glow: 5 });
  }

  function collectTrees(items, project) {
    for (const tree of scenery.trees) {
      const dx = tree.x - cam.x, dz = tree.z - cam.z;
      const d = Math.hypot(dx, dz);
      if (d > 2300) continue;
      // Billboard cone: two triangles facing the camera, trunk beneath.
      const px = (-dz / (d || 1)) * tree.size * 0.42;
      const pz = (dx / (d || 1)) * tree.size * 0.42;
      const green = tree.hue > 0.72 ? [96, 142, 62] : tree.hue > 0.4 ? [46, 104, 56] : [34, 88, 50];
      pushPolygon(items, project, [
        [tree.x - px, tree.y + tree.size * 0.32, tree.z - pz],
        [tree.x + px, tree.y + tree.size * 0.32, tree.z + pz],
        [tree.x, tree.y + tree.size * 1.5, tree.z],
      ], green);
      pushPolygon(items, project, [
        [tree.x - px * 0.72, tree.y + tree.size * 0.78, tree.z - pz * 0.72],
        [tree.x + px * 0.72, tree.y + tree.size * 0.78, tree.z + pz * 0.72],
        [tree.x, tree.y + tree.size * 1.78, tree.z],
      ], [green[0] + 16, green[1] + 20, green[2] + 12]);
      pushPolygon(items, project, [
        [tree.x - px * 0.14, tree.y, tree.z - pz * 0.14],
        [tree.x + px * 0.14, tree.y, tree.z + pz * 0.14],
        [tree.x + px * 0.1, tree.y + tree.size * 0.4, tree.z + pz * 0.1],
        [tree.x - px * 0.1, tree.y + tree.size * 0.4, tree.z - pz * 0.1],
      ], [96, 70, 50]);
    }
  }

  function collectClouds(items, project, view) {
    for (const cloud of scenery.clouds) {
      const driftX = cloud.x + ((view.time * 7 + cloud.seed * 900) % 9000) - 4500;
      const p = project(driftX, cloud.y, cloud.z);
      if (p.cz < 420 || p.cz > 9000) continue; // never let a cloud swallow the camera
      const [sx, sy] = toScreen(p);
      if (sx < -W * 0.4 || sx > W * 1.4 || sy < -H * 0.4 || sy > H * 1.2) continue;
      const r = cloud.size * focal / p.cz;
      const puffs = [];
      for (let k = 0; k < cloud.puffs; k++) {
        const off = (k / (cloud.puffs - 1) - 0.5) * r * 2.4;
        const lift = Math.sin(k * 2.3 + cloud.seed) * r * 0.22;
        puffs.push([off, lift, r * (0.55 + 0.3 * Math.sin(k * 1.7 + cloud.seed) ** 2)]);
      }
      items.push({
        kind: 'cloud', depth: p.cz, x: sx, y: sy, r,
        alpha: clamp(1.15 - p.cz / 7000, 0.25, 0.92), puffs,
      });
    }
  }

  function collectRings(items, project, view) {
    view.rings.forEach((ring, index) => {
      const d = Math.hypot(ring.x - cam.x, ring.z - cam.z);
      if (d > 5200) return;
      const state = index < view.activeRing ? 'done' : index === view.activeRing ? 'active' : 'next';
      const pulse = state === 'active' ? 1 + Math.sin(view.time * 4.2) * 0.05 : 1;
      const R = ring.radius * pulse, tube = state === 'active' ? 2.6 : 1.7;
      const right = [Math.cos(ring.heading), 0, Math.sin(ring.heading)];
      const color = state === 'active' ? [255, 176, 32] : state === 'done' ? [92, 200, 120] : [64, 178, 196];
      const segs = 30;
      for (let k = 0; k < segs; k++) {
        const a0 = (k / segs) * Math.PI * 2, a1 = ((k + 1) / segs) * Math.PI * 2;
        const pt = (a, r) => [
          ring.x + right[0] * Math.cos(a) * r,
          ring.y + Math.sin(a) * r,
          ring.z + right[2] * Math.cos(a) * r,
        ];
        pushPolygon(items, project, [pt(a0, R - tube), pt(a1, R - tube), pt(a1, R + tube), pt(a0, R + tube)],
          color, { flat: true, lit: 1.12, alpha: state === 'done' ? 0.45 : 0.96 });
      }
      if (state === 'active') {
        // Beacon light on top and a soft disc so the goal reads from far off.
        pushPolygon(items, project, [[ring.x, ring.y + R + 3, ring.z]], [255, 200, 70], { glow: 15 });
        const disc = [];
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * Math.PI * 2;
          disc.push([ring.x + right[0] * Math.cos(a) * R, ring.y + Math.sin(a) * R, ring.z + right[2] * Math.cos(a) * R]);
        }
        pushPolygon(items, project, disc, [255, 196, 80], { flat: true, alpha: 0.10 });
      }
    });
  }

  function collectDropZones(items, project, view) {
    for (const zone of view.dropZones) {
      const gy = groundHeight(zone.x, zone.z);
      const d = Math.hypot(zone.x - cam.x, zone.z - cam.z);
      if (d > 4600) continue;
      const done = zone.done;
      const ringPaint = (r, color, alpha) => {
        const pts = [];
        for (let k = 0; k < 26; k++) {
          const a = (k / 26) * Math.PI * 2;
          const x = zone.x + Math.cos(a) * r, z = zone.z + Math.sin(a) * r;
          pts.push([x, groundHeight(x, z) + 0.8, z]);
        }
        pushPolygon(items, project, pts, color, { flat: true, alpha });
      };
      ringPaint(46, done ? [92, 200, 120] : [255, 176, 32], 0.5);
      ringPaint(34, [248, 246, 240], 0.55);
      ringPaint(20, done ? [92, 200, 120] : [224, 84, 52], 0.6);
      if (!done) {
        // Light column so the drop point can be found across the island.
        pushPolygon(items, project, [
          [zone.x - 5, gy, zone.z], [zone.x + 5, gy, zone.z],
          [zone.x + 5, gy + 190, zone.z], [zone.x - 5, gy + 190, zone.z],
        ], [255, 196, 80], { flat: true, alpha: 0.16 });
        pushPolygon(items, project, [[zone.x, gy + 196, zone.z]], [255, 205, 90], { glow: 13 });
      }
    }
  }

  function collectParcels(items, project, view) {
    for (const parcel of view.parcels || []) {
      box(items, project, parcel.x, parcel.y - 1.2, parcel.z, 2.6, 2.4, 2.6, parcel.spin, [196, 150, 92], null);
      if (!parcel.landed) {
        const canopy = [];
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2;
          canopy.push([parcel.x + Math.cos(a) * 4.6, parcel.y + 4.6 + Math.sin(a * 2) * 0.4, parcel.z + Math.sin(a) * 4.6]);
        }
        pushPolygon(items, project, canopy, [240, 118, 40]);
      }
    }
  }

  function collectPlaneShadow(items, project, plane) {
    const gy = Math.max(groundHeight(plane.x, plane.z), 0.3);
    const agl = plane.y - gy;
    if (agl > 320) return;
    const p = project(plane.x + agl * 0.32, gy + 0.6, plane.z + agl * 0.2);
    if (p.cz < 2) return;
    const [sx, sy] = toScreen(p);
    const rx = clamp(focal * 6.4 / p.cz, 2, 240);
    items.push({
      kind: 'ellipse', depth: p.cz + 0.4, x: sx, y: sy,
      rx, ry: rx * 0.34, alpha: clamp(0.42 - agl / 900, 0.06, 0.42), fill: '#14301e',
    });
  }

  function drawParticles(view, project) {
    for (const particle of view.particles || []) {
      const p = project(particle.x, particle.y, particle.z);
      if (p.cz < 1.5) continue;
      const [sx, sy] = toScreen(p);
      const r = clamp(particle.size * focal / p.cz, 1, 90);
      ctx.globalAlpha = clamp(particle.life, 0, 1) * (particle.alpha ?? 0.7);
      ctx.fillStyle = particle.color;
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  return { draw, resize, get size() { return { width: W, height: H }; } };
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function faceNormal(pts) {
  const a = pts[0], b = pts[1], c = pts[2];
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = cross(u, v);
  const m = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / m, n[1] / m, n[2] / m];
}
function rgba(color, alpha) {
  return `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
}
function angleDelta(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
