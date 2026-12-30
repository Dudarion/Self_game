// Старт (мс), длительность (мс), громкость, ноты MIDI.
const cues = {
  open: [
    [0, 315, .20, 43, 50], [0, 160, .14, 67], [85, 145, .14, 71],
    [170, 140, .15, 74], [255, 155, .16, 79], [340, 165, .16, 78],
    [425, 125, .17, 81], [535, 315, .23, 55, 62, 71, 79, 86],
  ],
  buzz: [[0, 115, .21, 76], [90, 280, .22, 83, 88]],
  correct: [[0, 190, .16, 72], [95, 195, .17, 76], [190, 450, .23, 60, 67, 79, 84]],
  wrong: [[0, 190, .20, 55, 61], [155, 395, .21, 49, 55]],
  finish: [
    [0, 320, .20, 48, 67], [125, 210, .16, 72], [250, 210, .16, 76],
    [375, 370, .21, 53, 69, 77], [625, 370, .21, 55, 71, 79],
    [875, 880, .24, 48, 55, 72, 76, 84],
  ],
};

let context;
let muted = false;
let current;

function unlock() {
  const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Audio || muted) return;
  try {
    if (!context || context.state === 'closed') context = new Audio();
    if (context.state !== 'running') context.resume().catch(() => {});
  } catch {
    // Звук может быть запрещён настройками браузера.
  }
}

function fadeOut() {
  if (!current) return;
  current.gain.setTargetAtTime(0, current.context.currentTime, .005);
  current = null;
}

function play(name) {
  if (muted || !Array.isArray(cues[name])) return;
  unlock();
  if (!context || context.state !== 'running') return;

  fadeOut();
  const bus = context.createGain();
  bus.connect(context.destination);
  current = bus;
  const start = context.currentTime + .01;
  let voices = 0;
  for (const [delay, duration, level, ...notes] of cues[name]) {
    const t = start + delay / 1000;
    const end = t + duration / 1000;
    const peak = level / Math.sqrt(notes.length);
    for (const note of notes) {
      const tone = context.createOscillator();
      tone.type = note < 80 ? 'triangle' : 'sine';
      tone.frequency.value = 440 * 2 ** ((note - 69) / 12);
      const volume = context.createGain();
      volume.gain.setValueAtTime(0, t);
      volume.gain.linearRampToValueAtTime(peak, t + .007);
      volume.gain.exponentialRampToValueAtTime(peak * .45, t + duration / 2000);
      volume.gain.exponentialRampToValueAtTime(.0001, end);
      tone.connect(volume).connect(bus);
      voices++;
      tone.onended = () => {
        if (--voices === 0) {
          bus.disconnect();
          if (current === bus) current = null;
        }
      };
      tone.start(t);
      tone.stop(end);
    }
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
