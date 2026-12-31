import { Game, cleanName } from './game.js?v=7';
import { createServer, joinServer, makeId, warmConnection } from './network.js?v=4';
import { connectionInfo } from './connection-info.js';
import { sound } from './sound.js?v=6';
import * as view from './views.js?v=8';

const root = document.querySelector('#app');
const networkButton = document.createElement('button');
networkButton.id = 'network-status';
networkButton.dataset.action = 'network';
networkButton.setAttribute('aria-haspopup', 'dialog');
networkButton.title = 'Как проверить IP и подключение';
const info = connectionInfo(networkButton);
const dialog = document.querySelector('#dialog');
const toast = document.querySelector('#toast');
const fileInput = document.querySelector('#file');
const room = new URLSearchParams(location.search).get('room');
const form = { name: '', code: /^\d{6}$/.test(room) ? room : '', muted: false };
let game, server, client, player, lobby, opening, toastTimer, screenLock;
let updateArena, fitFrame;
let disconnected = false;

function stored(key, value) {
  try {
    if (value !== undefined) sessionStorage.setItem(key, value);
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
form.name = stored('name') || '';
form.muted = stored('muted') === 'true';
if (form.muted) sound.setMuted(true);

function render() {
  if (game && lobby && !['lobby', 'final'].includes(game.phase)) {
    if (!updateArena) {
      root.className = 'playing';
      updateArena = view.createArena(root, game);
      root.append(networkButton);
    }
    if (updateArena({ ...lobby, muted: form.muted })) scheduleFit();
    return;
  }
  updateArena = null;
  if (game && lobby) {
    const focusedPack = document.activeElement?.dataset.pack;
    root.className = 'host';
    root.innerHTML = view.host(game, { ...lobby, muted: form.muted });
    if (focusedPack) root.querySelectorAll('.pack')[Number(focusedPack) - 1]?.focus({ preventScroll: true });
  } else if (player) {
    root.className = 'controller';
    view.renderRemote(root, player, disconnected);
  } else {
    root.className = 'home';
    root.innerHTML = view.home(form);
  }
  if (networkButton.parentNode !== root) root.append(networkButton);
}

function scheduleFit() {
  if (updateArena && !fitFrame) fitFrame = requestAnimationFrame(fitText);
}

// Размеры чисел задаёт CSS. Для длинного текста читаем размеры всей
// группы до изменения стилей, чтобы не пересчитывать макет для каждой ячейки.
function fitText() {
  fitFrame = null;
  const elements = [...root.querySelectorAll('.board:not([hidden]) .category span, .prompt')];
  for (const el of elements) el.style.fontSize = '';
  const overflows = el => el.classList.contains('prompt')
    ? el.scrollHeight > el.clientHeight + 1
    : el.scrollHeight > el.parentElement.clientHeight - 6 || el.scrollWidth > el.parentElement.clientWidth - 8;
  const targets = elements.filter(overflows).map(el => ({
    el, min: el.classList.contains('prompt') ? 12 : 8, max: Math.ceil(parseFloat(getComputedStyle(el).fontSize)),
  }));
  let pending = targets;
  while (pending.length) {
    for (const item of pending) {
      item.size = Math.floor((item.min + item.max) / 2);
      item.el.style.fontSize = item.size + 'px';
    }
    for (const item of pending) {
      if (overflows(item.el)) item.max = item.size;
      else item.min = item.size;
    }
    pending = pending.filter(item => item.max - item.min > 1);
  }
  for (const item of targets) item.el.style.fontSize = item.min + 'px';
}

async function stayAwake() {
  if (document.hidden || !(game || player) || screenLock || !navigator.wakeLock) return;
  try {
    screenLock = await navigator.wakeLock.request('screen');
    screenLock.addEventListener('release', () => { screenLock = null; });
  } catch { /* В режиме энергосбережения блокировка может быть недоступна. */ }
}

function notify(text) {
  toast.textContent = text;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3000);
}

function show(markup) {
  dialog.innerHTML = markup;
  dialog.showModal();
}

function confirmAction(title, text, action, label) {
  show(`${view.closeButton}<h2>${title}</h2><p>${text}</p>
    <div class="confirm"><button class="subtle" data-action="dismiss">Отмена</button>
    <button class="btn secondary" data-action="${action}">${label}</button></div>`);
}

function leave(error = '', stage = '') {
  clearTimeout(opening);
  lobby?.request?.abort();
  sound.stop();
  dialog.close();
  client?.close();
  server?.close();
  screenLock?.release().catch(() => {});
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (game && lobby) form.code = '';
  game = server = client = player = lobby = null;
  form.progress = '';
  form.error = error;
  disconnected = false;
  info.failed(stage);
  render();
}

function advance(effect) {
  if (effect) sound.play(effect);
  server.sync();
  render();
}

function host() {
  sound.unlock();
  info.reset();
  info.refresh();
  form.error = '';
  form.progress = 'host';
  game = new Game();
  render();
  server = createServer(game, {
    ready(code) {
      const firstRegistration = !lobby;
      if (!lobby) lobby = { reactions: view.prepareReactions() };
      lobby.code = code;
      lobby.qr = '';
      view.makeQR(code).then(qr => {
        if (lobby?.code !== code) return;
        lobby.qr = qr;
        for (const element of document.querySelectorAll('.invitation .qr')) element.innerHTML = qr;
      }).catch(() => notify('QR-код недоступен. Назовите игрокам код комнаты.'));
      lobby.offline = false;
      form.progress = '';
      if (firstRegistration) loadQuestions({ pack: view.packs[0] });
      else render();
      stayAwake();
    },
    offline(value) {
      info.reset(value ? 'Поиск недоступен' : 'Можно подключаться по коду');
      if (lobby.offline === value) return;
      lobby.offline = value;
      render();
    },
    update: render,
    buzz() {
      root.querySelector('.reaction')?.remove();
      advance('buzz');
    },
  });
}

async function join() {
  form.name = cleanName(form.name);
  if (!form.name || !/^\d{6}$/.test(form.code)) {
    form.error = 'Введите имя и шестизначный код комнаты.';
    render();
    return;
  }
  form.error = '';
  form.progress = 'join';
  info.reset('Ищем комнату…');
  info.refresh();
  render();
  if (location.hash.startsWith('#direct=') && room === form.code) {
    try {
      const { showManualPlayer } = await import('./manual.js?v=4');
      if (form.progress === 'join') {
        showManualPlayer(dialog, location.hash.slice('#direct='.length), connectPlayer, () => leave());
      }
    } catch { leave('Не удалось загрузить прямое подключение. Обновите страницу.'); }
    return;
  }
  connectPlayer();
}

function connectPlayer(manualLink) {
  const key = 'player-' + form.code + '-' + form.name.toLowerCase();
  const id = stored(key) || makeId();
  client = joinServer({ code: form.code, id, name: form.name, manualLink }, {
    state(packet) {
      if (!player) {
        stored(key, id);
        stored('name', packet.name);
        form.progress = '';
        history.replaceState(null, '', '?room=' + form.code);
      }
      disconnected = false;
      player = packet;
      render();
      stayAwake();
    },
    answered: info.answered,
    connected: info.connected,
    offline() { info.reset('Восстанавливаем связь…'); disconnected = true; render(); },
    error: leave,
  });
}

async function loadQuestions({ pack, file }) {
  if (!lobby || game.phase !== 'lobby' || (!file && !pack)) return;
  if (pack && lobby.pack === pack && !lobby.fileError) return;

  // Пока читается новый набор, старую игру запустить нельзя. Файл с диска
  // может дочитаться после переключения пакета или закрытия комнаты.
  const target = lobby;
  target.request?.abort();
  const request = new AbortController();
  target.request = request;
  target.pack = pack;
  target.fileName = file?.name;
  target.fileError = '';
  game.categories = [];
  render();
  try {
    const { readQuiz } = await import('./quiz.js');
    if (request.signal.aborted) return;
    if (pack) {
      const response = await fetch(pack.url, { signal: request.signal, cache: 'no-cache' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      file = await response.blob();
    }
    const categories = await readQuiz(file);
    if (!request.signal.aborted) game.categories = categories;
  } catch (error) {
    if (request.signal.aborted) return;
    target.fileError = pack
      ? 'Не удалось загрузить пакет. Выберите его ещё раз или загрузите свой файл.'
      : error.message || 'Ошибка при чтении таблицы.';
  } finally {
    if (!request.signal.aborted) {
      target.request = null;
      render();
    }
  }
}

function selectQuestion(button) {
  if (!game.select(button.dataset.row, button.dataset.col)) return;
  const tile = button.getBoundingClientRect();
  const area = button.closest('.stage').getBoundingClientRect();
  button.outerHTML = '<div class="used"></div>';
  advance('open');
  const panel = root.querySelector('.question');
  if (panel.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const x = tile.x - area.x;
    const y = tile.y - area.y;
    panel.animate([
      { transform: `translate(${x}px, ${y}px) scale(${tile.width / area.width}, ${tile.height / area.height})` },
      { transform: 'none' },
    ], { duration: 600, easing: 'cubic-bezier(.16,.76,.24,1)' });
  }
  opening = setTimeout(() => {
    game.open();
    advance();
  }, 850);
}

function judge(correct) {
  if (game.phase !== 'judge') return;
  game.judge(correct);
  advance(correct ? 'correct' : 'wrong');
  lobby.reactions(root, correct);
}

function buzz() {
  const button = root.querySelector('#buzzer');
  if (!button || button.disabled || !player.enabled || disconnected) return;
  button.disabled = true;
  client.buzz(player.turn);
}

const actions = {
  network() {
    show(view.networkHelp);
    dialog.querySelector('.network-summary').textContent = networkButton.textContent;
  },
  refreshIP() {
    dialog.close();
    info.refresh();
  },
  help: () => show(view.help),
  dismiss: () => dialog.close(),
  mute() {
    form.muted = !form.muted;
    stored('muted', form.muted);
    sound.setMuted(form.muted);
    render();
  },
  host,
  cancel: () => leave(),
  exit() {
    if (player) confirmAction('Выйти из игры?', 'Можно вернуться с тем же именем в этой вкладке.', 'leave', 'Выйти');
    else confirmAction('Закрыть комнату?', 'Игроки отключатся. Таблица и результаты не сохранятся.', 'leave', 'Закрыть');
  },
  leave: () => leave(),
  async expand() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { notify('Браузер не разрешил полноэкранный режим.'); }
  },
  invite: () => show(view.closeButton + view.invitation(lobby)),
  async manual() {
    try {
      const { showManualHost } = await import('./manual.js?v=4');
      if (server) showManualHost(dialog, lobby.code, server.accept);
    } catch { notify('Не удалось загрузить прямое подключение. Обновите страницу.'); }
  },
  async copy() {
    const url = view.inviteURL(lobby.code);
    try {
      await navigator.clipboard.writeText(url);
      if (dialog.open) dialog.close();
      notify('Ссылка скопирована');
    } catch {
      show(`${view.closeButton}<h2>Ссылка на игру</h2><input readonly value="${view.esc(url)}">`);
      dialog.querySelector('input').select();
    }
  },
  file: () => fileInput.click(),
  pack: button => loadQuestions({ pack: view.packs[Number(button.dataset.pack) - 1] }),
  start() {
    if (!lobby || lobby.request || !game.total || game.phase !== 'lobby') return;
    sound.unlock();
    game.start();
    advance();
  },
  question: selectQuestion,
  buzz,
  correct: () => judge(true),
  wrong: () => judge(false),
  noAnswer() {
    if (!game.noAnswer()) return;
    clearTimeout(opening);
    advance('no_answer');
  },
  reveal() {
    if (!game.reveal()) return;
    root.querySelector('.reaction')?.remove();
    advance();
  },
  next() {
    if (!game.next()) return;
    root.querySelector('.reaction')?.remove();
    advance(game.phase === 'final' ? 'finish' : '');
  },
  finish() {
    confirmAction('Завершить игру?', 'Покажем итоговые баллы всех участников.', 'results', 'Завершить');
  },
  results() {
    dialog.close();
    clearTimeout(opening);
    game.phase = 'final';
    game.responder = null;
    advance('finish');
  },
  again() { sound.stop(); game.reset(); advance(); },
};

document.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  if (button.dataset.action === 'buzz' && event.detail > 0) return;
  actions[button.dataset.action]?.(button);
});
// Учитываем начало касания, не дожидаясь отпускания пальца.
root.addEventListener('pointerdown', event => {
  if (event.target.closest('#buzzer') && event.button === 0) {
    event.preventDefault();
    buzz();
  }
});
for (const type of ['selectstart', 'contextmenu']) {
  root.addEventListener(type, event => {
    if (player) event.preventDefault();
  });
}
root.addEventListener('focusin', event => {
  if (event.target.matches('#join input') && !location.hash.startsWith('#direct=')) warmConnection();
});
root.addEventListener('submit', event => {
  event.preventDefault();
  if (!form.progress) join();
});
root.addEventListener('input', ({ target }) => {
  if (target.id === 'name') form.name = target.value;
  if (target.id === 'code') form.code = target.value = target.value.replace(/\D/g, '');
});
// Поле выбора не пересоздаётся при подключении игроков в лобби.
fileInput.addEventListener('change', () => {
  if (fileInput.files[0]) loadQuestions({ file: fileInput.files[0] });
  fileInput.value = '';
});
for (const type of ['dragover', 'dragleave', 'drop']) {
  root.addEventListener(type, event => {
    const drop = root.querySelector('#drop');
    if (!drop) return;
    event.preventDefault();
    drop.classList.toggle('over', type === 'dragover');
    if (type === 'drop' && event.dataTransfer.files[0]) loadQuestions({ file: event.dataTransfer.files[0] });
  });
}
window.addEventListener('resize', scheduleFit);
document.fonts.ready.then(scheduleFit);
document.addEventListener('fullscreenchange', () => { if (game) render(); });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    client?.check();
    stayAwake();
  }
});
window.addEventListener('beforeunload', event => {
  if (lobby && (game.players.size || game.total)) {
    event.preventDefault();
    event.returnValue = true;
  }
});
render();
