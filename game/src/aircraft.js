// aircraft.js — the Kestrel herself: a high-wing island mail plane built from
// shaded polygons (fuselage rings, glass canopy, strut-braced wing, tail,
// fixed gear, spinning prop, nav lights). Local axes: x right, y up,
// z toward the tail, nose at negative z. Units are metres.

const CREAM = [246, 238, 220];
const ORANGE = [224, 102, 44];
const TEAL = [28, 110, 118];
const GLASS = [150, 205, 228];
const DARK = [52, 56, 62];

// Orientation basis for a plane with heading / pitch / roll.
export function planeBasis(plane) {
  const sh = Math.sin(plane.heading), ch = Math.cos(plane.heading);
  const sp = Math.sin(plane.pitch), cp = Math.cos(plane.pitch);
  const fwd = [sh * cp, sp, -ch * cp];
  const rightFlat = [ch, 0, sh];
  const up0 = [
    rightFlat[1] * fwd[2] - rightFlat[2] * fwd[1],
    rightFlat[2] * fwd[0] - rightFlat[0] * fwd[2],
    rightFlat[0] * fwd[1] - rightFlat[1] * fwd[0],
  ];
  const cr = Math.cos(plane.roll), sr = Math.sin(plane.roll);
  const right = rightFlat.map((v, i) => v * cr - up0[i] * sr);
  const up = up0.map((v, i) => v * cr + rightFlat[i] * sr);
  return { fwd, right, up };
}

export function localToWorld(plane, basis, lx, ly, lz) {
  return [
    plane.x + basis.right[0] * lx + basis.up[0] * ly - basis.fwd[0] * lz,
    plane.y + basis.right[1] * lx + basis.up[1] * ly - basis.fwd[1] * lz,
    plane.z + basis.right[2] * lx + basis.up[2] * ly - basis.fwd[2] * lz,
  ];
}

// Fuselage cross-sections from spinner to tail cone: [z, halfWidth, halfHeight, centreY]
const SECTIONS = [
  [-3.55, 0.18, 0.20, 0.05],
  [-3.35, 0.52, 0.55, 0.05],
  [-2.75, 0.62, 0.68, 0.08],
  [-1.85, 0.66, 0.78, 0.14],
  [-0.70, 0.68, 0.82, 0.16],
  [0.55, 0.62, 0.74, 0.18],
  [1.70, 0.46, 0.56, 0.24],
  [2.70, 0.28, 0.40, 0.34],
  [3.55, 0.10, 0.20, 0.44],
];
const RING_POINTS = 10;

function sectionRing(section) {
  const [z, hw, hh, cy] = section;
  const pts = [];
  for (let k = 0; k < RING_POINTS; k++) {
    const a = (k / RING_POINTS) * Math.PI * 2;
    pts.push([Math.cos(a) * hw, cy + Math.sin(a) * hh, z]);
  }
  return pts;
}

/**
 * Emit every polygon of the aircraft through `push(worldPoints, baseColor, options)`.
 * The renderer shades, fogs, clips and depth-sorts them with the terrain.
 */
