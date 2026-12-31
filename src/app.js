import { Game, cleanName } from './game.js';
import { createServer, joinServer, makeId } from './network.js?v=3';
import { connectionInfo } from './connection-info.js';
import { sound } from './sound.js';
import * as view from './views.js?v=3';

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
  if (game && lobby) {
    root.className = ['lobby', 'final'].includes(game.phase) ? 'host' : 'playing';
    root.innerHTML = view.host(game, { ...lobby, muted: form.muted });
  } else if (player) {
    root.className = 'controller';
    root.innerHTML = view.remote(player, disconnected);
  } else {
    root.className = 'home';
    root.innerHTML = view.home(form);
  }
  root.append(networkButton);
  if (game && lobby) fitText();
}

// Вопросы и названия произвольной длины масштабируем по доступному месту.
function fitText() {
  for (const element of root.querySelectorAll('.board span, .prompt')) {
    element.style.fontSize = '';
    let size = parseFloat(getComputedStyle(element).fontSize);
    const box = element.parentElement;
    while (size > 12 && (element.scrollHeight > box.clientHeight - 10 ||
      element.scrollWidth > box.clientWidth - 8 ||
      (element.classList.contains('prompt') && element.scrollHeight > element.clientHeight + 1))) {
      size = Math.max(12, size - 2);
      element.style.fontSize = size + 'px';
    }
  }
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
      if (!lobby) lobby = {};
      lobby.code = code;
      lobby.qr = '';
      view.makeQR(code).then(qr => {
        if (lobby?.code !== code) return;
        lobby.qr = qr;
        for (const element of document.querySelectorAll('.invitation .qr')) element.innerHTML = qr;
      }).catch(() => notify('QR-код недоступен. Назовите игрокам код комнаты.'));
      lobby.offline = false;
      form.progress = '';
      render();
      stayAwake();
    },
    offline(value) {
      info.reset(value ? 'Поиск недоступен' : 'Можно подключаться по коду');
      if (lobby.offline === value) return;
      lobby.offline = value;
      render();
    },
    update: render,
    buzz() { advance('buzz'); },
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
      const { showManualPlayer } = await import('./manual.js?v=3');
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

async function upload(file) {
  if (!lobby || lobby.loading || game.phase !== 'lobby') return;
  const target = lobby;
  lobby.loading = true;
  lobby.fileError = '';
  render();
  try {
    const { readQuiz } = await import('./quiz.js');
    if (!file) {
      const response = await fetch('examples/quiz.xlsx');
      if (!response.ok) throw new Error('Не удалось загрузить пример. Выберите файл с компьютера.');
      file = await response.blob();
    }
    const categories = await readQuiz(file);
    if (target !== lobby) return;
    game.categories = categories;
    target.fileName = file.name || 'Пример · quiz.xlsx';
  } catch (error) {
    target.fileError = error.message || 'Ошибка при чтении таблицы.';
  } finally {
    target.loading = false;
    if (target === lobby) render();
  }
}

function selectQuestion(button) {
  if (!game.select(button.dataset.row, button.dataset.col)) return;
  const tile = button.getBoundingClientRect();
  const area = button.closest('.stage').getBoundingClientRect();
  advance('open');
  const panel = root.querySelector('.question');
  if (panel.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const x = tile.x - area.x;
    const y = tile.y - area.y;
    panel.animate([
      { transform: `translate(${x}px, ${y}px) scale(${tile.width / area.width}, ${tile.height / area.height})`, filter: 'brightness(2)' },
      { transform: 'none', filter: 'brightness(1)' },
    ], { duration: 600, easing: 'cubic-bezier(.16,.76,.24,1)' });
  }
  opening = setTimeout(() => {
    game.open();
    advance();
  }, 850);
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
      const { showManualHost } = await import('./manual.js?v=3');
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
  example: () => upload(),
  start() {
    sound.unlock();
    game.start();
    advance();
  },
  question: selectQuestion,
  buzz,
  correct() { game.judge(true); advance('correct'); },
  wrong() { game.judge(false); advance('wrong'); },
  reveal() { game.reveal(); advance(); },
  next() { game.next(); advance(game.phase === 'final' ? 'finish' : ''); },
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
  again() { game.reset(); advance(); },
};

document.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  if (button.dataset.action === 'buzz' && event.detail > 0) return;
  actions[button.dataset.action]?.(button);
});
// Учитываем начало касания, не дожидаясь отпускания пальца.
root.addEventListener('pointerdown', event => {
  if (event.target.closest('#buzzer') && event.button === 0) buzz();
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
  if (fileInput.files[0]) upload(fileInput.files[0]);
  fileInput.value = '';
});
for (const type of ['dragover', 'dragleave', 'drop']) {
  root.addEventListener(type, event => {
    const drop = root.querySelector('#drop');
    if (!drop) return;
    event.preventDefault();
    drop.classList.toggle('over', type === 'dragover');
    if (type === 'drop' && event.dataTransfer.files[0]) upload(event.dataTransfer.files[0]);
  });
}
window.addEventListener('resize', fitText);
document.fonts.ready.then(fitText);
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
