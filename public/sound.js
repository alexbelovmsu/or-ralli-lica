// Все звуки синтезируются. Во время гонки экран молчит, чтобы колонки не «кричали» в микрофоны.
let ctx;
export const sound = {
  on: true,
  unlock() { ctx ||= new (window.AudioContext || window.webkitAudioContext)(); ctx.resume(); },
  note(freq, at, dur, type = 'square', vol = 0.08) {
    if (!ctx || !this.on) return;
    const t = ctx.currentTime + at;
    const o = new OscillatorNode(ctx, { type, frequency: freq });
    const g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + dur);
  },
  beep(freq, dur) { this.note(freq, 0, dur); },
  fanfare() {
    [[523, 0], [523, 0.14], [523, 0.28], [698, 0.42], [659, 0.7], [698, 0.84], [880, 0.98]]
      .forEach(([f, t]) => { this.note(f, t, 0.35); this.note(f / 2, t, 0.35, 'triangle', 0.12); });
  },
};