export function emitAircraftPolygons(plane, push, timeSeconds) {
  const basis = planeBasis(plane);
  const W = (lx, ly, lz) => localToWorld(plane, basis, lx, ly, lz);
  const quad = (a, b, c, d, color, opts) => push([W(...a), W(...b), W(...c), W(...d)], color, opts);
  const tri = (a, b, c, color, opts) => push([W(...a), W(...b), W(...c)], color, opts);

  // Fuselage skin, with the orange cheatline band along the cabin.
  const rings = SECTIONS.map(sectionRing);
  for (let s = 0; s < rings.length - 1; s++) {
    for (let k = 0; k < RING_POINTS; k++) {
      const k2 = (k + 1) % RING_POINTS;
      const midY = (rings[s][k][1] + rings[s][k2][1]) / 2;
      let color = CREAM;
      if (s === 0) color = ORANGE;                                   // cowling face
      else if (midY > -0.16 && midY < 0.14 && s >= 2 && s <= 5) color = ORANGE; // cheatline
      else if (midY <= -0.42) color = TEAL;                          // belly
      quad(rings[s][k], rings[s][k2], rings[s + 1][k2], rings[s + 1][k], color);
    }
  }

  // Glass canopy over the cabin, with a bright sky glint stripe.
  const canopy = [
    [-2.15, 0.52], [-1.55, 0.94], [-0.55, 1.0], [0.35, 0.86], [0.85, 0.55],
  ];
  for (const side of [-1, 1]) {
    for (let i = 0; i < canopy.length - 1; i++) {
      const [z0, y0] = canopy[i], [z1, y1] = canopy[i + 1];
      quad([side * 0.58, 0.34, z0], [side * 0.30, y0, z0], [side * 0.30, y1, z1], [side * 0.58, 0.34, z1], GLASS, { gloss: true });
    }
  }
  for (let i = 0; i < canopy.length - 1; i++) {
    const [z0, y0] = canopy[i], [z1, y1] = canopy[i + 1];
    quad([-0.30, y0, z0], [0.30, y0, z0], [0.30, y1, z1], [-0.30, y1, z1], GLASS, { gloss: true });
  }
  // Windscreen posts.
  quad([-0.34, 0.36, -2.18], [-0.30, 0.96, -1.58], [-0.24, 0.96, -1.58], [-0.28, 0.36, -2.18], DARK);
  quad([0.28, 0.36, -2.18], [0.24, 0.96, -1.58], [0.30, 0.96, -1.58], [0.34, 0.36, -2.18], DARK);

  // High wing with slight dihedral, orange tips and teal underside.
  const wingY = 1.02, halfSpan = 5.6, leadZ = -1.55, trailZ = 0.15;
  for (const side of [-1, 1]) {
    const tipY = wingY + 0.42;
    const rootLead = [side * 0.2, wingY, leadZ], rootTrail = [side * 0.2, wingY - 0.06, trailZ];
    const tipLead = [side * halfSpan, tipY, leadZ + 0.35], tipTrail = [side * halfSpan, tipY - 0.05, trailZ - 0.1];
    const midX = side * (halfSpan - 1.15), midY = wingY + 0.33;
    quad(rootLead, [midX, midY, leadZ + 0.28], [midX, midY - 0.05, trailZ - 0.07], rootTrail, CREAM);
    quad([midX, midY, leadZ + 0.28], tipLead, tipTrail, [midX, midY - 0.05, trailZ - 0.07], ORANGE);
    quad(rootTrail, [midX, midY - 0.14, trailZ - 0.07], [midX, midY - 0.05, leadZ + 0.28], [side * 0.2, wingY - 0.16, leadZ], TEAL);
    quad(tipLead, [tipLead[0], tipLead[1] - 0.11, tipLead[2]], [tipTrail[0], tipTrail[1] - 0.11, tipTrail[2]], tipTrail, ORANGE);
    // Lift struts from the lower longeron to mid-wing.
    quad([side * 0.55, -0.45, -1.15], [side * 2.5, wingY + 0.14, -1.2], [side * 2.5, wingY + 0.14, -0.95], [side * 0.55, -0.45, -0.9], DARK);
    quad([side * 0.55, -0.45, -0.15], [side * 2.5, wingY + 0.14, -0.35], [side * 2.5, wingY + 0.14, -0.12], [side * 0.55, -0.45, 0.08], DARK);
  }

  // Tail feathers: tailplane, orange fin with a cream kestrel chevron.
  for (const side of [-1, 1]) {
    quad([side * 0.08, 0.52, 2.75], [side * 1.85, 0.62, 3.0], [side * 1.85, 0.60, 3.72], [side * 0.08, 0.50, 3.78], side < 0 ? CREAM : ORANGE);
  }
  quad([-0.07, 0.55, 2.45], [-0.07, 1.78, 3.05], [-0.07, 1.72, 3.78], [-0.07, 0.55, 3.82], ORANGE);
  quad([0.07, 0.55, 3.82], [0.07, 1.72, 3.78], [0.07, 1.78, 3.05], [0.07, 0.55, 2.45], ORANGE);
  quad([-0.09, 1.05, 3.15], [-0.09, 1.52, 3.42], [-0.09, 1.05, 3.68], [-0.09, 0.88, 3.42], CREAM);
  quad([0.09, 0.88, 3.42], [0.09, 1.05, 3.68], [0.09, 1.52, 3.42], [0.09, 1.05, 3.15], CREAM);

  // Fixed gear: legs, fairings and wheels that read at a glance.
  for (const side of [-1, 1]) {
    quad([side * 0.42, -0.55, -1.25], [side * 0.95, -1.72, -1.18], [side * 0.95, -1.72, -0.92], [side * 0.42, -0.55, -0.95], DARK);
    const wx = side * 1.02, wy = -1.86, wz = -1.05, r = 0.34;
    const wheelPts = [];
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      wheelPts.push(W(wx + side * 0.13, wy + Math.sin(a) * r, wz + Math.cos(a) * r));
    }
    push(wheelPts, [34, 34, 38]);
    const hubPts = [];
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      hubPts.push(W(wx + side * 0.15, wy + Math.sin(a) * 0.15, wz + Math.cos(a) * 0.15));
    }
    push(hubPts, [190, 194, 198]);
  }
  quad([-0.05, -0.1, 3.35], [0.05, -0.1, 3.35], [0.05, -0.62, 3.55], [-0.05, -0.62, 3.55], DARK); // tailwheel leg

  // Propeller: blurred disc plus two blades frozen at the spin angle.
  const propZ = -3.72, propR = 1.28;
  const disc = [];
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    disc.push(W(Math.cos(a) * propR, 0.05 + Math.sin(a) * propR, propZ));
  }
  push(disc, [40, 42, 48], { alpha: plane.throttle > 0.04 || plane.speed > 8 ? 0.20 : 0.0 });
  const pa = plane.propAngle;
  for (const flip of [0, Math.PI]) {
    const a = pa + flip;
    const dx = Math.cos(a), dy = Math.sin(a);
    const px = -dy * 0.09, py = dx * 0.09;
    quad(
      [dx * 0.16 + px, 0.05 + dy * 0.16 + py, propZ - 0.03],
      [dx * propR + px * 0.5, 0.05 + dy * propR + py * 0.5, propZ - 0.03],
      [dx * propR - px * 0.5, 0.05 + dy * propR - py * 0.5, propZ - 0.03],
      [dx * 0.16 - px, 0.05 + dy * 0.16 - py, propZ - 0.03],
      [46, 38, 34], { alpha: 0.88 },
    );
    tri(
      [dx * (propR - 0.22) + px * 0.55, 0.05 + dy * (propR - 0.22) + py * 0.55, propZ - 0.045],
      [dx * propR, 0.05 + dy * propR, propZ - 0.045],
      [dx * (propR - 0.22) - px * 0.55, 0.05 + dy * (propR - 0.22) - py * 0.55, propZ - 0.045],
      [246, 196, 64], { alpha: 0.9 },
    );
  }
  // Spinner cone.
  tri([-0.2, -0.12, -3.55], [0.2, -0.12, -3.55], [0, 0.05, -4.05], ORANGE);
  tri([0.2, -0.12, -3.55], [0.2, 0.24, -3.55], [0, 0.05, -4.05], ORANGE);
  tri([0.2, 0.24, -3.55], [-0.2, 0.24, -3.55], [0, 0.05, -4.05], ORANGE);
  tri([-0.2, 0.24, -3.55], [-0.2, -0.12, -3.55], [0, 0.05, -4.05], ORANGE);

  // Nav lights and a strobe: the instruments-lit, flown-at-night details.
  const strobe = (timeSeconds % 1.1) < 0.07;
  push([W(-halfSpan, wingY + 0.42, -0.75)], [255, 64, 48], { glow: 7 });
  push([W(halfSpan, wingY + 0.42, -0.75)], [64, 255, 120], { glow: 7 });
  push([W(0, 0.5, 3.86)], [255, 250, 230], { glow: strobe ? 16 : 5 });
  push([W(0, 1.82, 3.4)], [255, 70, 50], { glow: 6 + 4 * Math.sin(timeSeconds * 4) });
}
