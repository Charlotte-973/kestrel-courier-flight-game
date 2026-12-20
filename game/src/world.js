// world.js — Kestrel Island itself: heightfield terrain, fields, river, runway,
// town, trees, lighthouse, ring course and airmail drop zones. Everything is
// generated once from a fixed seed, so every pilot flies the same island.

export const WORLD = {
  extent: 4000,          // terrain grid reaches this far from the centre, metres
  cell: 50,              // heightfield cell size, metres
  seaLevel: 0,
  sunDirection: normalize3([-0.55, 0.78, -0.35]),
  runway: {
    centerX: -350, centerZ: 950, length: 920, width: 46, heading: 0, // heading 0 = north
    elevation: 14,
  },
  townCenter: { x: 1250, z: 650 },
  lighthouse: { x: 2150, z: -1750 },
  windmill: { x: 1520, z: -260 },
};

export function normalize3(v) {
  const m = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / m, v[1] / m, v[2] / m];
}

// Deterministic hash noise: same island on every load, no assets needed.
function hash2(x, z) {
  let h = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return h - Math.floor(h);
}
function smoothNoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi);
  const c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z) {
  return smoothNoise(x, z) * 0.55
       + smoothNoise(x * 2.13 + 7, z * 2.13 + 3) * 0.28
       + smoothNoise(x * 4.7 + 13, z * 4.7 + 9) * 0.17;
}

// The river runs from the north-west peaks down to the south-east shore.
const RIVER_PATH = [
  [-1650, -1550], [-1300, -1050], [-1050, -520], [-700, -80],
  [-250, 260], [180, 520], [620, 900], [980, 1330], [1330, 1780], [1650, 2250],
];
function distanceToRiver(x, z) {
  let best = 1e9;
  for (let i = 0; i < RIVER_PATH.length - 1; i++) {
    const [ax, az] = RIVER_PATH[i], [bx, bz] = RIVER_PATH[i + 1];
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const px = ax + dx * t - x, pz = az + dz * t - z;
    best = Math.min(best, Math.hypot(px, pz));
  }
  return best;
}

// Analytic island height before the airfield and town are levelled into it.
function rawIslandHeight(x, z) {
  // Coastline wobble so the island is a place, not a circle.
  const ang = Math.atan2(z, x);
  const coast = 1 + (fbm(Math.cos(ang) * 1.9 + 9, Math.sin(ang) * 1.9 + 4) - 0.5) * 0.36;
  const d = Math.hypot(x, z) / (3450 * coast);
  if (d > 1.25) return -26;
  const dome = Math.max(0, 1 - d * d);
  let h = Math.pow(dome, 1.5) * 148;
  // North-west mountain massif, the island's weather-maker.
  const md = Math.hypot(x + 1550, z + 1250) / 1080;
  h += Math.max(0, 1 - md * md) ** 1.6 * 480;
  const rd = Math.hypot(x + 700, z + 1900) / 900;
  h += Math.max(0, 1 - rd * rd) ** 1.7 * 290;
  // Rolling detail, stronger where the land is already high.
  h += (fbm(x / 620, z / 620) - 0.5) * (30 + h * 0.4);
  h += (fbm(x / 170 + 31, z / 170 + 17) - 0.5) * 8;
  // Carve the river valley.
  const riverD = distanceToRiver(x, z);
  if (riverD < 190 && h > 4) {
    const carve = Math.max(0, 1 - riverD / 190);
    h = h * (1 - carve * 0.82) + 2.2 * carve;
  }
  // Gentle south-eastern farmland shelf.
  const farm = Math.max(0, 1 - Math.hypot(x - 900, z - 1150) / 1500);
  h = h * (1 - farm * 0.45) + 26 * farm * 0.45;
  return h;
}

function blendTo(h, target, x, z, cx, cz, radius) {
  const d = Math.hypot(x - cx, z - cz) / radius;
  if (d >= 1) return h;
  const w = (1 - d * d) ** 2;
  return h * (1 - w) + target * w;
}

export function islandHeight(x, z) {
  let h = rawIslandHeight(x, z);
  const rw = WORLD.runway;
  // Level a generous apron around the runway strip, plus gentle approach
  // and departure corridors so a normal glidepath clears the ground.
  const along = Math.abs(z - rw.centerZ), across = Math.abs(x - rw.centerX);
  const rectD = Math.max(across - 260, along - (rw.length / 2 + 420));
  if (rectD < 520) {
    const w = Math.max(0, 1 - Math.max(0, rectD) / 520) ** 2;
    h = h * (1 - w) + rw.elevation * w;
  }
  h = blendTo(h, 22, x, z, rw.centerX, rw.centerZ + 1250, 950);
  h = blendTo(h, 38, x, z, rw.centerX, rw.centerZ - 1250, 900);
  h = blendTo(h, 17, x, z, WORLD.townCenter.x, WORLD.townCenter.z, 620);
  h = blendTo(h, 30, x, z, WORLD.windmill.x, WORLD.windmill.z, 330);
  h = blendTo(h, 22, x, z, WORLD.lighthouse.x, WORLD.lighthouse.z, 300);
  return h;
}

