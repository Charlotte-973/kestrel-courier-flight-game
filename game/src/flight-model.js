// flight-model.js — how the Kestrel flies: throttle, lift, stall, banked turns,
// fuel burn, hard-landing damage and the difference between landing and crashing.
// Deliberately forgiving arcade physics, but throttle and turn discipline matter:
// climb too steep on low power and she stalls; bank hard and she sinks.

import { WORLD, groundHeight } from './world.js';

export const PLANE_LIMITS = {
  stallSpeed: 23,        // m/s, below this the wing gives up
  maxSpeed: 92,          // m/s flat out downhill
  cruiseSpeed: 58,
  ceiling: 1150,
  fuelCapacity: 100,     // percent, burned by throttle
};

export function freshPlane() {
  const rw = WORLD.runway;
  return {
    x: rw.centerX, y: rw.elevation + 2.2, z: rw.centerZ + rw.length / 2 - 90,
    heading: 0, pitch: 0, roll: 0,
    speed: 0, verticalSpeed: 0,
    throttle: 0, fuel: PLANE_LIMITS.fuelCapacity, damage: 0,
    onGround: true, crashed: false, crashReason: '',
    propAngle: 0, airTime: 0, distanceFlown: 0,
    lastTouchdown: null, // { sink, speed, offset } for the landing rating
  };
}

// Put the plane in the air, trimmed and flying, for airborne mission starts.
export function placeAirborne(plane, x, y, z, heading, speed) {
  plane.x = x; plane.y = y; plane.z = z;
  plane.heading = heading; plane.pitch = 0; plane.roll = 0;
  plane.speed = speed; plane.verticalSpeed = 0;
  plane.throttle = 0.62; plane.onGround = false; plane.crashed = false;
  return plane;
}

export function forwardVector(plane) {
  return {
    x: Math.sin(plane.heading) * Math.cos(plane.pitch),
    y: Math.sin(plane.pitch),
    z: -Math.cos(plane.heading) * Math.cos(plane.pitch),
  };
}

// Is this spot the runway strip itself (not the grass beside it)?
export function overRunway(x, z) {
  const rw = WORLD.runway;
  return Math.abs(x - rw.centerX) <= rw.width / 2
      && Math.abs(z - rw.centerZ) <= rw.length / 2;
}
export function runwayAlignment(plane) {
  // 1 = perfectly lined up with the strip, 0 = crossing it sideways.
  return Math.abs(Math.cos(plane.heading));
}

/**
 * Advance the flight model one step.
 * controls: { pitchInput, rollInput, throttleInput, brake } each roughly -1..1.
 * Returns events that happened this step: 'liftoff' | 'touchdown' | 'crash' | 'splash'.
 */
