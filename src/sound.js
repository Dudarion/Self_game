// Все инструменты синтезируются на месте. В партитуре время в мс, ноты в MIDI.
const duration = { open: 850, buzz: 900, correct: 930, wrong: 710, finish: 2590 };
const hz = note => 440 * 2 ** ((note - 69) / 12);
let context, master, brass, noise, current;
let muted = false;

function prepare(ctx) {
  // Общая сцена с короткой стереореверберацией и мягким ограничителем пиков.
  const limiter = ctx.createWaveShaper();
  limiter.curve = Float32Array.from({ length: 2049 }, (_, i) => .93 * Math.tanh((i - 1024) / 430));
  limiter.connect(ctx.destination);
  master = ctx.createGain();
  master.gain.value = .52;
  master.connect(limiter);

  const room = ctx.createConvolver();
  const impulse = ctx.createBuffer(2, Math.floor(ctx.sampleRate * .29), ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = Math.floor(ctx.sampleRate * .017); i < data.length; i++) {
      data[i] = (2 * Math.random() - 1) * (1 - i / data.length) ** 3;
    }
  }
  room.buffer = impulse;
  const wet = ctx.createGain();
  wet.gain.value = .25;
  master.connect(room).connect(wet).connect(limiter);

  const harmonics = new Float32Array([0, 1, .84, .71, .58, .50, .39, .32, .25, .16, .12, .09, .07, .04]);
  brass = ctx.createPeriodicWave(new Float32Array(harmonics.length), harmonics);
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = 2 * Math.random() - 1;
}

function unlock() {
  const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Audio || muted) return;
  try {
    if (!context || context.state === 'closed') {
      const ctx = new Audio();
      prepare(ctx);
      context = ctx;
    }
    if (context.state !== 'running') context.resume().catch(() => {});
  } catch {
    // Звук может быть запрещён настройками браузера.
  }
}

function fadeOut() {
  if (!current) return;
  const { bus, start } = current;
  const now = bus.context.currentTime;
  if (now < start) bus.disconnect();
  else bus.gain.setTargetAtTime(0, now, .005);
  current = null;
}

