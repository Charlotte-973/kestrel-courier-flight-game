// audio.js — every sound is synthesised live: the little engine's putter,
// wind over the canopy, ring chimes, parcel thumps and the success jingle.
// Nothing loads, nothing streams; the AudioContext wakes on first input.

export function createAudio() {
  let ctx = null;
  let engineOsc = null, engineGain = null, engineFilter = null;
  let windSource = null, windGain = null, windFilter = null;
  let muted = false;

  function ensureStarted() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();

    // Engine: two detuned saws through a lowpass, pitch follows throttle.
    engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineOsc = ctx.createOscillator();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.value = 52;
    const sub = ctx.createOscillator();
    sub.type = 'square';
    sub.frequency.value = 26;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.55;
    engineOsc.connect(engineFilter);
    sub.connect(subGain); subGain.connect(engineFilter);
    engineFilter.connect(engineGain); engineGain.connect(ctx.destination);
    engineOsc.start(); sub.start();
    engineOsc._sub = sub;

    // Wind: looped noise, brighter and louder with airspeed.
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    windSource = ctx.createBufferSource();
    windSource.buffer = buffer; windSource.loop = true;
    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 700;
    windFilter.Q.value = 0.6;
    windGain = ctx.createGain();
    windGain.gain.value = 0;
    windSource.connect(windFilter); windFilter.connect(windGain); windGain.connect(ctx.destination);
    windSource.start();
  }

  // Called every frame with the plane's state.
  function updateEngine(throttle, speed, flying) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const rpm = 46 + throttle * 88 + speed * 0.22;
    engineOsc.frequency.setTargetAtTime(rpm, t, 0.08);
    engineOsc._sub.frequency.setTargetAtTime(rpm / 2, t, 0.08);
    engineFilter.frequency.setTargetAtTime(320 + throttle * 900, t, 0.1);
    engineGain.gain.setTargetAtTime(muted || !flying ? 0 : 0.028 + throttle * 0.075, t, 0.12);
    windFilter.frequency.setTargetAtTime(420 + speed * 17, t, 0.15);
    windGain.gain.setTargetAtTime(muted || !flying ? 0 : Math.min(0.11, speed / 620), t, 0.2);
  }

  function tone(freq, start, duration, type = 'sine', volume = 0.16) {
    if (!ctx || muted) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    const t = ctx.currentTime + start;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(volume, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t); osc.stop(t + duration + 0.05);
  }

  function noiseBurst(duration, volume, filterFreq) {
    if (!ctx || muted) return;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * duration, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = filterFreq;
    const gain = ctx.createGain(); gain.gain.value = volume;
    source.connect(filter); filter.connect(gain); gain.connect(ctx.destination);
    source.start();
  }

  return {
    ensureStarted,
    updateEngine,
    toggleMute() { muted = !muted; return muted; },
    get muted() { return muted; },
    ringChime() { tone(880, 0, 0.5); tone(1318, 0.09, 0.65); tone(1760, 0.18, 0.5, 'sine', 0.09); },
    dropWhistle() { if (ctx && !muted) { const o = ctx.createOscillator(); const g = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(1400, ctx.currentTime); o.frequency.exponentialRampToValueAtTime(520, ctx.currentTime + 0.8); g.gain.setValueAtTime(0.05, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.85); o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.9); } },
    touchdownThump(firmness) { noiseBurst(0.22, 0.12 + firmness * 0.2, 300); tone(68, 0, 0.3, 'sine', 0.2); },
    crashBang() { noiseBurst(0.9, 0.5, 900); tone(44, 0, 1.1, 'sine', 0.4); },
    stallHorn(on) { if (on) tone(392, 0, 0.16, 'square', 0.045); },
    successJingle() { [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.14, 0.55, 'triangle', 0.17)); },
    click() { tone(660, 0, 0.07, 'triangle', 0.08); },
  };
}