export function stepFlight(plane, controls, dt) {
  const events = [];
  if (plane.crashed) return events;
  const ground = groundHeight(plane.x, plane.z);
  const agl = plane.y - ground;

  // Throttle lever moves at a human pace; Shift/Ctrl or W/S work it.
  plane.throttle = clamp(plane.throttle + controls.throttleInput * dt * 0.55, 0, 1);
  if (plane.fuel <= 0) plane.throttle = 0;
  plane.fuel = Math.max(0, plane.fuel - plane.throttle * dt * 0.34);
  plane.propAngle += dt * (4 + plane.throttle * 46 + plane.speed * 0.12);

  const authority = clamp(plane.speed / 34, 0.12, 1); // controls bite with airflow
  if (!plane.onGround) {
    plane.roll += (controls.rollInput * 1.05 - plane.roll) * Math.min(1, dt * 3.4);
    plane.pitch += controls.pitchInput * dt * 0.62 * authority;
    plane.pitch = clamp(plane.pitch, -0.62, 0.55);
    // Banked wing turns the nose; steep bank bleeds speed and height.
    plane.heading += Math.tan(plane.roll) * 9.81 / Math.max(24, plane.speed) * dt * 1.35;
  } else {
    plane.roll *= Math.max(0, 1 - dt * 6);
    plane.pitch *= Math.max(0, 1 - dt * 4);
    // Nose-wheel steering on the roll-out, gentle at speed.
    plane.heading += controls.rollInput * dt * clamp(plane.speed / 26, 0, 0.5) * 0.55;
    if (plane.speed > 30 && controls.pitchInput > 0.25) {
      plane.pitch = Math.min(0.24, plane.pitch + dt * 0.5);
    }
  }

  // Energy: engine thrust against drag, gravity along the flight path.
  const thrust = plane.throttle * 11.5;
  const drag = 0.00245 * plane.speed * plane.speed + Math.abs(plane.roll) * 2.6;
  const gravityAlongPath = Math.sin(plane.pitch) * 9.81 * (plane.onGround ? 0.25 : 1);
  plane.speed += (thrust - drag - gravityAlongPath) * dt;
  if (plane.onGround && controls.brake) plane.speed -= 13 * dt;
  if (plane.onGround && plane.throttle < 0.05) plane.speed -= 2.2 * dt; // rolling friction
  plane.speed = clamp(plane.speed, 0, PLANE_LIMITS.maxSpeed);

  const stalled = !plane.onGround && plane.speed < PLANE_LIMITS.stallSpeed;
  if (stalled) {
    // The nose drops on its own; only speed brings the wing back.
    plane.pitch = Math.max(-0.5, plane.pitch - dt * 0.85);
    plane.roll += Math.sin(plane.airTime * 7) * dt * 0.35;
  }

  const fwd = forwardVector(plane);
  let climb = fwd.y * plane.speed;
  if (!plane.onGround) {
    // Sink from a slow or steeply banked wing.
    const liftDeficit = clamp((30 - plane.speed) / 30, 0, 1);
    climb -= liftDeficit * liftDeficit * 16;
    climb -= Math.max(0, Math.abs(plane.roll) - 0.55) * 7;
  }
  plane.verticalSpeed += (climb - plane.verticalSpeed) * Math.min(1, dt * 2.6);

  plane.x += fwd.x * plane.speed * dt;
  plane.z += fwd.z * plane.speed * dt;
  plane.y += plane.verticalSpeed * dt;
  plane.distanceFlown += plane.speed * dt;
  if (!plane.onGround) plane.airTime += dt;
  if (plane.y > PLANE_LIMITS.ceiling) { plane.y = PLANE_LIMITS.ceiling; plane.pitch = Math.min(plane.pitch, 0); }

  // Liftoff: fast enough, nose up, wheels leave the strip.
  if (plane.onGround && plane.speed > 31 && plane.pitch > 0.07) {
    plane.onGround = false;
    plane.y = Math.max(plane.y, ground + 2.4);
    events.push('liftoff');
  }

  // Ground contact: landing, bounce, or the end of the sortie.
  const floorY = Math.max(ground, WORLD.seaLevel) + 2.1;
  if (!plane.onGround && plane.y <= floorY) {
    const sink = -plane.verticalSpeed;
    const onStrip = overRunway(plane.x, plane.z);
    const aligned = runwayAlignment(plane) > 0.86;
    plane.lastTouchdown = {
      sink, speed: plane.speed,
      offset: Math.abs(plane.x - WORLD.runway.centerX),
      along: plane.z - WORLD.runway.centerZ, onStrip,
    };
    if (ground < 1.5) {
      crash(plane, 'You ditched in the sea. The Kestrel is a poor boat.');
      events.push('splash');
    } else if (sink > 9.5 || Math.abs(plane.roll) > 0.62) {
      crash(plane, sink > 9.5
        ? 'You arrived at ' + sink.toFixed(0) + ' m/s downward. The gear folded.'
        : 'A wingtip dug in and cartwheeled the Kestrel.');
      events.push('crash');
    } else if (!onStrip && plane.speed > 34) {
      plane.damage += 34;
      crash(plane, 'Rough ground at speed tore the undercarriage away.');
      events.push('crash');
    } else {
      if (sink > 5.2) plane.damage += (sink - 5.2) * 9;      // firm arrival
      if (!aligned && onStrip) plane.damage += 12;            // side-loaded gear
      if (!onStrip) plane.damage += 8;                        // field landing
      plane.y = floorY;
      plane.onGround = true;
      plane.verticalSpeed = 0;
      plane.pitch = Math.min(plane.pitch, 0.03);
      events.push('touchdown');
      if (plane.damage >= 100) {
        crash(plane, 'Too much bent metal. She will not fly again today.');
        events.push('crash');
      }
    }
  }
  if (plane.onGround) {
    plane.y = Math.max(ground, WORLD.seaLevel) + 2.1;
    plane.verticalSpeed = 0;
    if (ground < 1.5 && plane.speed > 6) {
      crash(plane, 'You taxied into the harbour. Bold, but wet.');
      events.push('splash');
    }
  }
  plane.stalled = stalled;
  plane.agl = Math.max(0, plane.y - ground);
  return events;
}

function crash(plane, reason) {
  plane.crashed = true;
  plane.crashReason = reason;
  plane.damage = Math.min(100, plane.damage + 55);
  plane.throttle = 0;
  plane.speed = Math.min(plane.speed, 6);
}

export function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
export function headingDegrees(plane) {
  const deg = plane.heading * 180 / Math.PI;
  return ((deg % 360) + 360) % 360;
}