function play(name) {
  if (muted || !Object.hasOwn(duration, name)) return;
  unlock();
  const ctx = context;
  if (!ctx || ctx.state !== 'running') return;
  fadeOut();
  const bus = ctx.createGain();
  bus.connect(master);
  const start = ctx.currentTime + .008;
  current = { bus, start };

  // Одна шумовая дорожка на все удары и тарелки. По её концу освобождаем микс.
  const hiss = ctx.createBufferSource();
  hiss.buffer = noise;
  hiss.loop = true;
  hiss.start(start);
  hiss.stop(start + duration[name] / 1000);
  hiss.onended = () => {
    bus.disconnect();
    if (current?.bus === bus) current = null;
  };

  function envelope(dest, t, length, peak, attack, hold, sustain) {
    const node = ctx.createGain();
    node.gain.value = 0;
    node.gain.setValueAtTime(0, t);
    node.gain.linearRampToValueAtTime(peak, t + attack);
    node.gain.exponentialRampToValueAtTime(peak * sustain, t + length * hold);
    node.gain.exponentialRampToValueAtTime(.00001, t + length);
    node.connect(dest);
    return node;
  }

  function tone(dest, t, length, frequency, wave, from = 1, to = 1) {
    const osc = ctx.createOscillator();
    if (wave === brass) osc.setPeriodicWave(brass);
    else osc.type = wave;
    osc.frequency.setValueAtTime(frequency * from, t);
    osc.frequency.exponentialRampToValueAtTime(frequency, t + Math.min(.032, length / 3));
    osc.frequency.exponentialRampToValueAtTime(frequency * to, t + length);
    osc.connect(dest);
    osc.start(t);
    osc.stop(t + length);
  }

  function cymbal(ms, length, level, cutoff = 4800) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = cutoff;
    hiss.connect(filter).connect(envelope(bus, start + ms / 1000, length / 1000, level, .002, .48, .13));
  }

  // Бас и кожа литавры с быстрым спадом высоты после удара.
  function drum(ms, root, level) {
    const t = start + ms / 1000;
    tone(envelope(bus, t, .185, level * .26, .003, .42, .24), t, .185, hz(root), 'sine', 2.1, .96);
    tone(envelope(bus, t, .11, level * .12, .002, .32, .22), t, .11, hz(root) * 1.53, 'sine', 1.45);
    cymbal(ms, 70, .075 * level, 1750);
  }

  // Две секции медных с небольшим расхождением строя и яркой атакой.
  function hit(ms, length, root, notes, level = 1, bend = 1) {
    const t = start + ms / 1000;
    const d = length / 1000;
    drum(ms, root, level);
    tone(envelope(bus, t, d, .23 * level, .009, .72, .64), t, d, hz(root), 'triangle', 1.02, bend);
    const filter = ctx.createBiquadFilter();
    filter.frequency.setValueAtTime(740, t);
    filter.frequency.exponentialRampToValueAtTime(4300, t + .025);
    filter.frequency.exponentialRampToValueAtTime(1200, t + d);
    filter.connect(envelope(bus, t, d, .26 * level / Math.sqrt(notes.length), .015, .70, .65));
    for (const side of [-1, 1]) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = side * .42;
      pan.connect(filter);
      for (const note of notes) {
        tone(pan, t, d, hz(note) * (1 + side * .004), brass, .97 + side * .009, bend);
      }
    }
  }

  // У металлического звонка обертоны не кратны основному тону.
  function bell(ms, note, level, length) {
    const t = start + ms / 1000;
    cymbal(ms, 55, .16 * level);
    for (const [ratio, volume, decay] of [
      [.5, .12, .56], [1, .26, 1], [1.004, .14, .87], [2.41, .12, .63],
      [3.18, .07, .45], [4.12, .05, .28], [5.43, .03, .17],
    ]) {
      const d = length / 1000 * decay;
      tone(envelope(bus, t, d, volume * level, .002, .64, .09), t, d, hz(note) * ratio, 'sine');
    }
  }

  switch (name) {
    case 'open':
      hit(0, 178, 38, [57, 62, 65]);
      hit(210, 105, 41, [60, 65, 69], .78);
      hit(317, 103, 43, [62, 67, 70], .86);
      hit(430, 365, 45, [64, 67, 73, 76], 1.08);
      cymbal(430, 420, .18);
      break;
    case 'buzz':
      bell(0, 78, 1, 900);
      break;
    case 'correct':
      hit(0, 168, 45, [64, 69, 73], .84);
      hit(190, 555, 38, [62, 69, 74, 78]);
      bell(190, 86, .51, 740);
      cymbal(190, 505, .13);
      break;
    case 'wrong':
      hit(0, 206, 39, [51, 57, 63], .94, .94);
      hit(221, 467, 34, [46, 52, 58], 1.04, .81);
      break;
    case 'finish':
      hit(0, 194, 38, [57, 62, 66]);
      hit(225, 102, 42, [62, 66, 69], .79);
      hit(338, 106, 45, [66, 69, 74], .85);
      hit(450, 377, 43, [67, 71, 74, 79]);
      cymbal(450, 455, .16);
      hit(900, 188, 45, [64, 69, 74, 76]);
      hit(1125, 194, 45, [64, 69, 73, 81]);
      drum(1350, 45, .72);
      drum(1425, 45, .82);
      hit(1500, 1010, 38, [62, 69, 74, 78, 86], 1.12);
      cymbal(1500, 1090, .23);
      bell(1500, 86, .48, 1050);
  }
}

export const sound = {
  unlock,
  play,
  setMuted(value) {
    muted = Boolean(value);
    if (muted) fadeOut();
    else unlock();
  },
};