// ---- Heightfield grid, sampled bilinearly by physics and rendering ----
const N = Math.round((WORLD.extent * 2) / WORLD.cell) + 1;
export const terrainGrid = { size: N, heights: new Float32Array(N * N), quadColors: [] };

function gridIndex(i, j) { return j * N + i; }
export function gridVertex(i, j) {
  return {
    x: -WORLD.extent + i * WORLD.cell,
    z: -WORLD.extent + j * WORLD.cell,
    y: terrainGrid.heights[gridIndex(i, j)],
  };
}
export function groundHeight(x, z) {
  const fx = Math.max(0, Math.min(N - 1.001, (x + WORLD.extent) / WORLD.cell));
  const fz = Math.max(0, Math.min(N - 1.001, (z + WORLD.extent) / WORLD.cell));
  const i = Math.floor(fx), j = Math.floor(fz);
  const u = fx - i, v = fz - j;
  const h00 = terrainGrid.heights[gridIndex(i, j)];
  const h10 = terrainGrid.heights[gridIndex(i + 1, j)];
  const h01 = terrainGrid.heights[gridIndex(i, j + 1)];
  const h11 = terrainGrid.heights[gridIndex(i + 1, j + 1)];
  return h00 * (1 - u) * (1 - v) + h10 * u * (1 - v) + h01 * (1 - u) * v + h11 * u * v;
}

// ---- Terrain paint: one coherent low-poly palette, sun-shaded per quad ----
const FIELD_PALETTE = [
  [205, 164, 66], [226, 188, 82], [106, 168, 66], [78, 148, 58],
  [148, 104, 62], [158, 192, 78], [64, 134, 54], [232, 204, 110],
];
function terrainPaint(x, z, h, slope) {
  if (h < 1.6) return [232, 214, 164];                       // wet sand / foam edge
  if (h < 5) return [238, 222, 172];                         // dry beach
  const riverD = distanceToRiver(x, z);
  if (riverD < 46 && h < 9) return [58, 124, 156];           // river water
  if (riverD < 78 && h < 12) return [196, 196, 150];         // gravel banks
  const rw = WORLD.runway;
  if (Math.abs(x - rw.centerX) < 190 && Math.abs(z - rw.centerZ) < rw.length / 2 + 120) {
    return [116, 166, 82];                                   // mown airfield grass
  }
  if (h > 268) return [240, 244, 248];                       // snow caps
  if (slope > 1.05 || h > 225) return [128, 122, 116];       // bare rock
  if (slope > 0.72) return [110, 118, 92];                   // scree scrub
  // Patchwork farmland on the low, gentle ground.
  const farmZone = h < 78 && slope < 0.22 && x > -1100 && z > -700;
  if (farmZone) {
    const patch = hash2(Math.floor(x / 135), Math.floor(z / 135));
    if (patch > 0.14) {
      const base = FIELD_PALETTE[Math.floor(patch * 40) % FIELD_PALETTE.length];
      const tone = 0.92 + fbm(x / 90 + 7, z / 90 + 3) * 0.16; // crop rows break the flatness
      return [base[0] * tone, base[1] * tone, base[2] * tone];
    }
  }
  const forest = fbm(x / 480 + 53, z / 480 + 29);
  if (forest > 0.56 && h > 26) return [38, 92, 48];          // pine forest floor
  const g = fbm(x / 300 + 91, z / 300 + 47);
  return [62 + g * 52, 138 + g * 44, 56 + g * 30];           // meadow greens
}

export function buildTerrain() {
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = -WORLD.extent + i * WORLD.cell;
      const z = -WORLD.extent + j * WORLD.cell;
      terrainGrid.heights[gridIndex(i, j)] = islandHeight(x, z);
    }
  }
  const sun = WORLD.sunDirection;
  for (let j = 0; j < N - 1; j++) {
    for (let i = 0; i < N - 1; i++) {
      const cx = -WORLD.extent + (i + 0.5) * WORLD.cell;
      const cz = -WORLD.extent + (j + 0.5) * WORLD.cell;
      const h = groundHeight(cx, cz);
      const hx = groundHeight(cx + WORLD.cell, cz) - groundHeight(cx - WORLD.cell, cz);
      const hz = groundHeight(cx, cz + WORLD.cell) - groundHeight(cx, cz - WORLD.cell);
      const slope = Math.hypot(hx, hz) / (2 * WORLD.cell);
      const normal = normalize3([-hx / (2 * WORLD.cell), 1, -hz / (2 * WORLD.cell)]);
      const lit = 0.74 + 0.34 * Math.max(0, normal[0] * sun[0] + normal[1] * sun[1] + normal[2] * sun[2]);
      const base = terrainPaint(cx, cz, h, slope);
      const jitter = 0.965 + hash2(i * 3.7, j * 5.1) * 0.07;
      terrainGrid.quadColors.push([
        Math.min(255, base[0] * lit * jitter),
        Math.min(255, base[1] * lit * jitter),
        Math.min(255, base[2] * lit * jitter),
      ]);
    }
  }
}

