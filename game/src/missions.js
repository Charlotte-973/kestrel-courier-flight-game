// missions.js — three sorties with different goals, plus free flight.
// Each mission knows how to set the plane up, what the next objective is,
// and how the sortie is scored when it ends.

import { WORLD, RING_COURSE, RING_RADIUS, DROP_ZONES, groundHeight } from './world.js';
import { freshPlane, placeAirborne } from './flight-model.js';

export const MISSIONS = [
  {
    id: 'rings',
    name: 'Ring Runner',
    tagline: 'Thread all 10 golden rings around the island, then bring her home.',
    detail: 'Timed course · fuel is generous, pride is not',
    start: 'runway',
  },
  {
    id: 'airmail',
    name: 'Island Airmail',
    tagline: 'Drop parcels on Harbour Town, Lighthouse Point and Windmill Farm.',
    detail: 'Press SPACE low and slow over each target · then land',
    start: 'runway',
  },
  {
    id: 'landing',
    name: 'Last Light Landing',
    tagline: 'You are inbound on fumes. One approach, one touchdown, make it gentle.',
    detail: 'Low fuel · scored on sink rate, centreline and stopping zone',
    start: 'airborne',
  },
  {
    id: 'free',
    name: 'Free Flight',
    tagline: 'No clock, no cargo. Just the island, the sea and a full tank.',
    detail: 'Explore · practise landings · chase the windmill',
    start: 'runway',
  },
];

export function startMission(missionId) {
  const plane = freshPlane();
  const state = {
    id: missionId,
    plane,
    rings: RING_COURSE.map((r) => ({ ...r, radius: RING_RADIUS })),
    activeRing: 0,
    dropZones: DROP_ZONES.map((z) => ({ ...z, done: false })),
    parcels: [],
    parcelsLeft: 3,
    elapsed: 0,
    score: 0,
    message: '',
    messageUntil: 0,
    finished: false,
    result: null,
    landedOnce: false,
    airborneOnce: false,
  };
  if (missionId === 'landing') {
    // South of the field, lined up-ish but high and fast enough to think.
    placeAirborne(plane, WORLD.runway.centerX + 130, 330, WORLD.runway.centerZ + 2350, -0.06, 52);
    plane.fuel = 14;
    state.message = 'Tower: wind calm, runway 36, cleared to land. Fuel is your problem.';
  } else if (missionId === 'rings') {
    state.message = 'Throttle up (SHIFT), rotate at 65 kt, chase the gold ring.';
  } else if (missionId === 'airmail') {
    state.message = 'Three parcels aboard. Follow the light columns, drop with SPACE.';
  } else {
    state.message = 'Full tank, calm morning. The island is yours.';
  }
  state.messageUntil = 7;
  return state;
}

// The point the HUD arrow and objective marker should point at, or null.
export function currentObjective(state) {
  const plane = state.plane;
  if (state.id === 'rings' && state.activeRing < state.rings.length) {
    const ring = state.rings[state.activeRing];
    return { x: ring.x, y: ring.y, z: ring.z, label: `Ring ${state.activeRing + 1} of ${state.rings.length}` };
  }
  if (state.id === 'airmail') {
    const zone = state.dropZones.find((z) => !z.done);
    if (zone) return { x: zone.x, y: groundHeight(zone.x, zone.z) + 60, z: zone.z, label: `Drop: ${zone.name}` };
  }
  if (state.id !== 'free' || plane.damage > 55 || plane.fuel < 16) {
    return {
      x: WORLD.runway.centerX, y: WORLD.runway.elevation + 30,
      z: WORLD.runway.centerZ + 200, label: 'Land on runway 36',
    };
  }
  return null;
}

export function objectiveText(state) {
  const plane = state.plane;
  if (state.finished) return 'Sortie complete';
  if (state.id === 'rings') {
    if (state.activeRing < state.rings.length) {
      return `Fly through ring ${state.activeRing + 1} of ${state.rings.length}`;
    }
    return 'Course clear — land back at Kestrel Field';
  }
  if (state.id === 'airmail') {
    const zone = state.dropZones.find((z) => !z.done);
    if (zone) return `Deliver to ${zone.name} — ${state.parcelsLeft} parcels aboard`;
    return 'All mail delivered — land back at Kestrel Field';
  }
  if (state.id === 'landing') return 'Land gently in the touchdown zone';
  if (plane.fuel < 16) return 'Fuel low — head home to Kestrel Field';
  return 'Free flight over Kestrel Island';
}

/**
 * Per-frame mission logic. `events` are flight-model events; `actions`
 * carries { dropPressed }. Returns toast messages to show the pilot.
 */
