import { icon } from './icons.js?v=6';

export const packs = [
  { title: 'Разминка', url: 'examples/quiz.xlsx' },
  { title: 'Как это работает', url: 'examples/how-it-works.xlsx' },
  { title: 'Машина времени', url: 'examples/time-machine.xlsx' },
];

export function esc(text) {
  return String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

const brand = `<div class="brand"><img src="assets/bolt.svg" alt="" width="40" height="40"><span>Своя <em>игра</em></span></div>`;
export const closeButton = `<button type="button" class="icon close" data-action="dismiss" aria-label="Закрыть">${icon('close')}</button>`;

function header(muted, controls = '', game = false) {
  const full = document.fullscreenElement;
  return `<header class="top">${brand}
    <nav>
      ${controls}
      ${game ? '' : `<button class="help" data-action="help">${icon('help', 20)}Как играть</button>`}
      <button class="icon" data-action="mute" aria-label="${muted ? 'Включить' : 'Выключить'} звук">${icon(muted ? 'mute' : 'sound')}</button>
      ${game && document.fullscreenEnabled ? `<button class="icon" data-action="expand" aria-label="${full ? 'Выйти из полноэкранного режима' : 'На весь экран'}">${icon(full ? 'shrink' : 'expand')}</button>` : ''}
    </nav>
  </header>`;
}

export function home({ muted, name, code, progress, error }) {
  const busy = progress ? 'disabled' : '';
  return `${header(muted)}
    <main class="welcome">
      <section class="intro">
        <picture class="art">
          <source media="(max-width: 760px)" srcset="assets/buzzer-small.webp">
          <img src="assets/buzzer.webp" width="960" height="640" fetchpriority="high" alt="">
        </picture>
        <h1>Жми <em>первым!</em></h1>
        <p>Викторина для компании.<br>Один экран, а телефоны — ваши кнопки.</p>
      </section>
      <form class="panel join" id="join">
        <h2>Войти в игру</h2>
        <label for="name">Ваше имя</label>
        <div class="field">${icon('user')}<input id="name" name="name" placeholder="Например, Саша" value="${esc(name)}" required maxlength="20" autocomplete="nickname" ${busy}></div>
        <label for="code">Код комнаты</label>
        <div class="field">${icon('hash')}<input id="code" name="code" placeholder="6 цифр" inputmode="numeric" pattern="[0-9]{6}" title="Введите 6 цифр с экрана ведущего" maxlength="6" required value="${esc(code)}" autocomplete="off" ${busy}></div>
        ${error ? `<div class="error" role="alert">${esc(error)}</div>` : ''}
        <button class="btn primary" type="submit" ${busy}>${progress === 'join' ? 'Подключаемся…' : 'Подключиться' + icon('arrow')}</button>
        <div class="or">или</div>
        <button class="btn secondary" type="button" data-action="host" ${busy}>${icon('screen')}${progress === 'host' ? 'Создаём комнату…' : 'Создать сервер'}</button>
        ${progress ? '<button class="cancel link" type="button" data-action="cancel">Отменить</button>' : ''}
      </form>
    </main>
    <footer>${icon('wifi', 20)}Подключитесь к одной сети Wi-Fi</footer>`;
}

export const networkHelp = `${closeButton}<h2>Подключение</h2>
  <p class="network-summary"></p>
  <p>Если сетей несколько, браузер выбирает маршрут отдельно для каждого игрока. После подключения на пульте видны адреса этого соединения, если браузер их раскрывает.</p>
  <ul class="steps">
    <li><b>Windows</b>Введите <code>ipconfig</code> в командной строке. Найдите IPv4 и маску у адаптера Wi-Fi или Ethernet, который подключён к роутеру.</li>
    <li><b>Android и iPhone</b>Откройте настройки Wi-Fi и сведения о подключённой сети.</li>
  </ul>
  <p>При маске 255.255.255.0 первые три числа должны совпадать. Если ведущий ответил, а связь не установилась, проверьте изоляцию устройств в сети Wi-Fi.</p>
  <button class="link" data-action="refreshIP">Обновить IP</button>`;

export const help = `${closeButton}<h2>Как играть</h2>
  <ol class="steps">
    <li><b>Соберитесь у одного экрана</b>Подключите компьютер и телефоны к общей сети Wi-Fi с интернетом.</li>
    <li><b>Ведущий создаёт сервер</b>Выберите готовый пакет вопросов или загрузите свой XLSX. Оставьте вкладку открытой до конца игры.</li>
    <li><b>Игроки подключаются</b>Сканируйте QR-код или введите код комнаты и своё имя. Нажмите «Подключиться».</li>
    <li><b>Кто быстрее?</b>Ведущий открывает вопрос. Жмите «Ответить» на телефоне. Кто первым успел, отвечает вслух.</li>
    <li><b>Нет ответа</b>Пока никто не нажал «Ответить», ведущий может закрыть приём ответов без изменения счёта.</li>
    <li><b>Счёт решает</b>За верный ответ прибавляется стоимость вопроса, за ошибку она вычитается. После ошибки остальные игроки могут ответить, пока ведущий не нажмёт «К табло». Побеждает игрок с наибольшим счётом.</li>
  </ol>
  <a class="link" href="${packs[0].url}" download>${icon('download', 18)}Скачать пример XLSX</a>`;

export function inviteURL(code) {
  return location.origin + location.pathname + '?room=' + code;
}

export async function makeQR(code) {
  const { default: qrcode } = await import('../vendor/qrcode.js');
  const qr = qrcode(0, 'M');
  qr.addData(inviteURL(code));
  qr.make();
  return qr.createSvgTag({ scalable: true, margin: 8 });
}

export function invitation({ code, qr }) {
  return `<div class="invitation">
    <div class="qr" aria-label="QR-код комнаты">${qr || ''}</div>
    <div>
      <p>Код комнаты</p>
      <strong>${code.slice(0, 3)} ${code.slice(3)}</strong>
      <button data-action="copy" class="link">${icon('copy', 17)}Копировать ссылку</button>
      <button data-action="manual" class="link manual-entry">Подключить вручную</button>
    </div>
  </div>`;
}

function roster(game, ranking) {
  const players = Array.from(game.players.values());
  if (!players.length) return `<div class="empty">${icon('people', 48)}<b>Ждём игроков</b>
    <p>Покажите друзьям QR-код<br>или назовите код комнаты</p></div>`;
  const colors = new Map(players.map((p, i) => [p, i % 6]));
  if (ranking) players.sort((a, b) => b.score - a.score);
  return `<ul class="roster">${players.map(p => `
    <li class="${game.responder === p ? 'selected' : ''} ${p.online ? '' : 'away'}">
      <span class="avatar c${colors.get(p)}">${esc(Array.from(p.name)[0].toUpperCase())}</span>
      <span class="player-name">${esc(p.name)}${p.online ? '' : '<small>Нет связи</small>'}</span>
      ${ranking ? `<strong>${p.score}</strong>` : '<span class="dot"></span>'}
    </li>`).join('')}</ul>`;
}

function questionPicker(game, { pack, request, fileName, fileError }) {
  const ready = game.total > 0;
  const custom = !pack && ready;
  const forms = new Intl.PluralRules('ru');
  const topics = { one: 'тема', few: 'темы', many: 'тем' };
  const questions = { one: 'вопрос', few: 'вопроса', many: 'вопросов' };
  return `<div class="pack-heading">
      <h2>Вопросы</h2>
      ${pack ? `<a class="link pack-download" href="${pack.url}" download aria-label="Скачать XLSX «${esc(pack.title)}»">
        ${icon('download', 17)}Скачать XLSX</a>` : ''}
    </div>
    <div class="packs" role="group" aria-label="Готовые пакеты вопросов">
      ${packs.map((item, index) => {
        const selected = pack === item;
        const loaded = selected && ready;
        return `<button class="pack${loaded ? ' loaded' : ''}" data-action="pack" data-pack="${index + 1}" aria-pressed="${selected}">
          <span>Пакет ${index + 1}${loaded ? icon('check', 17) : ''}</span>
          <b>${esc(item.title)}</b>
        </button>`;
      }).join('')}
    </div>
    <div class="pack-info" aria-live="polite">
      ${request ? '<p>Загружаем вопросы…</p>' : ''}
      ${fileError ? `<p class="error" role="alert">${esc(fileError)}</p>` : ''}
      ${ready ? `<b class="pack-summary">${game.categories.length} ${topics[forms.select(game.categories.length)]} · ${game.total} ${questions[forms.select(game.total)]}</b>
        <ul class="pack-topics">${game.categories.map(row => `<li>${esc(row.name)}</li>`).join('')}</ul>` : ''}
    </div>
    <button id="drop" class="${custom ? 'loaded' : ''}" data-action="file">
      ${icon(custom ? 'check' : 'upload', 23)}
      <span><b>${custom ? esc(fileName) : 'Загрузить свой XLSX'}</b>
        <small>${custom ? 'Нажмите, чтобы заменить файл' : 'или перетащите файл сюда'}</small></span>
    </button>`;
}

function lobby(game, state) {
  return `<main class="lobby">
    <div class="lobby-title"><h1>Игровая комната</h1>
      <button class="subtle" data-action="exit">${icon('leave', 18)}Закрыть комнату</button>
    </div>
    <section class="panel setup">
      ${invitation(state)}
      <hr>
      ${questionPicker(game, state)}
    </section>
    <section class="panel guests">
      <h2>${icon('people', 25)} Игроки <span class="count">${game.online.length}</span></h2>
      ${roster(game, false)}
      <button class="btn primary" data-action="start" ${game.total && !state.request ? '' : 'disabled'}>${icon('play', 20)}Запустить игру</button>
    </section>
  </main>`;
}

function board(game) {
  const count = Math.max(...game.categories.map(row => row.questions.length));
  return `<div class="board" style="--rows:${game.categories.length};--cols:${count}">
    ${game.categories.map((row, i) => `
      <div class="category"><span>${esc(row.name)}</span></div>
      ${Array.from({ length: count }, (_, j) => {
        const q = row.questions[j];
        if (!q || game.used.has(q)) return '<div class="used"></div>';
        return `<button data-action="question" data-row="${i}" data-col="${j}" aria-label="${esc(row.name)}, ${q.points}"><span style="--digits:${String(q.points).length}">${q.points}</span></button>`;
      }).join('')}`).join('')}
  </div>`;
}

function question(game) {
  const { text, points, category, answer } = game.current;
  const { responder, phase } = game;
  const last = game.used.size === game.total;
  const next = `<button class="btn primary" data-action="next">${last ? 'К итогам' : 'К табло'} ${icon('arrow')}</button>`;
  let actions = '';
  if (phase === 'opening' || phase === 'open') {
    const waiting = phase === 'opening' ? 'Открываем вопрос…' :
      game.online.some(p => game.canBuzz(p.id)) ? 'Ждём ответа' : 'Нет активных игроков';
    const controls = game.awaitingFirstBuzz
      ? `<div class="verdict"><button class="no-answer" data-action="noAnswer" title="Закрыть приём ответов без изменения счёта">${icon('clock', 32)} Нет ответа</button></div>`
      : `<div class="retry-actions">${answer ? '<button class="subtle" data-action="reveal">Показать ответ</button>' : ''}${next}</div>`;
    actions = `<div class="waiting"><i class="dot"></i>${waiting}</div>${controls}`;
  }
  if (phase === 'judge') {
    actions = `<div class="responding"><small>Отвечает</small>${esc(responder.name)}</div>
      <div class="verdict">
        <button class="correct" data-action="correct" aria-label="Правильно, плюс ${points}">${icon('check', 35)}<span><small>Правильно</small>+${points}</span></button>
        <button class="wrong" data-action="wrong" aria-label="Неправильно, минус ${points}">${icon('close', 35)}<span><small>Неправильно</small>−${points}</span></button>
      </div>`;
  }
  if (phase === 'reveal') {
    actions = `<strong class="result">${responder ? esc(responder.name) + ' +' + points : 'Вопрос закрыт'}</strong>${next}`;
  }
  return `<section class="question ${phase}">
    <div class="question-label">${esc(category)} <span>${points}</span></div>
    <div class="prompt"><p>${esc(text)}</p>${phase === 'reveal' && answer ? `<p class="answer">${esc(answer)}</p>` : ''}</div>
    <div class="actions">${actions}</div>
  </section>`;
}

function final(game) {
  const players = Array.from(game.players.values());
  const high = Math.max(...players.map(p => p.score));
  const winners = players.filter(p => p.score === high);
  return `<main class="panel final">
    ${icon('cup', 70)}<h1>${!players.length ? 'Игра завершена' : winners.length === 1 ? 'Победитель' : 'Ничья!'}</h1>
    <h2>${winners.map(p => esc(p.name)).join(', ')}</h2>
    ${roster(game, true)}
    <button class="btn primary" data-action="again">Новая игра ${icon('arrow')}</button>
    <button class="link" data-action="exit">Закрыть комнату</button>
  </main>`;
}

function hostHeader(state, playing) {
  const controls = playing ? `
    <button class="subtle" data-action="invite">${icon('people', 19)}${state.code}</button>
    <button class="subtle" data-action="finish">Завершить</button>` : '';
  const warning = state.offline ? '<div class="warning" role="status">Сервисы поиска комнаты недоступны. <button data-action="manual">Подключить игрока вручную</button></div>' : '';
  return header(state.muted, controls, playing) + warning;
}

export function host(game, state) {
  return hostHeader(state, false) + (game.phase === 'lobby' ? lobby(game, state) : final(game));
}

// Загружаем картинки только у ведущего, пока игроки входят в комнату.
export function prepareReactions() {
  function cycle(kind) {
    const images = [1, 2, 3].map(number => {
      const image = new Image();
      image.alt = '';
      image.decoding = 'async';
      image.fetchPriority = 'low';
      image.onload = () => image.style.setProperty('--ratio', image.naturalWidth / image.naturalHeight);
      image.src = `assets/${kind}_${number}.webp`;
      return image;
    });
    let index = 0;
    return () => images[index++ % images.length];
  }
  const correctImage = cycle('correct');
  const wrongImage = cycle('incorrect');
  return (root, correct) => {
    root.querySelector('.reaction')?.remove();
    const overlay = document.createElement('div');
    overlay.className = 'reaction' + (correct ? '' : ' mistake');
    const card = document.createElement('figure');
    const caption = document.createElement('figcaption');
    caption.textContent = correct ? 'Верно!' : 'Неверно!';
    card.append(caption, correct ? correctImage() : wrongImage());
    overlay.append(card);
    root.append(overlay);
    if (!card.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setTimeout(() => overlay.remove(), 2000);
      return;
    }
    // Секунда на выезд, две без движения, секунда на возврат.
    const timing = { duration: 4000, fill: 'both' };
    overlay.animate([
      { opacity: 0 }, { opacity: 1, offset: .15 }, { opacity: 1, offset: .85 }, { opacity: 0 },
    ], timing);
    const animation = card.animate([
      { transform: 'translateY(100vh)', easing: 'ease-out' },
      { transform: 'translateY(0)', offset: .25 },
      { transform: 'translateY(0)', offset: .75, easing: 'ease-in' },
      { transform: 'translateY(100vh)' },
    ], timing);
    animation.onfinish = () => overlay.remove();
  };
}

// Сохраняем сетку до конца партии. Изменения счёта и подключения игроков
// не должны сбрасывать анимацию вопроса или пересоздавать кнопки.
export function createArena(root, game) {
  root.innerHTML = `<div class="slot"></div>
    <main class="arena">
      <div class="stage">${board(game)}<div class="slot"></div></div>
      <aside class="panel scores"><h2>${icon('cup')}Счёт</h2><div class="slot"></div></aside>
    </main>`;
  const grid = root.querySelector('.board');
  const [top, panel, scores] = Array.from(root.querySelectorAll('.slot'), node => {
    let previous = '';
    return html => {
      if (previous === html) return false;
      node.innerHTML = html;
      previous = html;
      return true;
    };
  });
  return state => {
    const headerChanged = top(hostHeader(state, true));
    scores(roster(game, true));
    const showQuestion = game.phase !== 'board';
    if (grid.hidden !== showQuestion) grid.hidden = showQuestion;
    return panel(showQuestion ? question(game) : '') || headerChanged;
  };
}

export function renderRemote(root, player, offline) {
  const status = {
    lobby: 'Ждём начала игры',
    opening: 'Открываем вопрос…',
    board: 'Ведущий выбирает вопрос',
    open: player.enabled ? 'Можно отвечать!' : 'Ждём следующего вопроса',
    judge: player.selected ? 'Вы отвечаете!' : 'Отвечает другой игрок',
    reveal: player.selected ? 'Верно!' : 'Вопрос закрыт',
    final: 'Игра завершена',
  };
  if (!root.querySelector('.remote')) {
    root.innerHTML = `<main class="remote">
      <button class="icon exit" data-action="exit" aria-label="Выйти из комнаты">${icon('leave')}</button>
      <h1>${esc(player.name)}</h1>
      <strong></strong><span>Ваш счёт</span>
      <button id="buzzer" data-action="buzz">Ответить</button>
      <p role="status"></p>
    </main>`;
  }
  root.querySelector('.remote strong').textContent = player.score;
  root.querySelector('#buzzer').disabled = offline || !player.enabled;
  root.querySelector('.remote p').textContent = offline ? 'Восстанавливаем связь…' : status[player.phase];
}