// ---- Scattered life: trees, houses, boats, clouds (seeded, stable) ----
function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export const scenery = { trees: [], houses: [], boats: [], clouds: [], lamps: [] };

export function buildScenery() {
  const rnd = seededRandom(20261219);
  const rw = WORLD.runway;
  for (let tries = 0; tries < 14000 && scenery.trees.length < 1650; tries++) {
    const x = (rnd() * 2 - 1) * 3300, z = (rnd() * 2 - 1) * 3300;
    const h = groundHeight(x, z);
    if (h < 7 || h > 265) continue;
    if (Math.abs(x - rw.centerX) < 260 && Math.abs(z - rw.centerZ) < rw.length / 2 + 220) continue;
    if (Math.hypot(x - WORLD.townCenter.x, z - WORLD.townCenter.z) < 330) continue;
    if (distanceToRiver(x, z) < 70) continue;
    const forest = fbm(x / 480 + 53, z / 480 + 29);
    if (forest < 0.34 && rnd() > 0.3) continue;
    scenery.trees.push({ x, z, y: h, size: 10 + rnd() * 11, hue: rnd() });
  }
  // Harbour town: pastel houses along two streets, roofs in terracotta and slate.
  const roofColors = [[186, 92, 66], [96, 110, 128], [172, 76, 58], [120, 96, 80]];
  const wallColors = [[242, 234, 214], [238, 220, 196], [226, 232, 238], [244, 226, 206], [232, 214, 222]];
  for (let k = 0; k < 46; k++) {
    const street = k % 2;
    const along = (rnd() - 0.5) * 620;
    const side = (rnd() > 0.5 ? 1 : -1) * (34 + rnd() * 130);
    const x = WORLD.townCenter.x + (street ? along : side);
    const z = WORLD.townCenter.z + (street ? side : along);
    scenery.houses.push({
      x, z, y: groundHeight(x, z), w: 15 + rnd() * 13, d: 13 + rnd() * 11,
      h: 9 + rnd() * 11, rot: street ? 0 : Math.PI / 2,
      wall: wallColors[Math.floor(rnd() * wallColors.length)],
      roof: roofColors[Math.floor(rnd() * roofColors.length)],
    });
  }
  // Farmhouses dotted through the fields.
  for (let k = 0; k < 14; k++) {
    const x = -700 + rnd() * 2400, z = -350 + rnd() * 2100;
    const h = groundHeight(x, z);
    if (h < 8 || h > 80) continue;
    if (Math.abs(x - rw.centerX) < 320 && Math.abs(z - rw.centerZ) < rw.length / 2 + 200) continue;
    scenery.houses.push({
      x, z, y: h, w: 16 + rnd() * 8, d: 12 + rnd() * 6, h: 8 + rnd() * 4,
      rot: rnd() * Math.PI, wall: [240, 232, 210], roof: [160, 78, 54],
    });
  }
  for (let k = 0; k < 9; k++) {
    const a = rnd() * Math.PI * 2, r = 3500 + rnd() * 900;
    scenery.boats.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, rot: rnd() * Math.PI * 2, hue: rnd() });
  }
  for (let k = 0; k < 44; k++) {
    scenery.clouds.push({
      x: (rnd() * 2 - 1) * 4200, z: (rnd() * 2 - 1) * 4200,
      y: 780 + rnd() * 320, size: 85 + rnd() * 150, puffs: 4 + Math.floor(rnd() * 4), seed: rnd() * 10,
    });
  }
}

// ---- Mission geography: the ring course and the airmail drops ----
export const RING_COURSE = [
  { x: -350, y: 150, z: 60, heading: 0 },
  { x: -950, y: 230, z: -650, heading: -0.7 },
  { x: -1750, y: 420, z: -1250, heading: -1.2 },
  { x: -900, y: 520, z: -2050, heading: 1.1 },
  { x: 350, y: 380, z: -2150, heading: 1.57 },
  { x: 1650, y: 260, z: -1650, heading: 2.2 },
  { x: 2050, y: 190, z: -450, heading: 3.0 },
  { x: 1500, y: 160, z: 750, heading: -2.6 },
  { x: 350, y: 140, z: 1250, heading: -1.57 },
  { x: -350, y: 130, z: 1550, heading: 3.14 },
];
export const RING_RADIUS = 34;

export const DROP_ZONES = [
  { name: 'Harbour Town', x: WORLD.townCenter.x, z: WORLD.townCenter.z },
  { name: 'Lighthouse Point', x: WORLD.lighthouse.x - 90, z: WORLD.lighthouse.z + 130 },
  { name: 'Windmill Farm', x: WORLD.windmill.x + 60, z: WORLD.windmill.z + 190 },
];

// Roads: airfield to town, town to windmill, a coast road north.
export const ROADS = [
  [[-260, 1010], [150, 930], [560, 840], [920, 760], [1180, 700]],
  [[1250, 560], [1330, 240], [1420, -60], [1500, -230]],
  [[-260, 880], [-700, 420], [-980, -160], [-1150, -760]],
];
