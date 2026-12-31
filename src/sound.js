// Ведущий загружает сигналы в лобби. Пульты не запрашивают MP3.
const names = ['open', 'buzz', 'correct', 'wrong', 'no_answer', 'finish'];
const clips = new Map();
let context, current;
let generation = 0;
let muted = false;

function load(name) {
  if (!clips.has(name)) {
    const url = new URL(`../assets/sounds/${name}.mp3`, import.meta.url);
    const clip = fetch(url, { cache: 'no-cache' })
      .then(response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.arrayBuffer();
      })
      .then(data => context.decodeAudioData(data))
      .catch(error => {
        // Отсутствие одного файла не должно мешать игре и другим сигналам.
        clips.delete(name);
        console.warn(`Не удалось загрузить ${name}.mp3`, error);
        return null;
      });
    clips.set(name, clip);
  }
  return clips.get(name);
}

function unlock() {
  const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Audio) return;
  try {
    context ??= new Audio();
    if (!muted && context.state !== 'running') context.resume().catch(() => {});
    for (const name of names) load(name);
  } catch { /* Браузер может запретить звук. */ }
}

function stop() {
  // Отменяем и тот сигнал, который браузер ещё загружает.
  generation++;
  if (!current) return;
  const now = context.currentTime;
  current.volume.setTargetAtTime(0, now, .005);
  current.source.stop(now + .03);
  current = null;
}

async function play(name) {
  if (muted || !context || !names.includes(name)) return;
  stop();
  const ticket = generation;
  try {
    if (context.state !== 'running') await context.resume();
    const buffer = await load(name);
    if (!buffer || ticket !== generation) return;
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.connect(gain).connect(context.destination);
    source.onended = () => {
      gain.disconnect();
      if (current?.source === source) current = null;
    };
    source.start();
    current = { source, volume: gain.gain };
  } catch (error) {
    console.warn(`Не удалось воспроизвести ${name}.mp3`, error);
  }
}

export const sound = {
  unlock, play, stop,
  setMuted(value) {
    muted = Boolean(value);
    if (muted) stop();
    else if (context) unlock();
  },
};
