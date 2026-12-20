// input.js — keyboard and mouse for the pilot: arrows/WASD fly, Shift/Ctrl
// work the throttle, the mouse can steer, Space drops the mail.

export function createInput(canvas) {
  const keys = new Set();
  const pressed = new Set(); // edge-triggered, cleared each frame by the game
  const mouse = { x: 0.5, y: 0.5, down: false, steer: false };

  window.addEventListener('keydown', (event) => {
    const code = event.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      event.preventDefault();
    }
    if (!keys.has(code)) pressed.add(code);
    keys.add(code);
  });
  window.addEventListener('keyup', (event) => keys.delete(event.code));
  window.addEventListener('blur', () => { keys.clear(); mouse.down = false; });

  canvas.addEventListener('mousemove', (event) => {
    mouse.x = event.clientX / window.innerWidth;
    mouse.y = event.clientY / window.innerHeight;
  });
  canvas.addEventListener('mousedown', (event) => {
    mouse.down = true;
    mouse.x = event.clientX / window.innerWidth;
    mouse.y = event.clientY / window.innerHeight;
    pressed.add('MouseDown');
  });
  window.addEventListener('mouseup', () => { mouse.down = false; });
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    pressed.add(event.deltaY < 0 ? 'WheelUp' : 'WheelDown');
  }, { passive: false });

  const held = (...codes) => codes.some((c) => keys.has(c));

  // Continuous flight controls for this frame.
  function flightControls() {
    let pitchInput = 0, rollInput = 0, throttleInput = 0;
    if (held('ArrowUp', 'KeyW')) pitchInput += 1;    // pull back, nose up
    if (held('ArrowDown', 'KeyS')) pitchInput -= 1;
    if (held('ArrowLeft', 'KeyA')) rollInput -= 1;
    if (held('ArrowRight', 'KeyD')) rollInput += 1;
    if (held('ShiftLeft', 'ShiftRight', 'KeyR')) throttleInput += 1;
    if (held('ControlLeft', 'ControlRight', 'KeyF')) throttleInput -= 1;
    if (pressed.has('WheelUp')) throttleInput += 2.4;
    if (pressed.has('WheelDown')) throttleInput -= 2.4;

    // Hold the mouse button and steer toward the cursor like a yoke.
    if (mouse.down && mouse.steer) {
      rollInput += (mouse.x - 0.5) * 2.6;
      pitchInput += (0.5 - mouse.y) * 2.2;
    }
    return {
      pitchInput: clampInput(pitchInput),
      rollInput: clampInput(rollInput),
      throttleInput: clampInput(throttleInput, 2.6),
      brake: held('KeyB', 'Space') && false, // Space is the mail drop; B brakes
      brakeKey: held('KeyB'),
      dropPressed: pressed.has('Space'),
    };
  }

  return {
    keys, pressed, mouse, flightControls,
    wasPressed: (code) => pressed.has(code),
    endFrame: () => pressed.clear(),
  };
}

function clampInput(v, limit = 1) {
  return Math.max(-limit, Math.min(limit, v));
}