export function updateMission(state, dt, events, actions) {
  const toasts = [];
  const plane = state.plane;
  if (state.finished) return toasts;
  state.elapsed += dt;
  if (!plane.onGround) state.airborneOnce = true;

  if (state.id === 'rings' && state.activeRing < state.rings.length && !plane.onGround) {
    const ring = state.rings[state.activeRing];
    const dist = Math.hypot(plane.x - ring.x, plane.y - ring.y, plane.z - ring.z);
    if (dist < ring.radius * 0.92) {
      state.activeRing += 1;
      state.score += 100;
      toasts.push({
        text: state.activeRing >= state.rings.length
          ? 'Final ring! Now land her at Kestrel Field.'
          : `Ring ${state.activeRing} clear — ${state.rings.length - state.activeRing} to go`,
        kind: 'ring',
      });
    }
  }

  if (state.id === 'airmail' && actions.dropPressed && state.parcelsLeft > 0 && !plane.onGround) {
    state.parcelsLeft -= 1;
    state.parcels.push({
      x: plane.x, y: plane.y - 2, z: plane.z,
      vx: Math.sin(plane.heading) * plane.speed * 0.75,
      vz: -Math.cos(plane.heading) * plane.speed * 0.75,
      vy: -2, spin: Math.random() * 3, landed: false,
    });
    toasts.push({ text: 'Parcel away!', kind: 'drop' });
  }
  for (const parcel of state.parcels) {
    if (parcel.landed) continue;
    parcel.vy = Math.max(parcel.vy - 9.81 * dt, -7.5); // parachute descent
    parcel.vx *= 1 - dt * 0.45; parcel.vz *= 1 - dt * 0.45;
    parcel.x += parcel.vx * dt; parcel.z += parcel.vz * dt; parcel.y += parcel.vy * dt;
    parcel.spin += dt * 0.8;
    const gy = groundHeight(parcel.x, parcel.z);
    if (parcel.y <= gy + 1.4) {
      parcel.y = gy + 1.4;
      parcel.landed = true;
      const zone = state.dropZones.find((z) => !z.done
        && Math.hypot(parcel.x - z.x, parcel.z - z.z) < 62);
      if (zone) {
        zone.done = true;
        const accuracy = Math.max(0, 62 - Math.hypot(parcel.x - zone.x, parcel.z - zone.z));
        state.score += 120 + Math.round(accuracy * 2);
        toasts.push({ text: `Delivered to ${zone.name}! +${120 + Math.round(accuracy * 2)}`, kind: 'ring' });
      } else {
        toasts.push({ text: 'That parcel landed in the rough. The goats will read the mail.', kind: 'warn' });
      }
    }
  }

  if (events.includes('touchdown')) {
    state.landedOnce = true;
    const t = plane.lastTouchdown;
    if (t && t.onStrip && plane.speed > 12) {
      toasts.push({
        text: t.sink < 1.6 ? 'Butter. The tower applauds quietly.'
          : t.sink < 3.4 ? 'Firm but fair touchdown.'
          : 'That arrival will be discussed at dinner.',
        kind: 'info',
      });
    }
  }
  if (events.includes('liftoff')) toasts.push({ text: 'Airborne. Kestrel Island below you.', kind: 'info' });

  // Mission endings: stopped on the runway after doing the job, or crashed.
  const stoppedHome = plane.onGround && plane.speed < 2.5 && state.airborneOnce
    && Math.abs(plane.x - WORLD.runway.centerX) < 90
    && Math.abs(plane.z - WORLD.runway.centerZ) < WORLD.runway.length / 2 + 60;
  if (plane.crashed) {
    finishMission(state, false, plane.crashReason);
  } else if (stoppedHome && state.id === 'rings' && state.activeRing >= state.rings.length) {
    finishMission(state, true, 'Every ring threaded and home for tea.');
  } else if (stoppedHome && state.id === 'airmail' && state.dropZones.every((z) => z.done)) {
    finishMission(state, true, 'All three villages have their mail.');
  } else if (stoppedHome && state.id === 'landing') {
    finishMission(state, true, 'Down and stopped. The fumes held.');
  } else if (state.id === 'airmail' && state.parcelsLeft === 0
      && state.parcels.every((p) => p.landed) && state.dropZones.some((z) => !z.done)) {
    finishMission(state, false, 'Out of parcels with mail still undelivered.');
  }
  return toasts;
}

function finishMission(state, success, summary) {
  const plane = state.plane;
  state.finished = true;
  let bonus = 0;
  if (success) {
    bonus += Math.round(plane.fuel * 2);
    bonus += Math.round(Math.max(0, 100 - plane.damage) * 1.5);
    if (state.id === 'rings') bonus += Math.max(0, 600 - Math.round(state.elapsed * 2));
    if (state.id === 'landing' && plane.lastTouchdown) {
      const t = plane.lastTouchdown;
      bonus += Math.round(Math.max(0, 260 - t.sink * 46 - t.offset * 4));
    }
  }
  state.score += bonus;
  const stars = !success ? 0 : state.score > 1150 ? 3 : state.score > 750 ? 2 : 1;
  state.result = { success, summary, bonus, stars, time: state.elapsed };
}

export function formatClock(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
