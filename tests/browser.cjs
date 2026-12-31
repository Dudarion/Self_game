// npm run test:browser [URL] — изолированные контексты, настоящие WebSocket и WebRTC.
// TEST_NO_PEER=1 и TEST_NO_MQTT=1 независимо отключают каналы сигнализации.
const { chromium } = require('playwright-core');
const http = require('node:http');
const path = require('node:path');
const { readFile } = require('node:fs/promises');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const root = path.resolve(__dirname, '..');
const peerHost = '0.peerjs.com';
const brokers = ['broker.emqx.io', 'broker.hivemq.com'];
const noPeer = process.env.TEST_NO_PEER === '1';
const noMQTT = process.env.TEST_NO_MQTT === '1';
const blocked = [...(noPeer ? [peerHost] : []), ...(noMQTT ? brokers : [])];
const args = blocked.length ? ['--host-resolver-rules=' + blocked.map(host => 'MAP ' + host + ' ~NOTFOUND').join(',')] : [];
const signalTimeout = 35000;
const contentTypes = {
  '.js': 'application/javascript', '.html': 'text/html', '.css': 'text/css',
  '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const server = http.createServer(async (req, res) => {
  try {
    let file = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
    const type = contentTypes[path.extname(file)];
    if (!type || !/^(?:index\.html|style\.css|assets\/sounds\/\w+\.mp3|(?:src|vendor|assets|examples)\/[\w.-]+)$/.test(file)) {
      return res.writeHead(404).end();
    }
    const data = await readFile(path.join(root, file));
    res.writeHead(200, { 'Content-Type': type }).end(data);
  } catch { res.writeHead(404).end(); }
});

async function localURL() {
  await new Promise((ok, fail) => server.on('error', fail).listen(0, '127.0.0.1', ok));
  return 'http://127.0.0.1:' + server.address().port + '/';
}

const action = (page, name) => page.locator('[data-action="' + name + '"]');
const click = (p, name) => action(p, name).click();
const visible = (p, selector) => p.locator(selector).first().waitFor({ state: 'visible' });
async function success(page, selector, timeout) {
  await page.locator(selector + ', [role=alert]').first().waitFor({ state: 'visible', timeout });
  const alert = page.locator('[role=alert]');
  if (await alert.isVisible()) throw new Error(await alert.innerText());
}
async function textIs(page, selector, value) {
  await page.waitForFunction(([selector, value]) => document.querySelector(selector)?.textContent.trim() === value, [selector, value]);
}
const status = (p, value) => textIs(p, '.remote p', value);
const score = (p, value) => textIs(p, '.remote strong', String(value));

const packs = ['quiz.xlsx', 'how-it-works.xlsx', 'time-machine.xlsx'];
async function checkPack(host, number, select = true) {
  const selector = '[data-pack="' + number + '"]';
  if (select) await host.locator(selector).click();
  await success(host, selector + '.loaded[aria-pressed=true]');
  assert.equal(await host.locator('.pack[aria-pressed=true]').count(), 1);
  assert.equal(await action(host, 'start').isEnabled(), true);
  await textIs(host, '.pack-summary', '5 тем · 25 вопросов');
  const href = 'examples/' + packs[number - 1];
  assert.equal(await host.locator('.pack-download').getAttribute('href'), href);
  const { readQuiz } = await import('../src/quiz.js');
  const board = await readQuiz(new Blob([await readFile(path.join(root, href))]));
  assert.deepEqual(await host.locator('.pack-topics li').allTextContents(), board.map(row => row.name));
  return board;
}

async function checkActions(host, expected) {
  const buttons = host.locator('.question .actions button');
  assert.deepEqual(await buttons.evaluateAll(list => list.map(b => b.dataset.action)), expected);
}

async function checkReaction(host, image) {
  const picture = host.locator('.reaction img');
  await picture.waitFor({ state: 'visible', timeout: 2000 });
  assert.equal(await picture.getAttribute('src'), 'assets/' + image + '.webp');
  const reaction = await picture.evaluate(async img => {
    await img.decode();
    const motion = img.closest('figure').getAnimations()[0].effect;
    return {
      overlay: img.closest('.reaction').parentElement.id,
      size: Math.max(img.clientWidth / innerWidth, img.clientHeight / innerHeight),
      times: motion.getKeyframes().map(k => k.computedOffset * motion.getTiming().duration),
    };
  });
  assert.equal(reaction.overlay, 'app');
  assert.ok(reaction.size > .83 && reaction.size <= 1);
  assert.deepEqual(reaction.times, [0, 1000, 3000, 4000]);
}

async function checkNetworkStatus(page, connected = false) {
  // Проверяем подписи в браузере, сам адрес не нужен даже при ошибке теста.
  await page.waitForFunction(player => {
    const text = document.querySelector('button#network-status')?.innerText || '';
    return /Локальный\s+IP/i.test(text) && (!player || /Ведущий/i.test(text));
  }, connected);
  const button = page.locator('#network-status');
  const box = await button.boundingBox();
  const { width, height } = page.viewportSize();
  assert.ok(box && box.width > 0 && box.height > 0 && box.x >= 0 && box.y >= 0 &&
    box.x + box.width <= width && box.y + box.height <= height,
    'Кнопка сетевого статуса должна целиком помещаться на экране');
}

async function checkWelcome(page, mobile) {
  await visible(page, '.brand');
  assert.match(await page.title(), /^Своя игра/);
  assert.equal((await page.locator('.brand').textContent()).trim(), 'Своя игра');
  assert.match(await action(page, 'host').textContent(), /Создать сервер/);
  const image = await page.locator('.art img').evaluate(async img => {
    await img.decode();
    return new URL(img.currentSrc).pathname.split('/').pop();
  });
  assert.equal(image, mobile ? 'buzzer-small.webp' : 'buzzer.webp');
  const resources = await page.evaluate(() => performance.getEntriesByType('resource').map(e => new URL(e.name).pathname));
  assert.equal(resources.filter(u => u.includes('/assets/buzzer')).length, 1, 'Нужна только одна версия иллюстрации');
  assert.ok(!resources.some(u => u.endsWith('.xlsx')), 'При входе пакеты вопросов не загружаются');
  assert.ok(!resources.some(u => u.endsWith('.mp3')), 'На экране входа звуки не загружаются');
  assert.ok(!resources.some(u => u.includes('/vendor/')), 'Библиотеки комнаты не нужны на стартовой странице');
  await checkNetworkStatus(page);
  await page.locator('#network-status').click().catch(() => assert.fail('Кнопка сетевого статуса недоступна'));
  await visible(page, 'dialog[open]');
  await page.waitForFunction(() => /ipconfig/i.test(document.querySelector('dialog[open]')?.innerText));
  await click(page, 'dismiss');
  await page.locator('dialog').waitFor({ state: 'hidden' });
}

// Смотрим только тип входящего пакета. SDP, код комнаты и названия тем в лог не попадают.
function packetType(host, payload) {
  if (host === peerHost) {
    try { return JSON.parse(payload).type || 'JSON'; } catch { return 'unknown'; }
  }
  if (!Buffer.isBuffer(payload)) return 'text';
  return ({ 2: 'CONNACK', 3: 'PUBLISH', 4: 'PUBACK', 9: 'SUBACK', 13: 'PINGRESP' })[payload[0] >>> 4] || 'binary';
}

// Проверяем нативный RTCDataChannel без замены браузерного WebRTC.
async function checkWebRTC(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'RTCDataChannel.prototype' });
    const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId });
    const open = await cdp.send('Runtime.callFunctionOn', {
      objectId: objects.objectId,
      functionDeclaration: 'function() { return this.some(c => c.readyState === "open"); }',
      returnByValue: true,
    });
    assert.equal(open.result.value, true, 'Нет открытого RTCDataChannel у игрока');
  } finally { await cdp.detach(); }
}

async function run() {
  const url = process.argv[2] || await localURL();
  const origin = new URL(url).origin;
  const pages = [];
  const errors = [];
  const soundFiles = new Set();
  const signals = [];
  const received = (p, type, since = 0) => signals.slice(since).some(s => s.page === p && s.type === type);
  let browser, otherBrowser;
  try {
    console.log('Blocked signalling domains:', blocked.join(', ') || 'none');
    browser = await chromium.launch({ channel: 'chrome', args });
    if (process.env.TEST_EDGE) {
      otherBrowser = await chromium.launch({ channel: 'msedge', args });
      console.log('Edge', otherBrowser.version());
    }
    console.log('Chrome', browser.version());
    async function open(label, mobile = false, src = url) {
      const instance = (otherBrowser && label === 'player-2') ? otherBrowser : browser;
      const context = await instance.newContext({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        hasTouch: mobile, isMobile: mobile, locale: 'ru-RU',
      });
      await context.route('**/*', route => {
        const target = new URL(route.request().url());
        const allowed = [peerHost, ...brokers].includes(target.hostname) && !blocked.includes(target.hostname);
        return (target.origin === origin || allowed) ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      page.on('response', response => {
        const path = new URL(response.url()).pathname;
        if (mobile && path.endsWith('.xlsx')) errors.push([label, 'Пульт скачал пакет вопросов']);
        if (!path.endsWith('.mp3')) return;
        if (mobile || !response.ok()) errors.push([label, path, response.status()]);
        else soundFiles.add(path.split('/').pop());
      });
      if (!mobile) {
        // Считаем вызовы, сохраняя настоящее декодирование и воспроизведение.
        await page.addInitScript(() => {
          window.played = 0;
          const start = AudioBufferSourceNode.prototype.start;
          AudioBufferSourceNode.prototype.start = function (...args) {
            const result = start.apply(this, args);
            if (this.buffer?.duration > 0) window.played++;
            return result;
          };
        });
      }
      pages.push([label, page]);
      page.setDefaultTimeout(22000);
      page.on('pageerror', e => errors.push([label, e.message]));
      page.on('websocket', ws => {
        const { hostname, host } = new URL(ws.url());
        console.log(label, 'WebSocket', host);
        ws.on('framereceived', ({payload}) => {
          const type = packetType(hostname, payload);
          signals.push({ page, host, type });
          if (blocked.includes(hostname)) errors.push([label, 'Unexpected response from ' + host]);
        });
        ws.on('socketerror', error => console.error(label, 'WebSocket error', error));
      });
      page.on('console', message => {
        if (message.type() === 'error') {
          console.error(label, message.text().replace(/wss:[^\s]+/g, 'wss:<hidden>'));
        }
      });
      await page.goto(src, { waitUntil: 'domcontentloaded' });
      await checkWelcome(page, mobile);
      return page;
    }
    const host = await open('host');
    await click(host, 'host');
    await success(host, '.invitation strong');
    await checkNetworkStatus(host);
    const room = (await host.locator('.invitation strong').textContent()).replace(/\D/g,'');
    assert.match(room, /^\d{6}$/);
    await visible(host, '.qr svg');
    assert.equal(await host.locator('.qr svg').count(), 1);
    console.log('Room created, QR rendered.');

    await checkPack(host, 1, false);
    assert.equal(await action(host, 'pack').count(), packs.length);
    await checkPack(host, 2);
    await checkPack(host, 3);
    await host.locator('#file').setInputFiles(path.join(root,'examples','quiz.xlsx'));
    await textIs(host, '#drop.loaded b', 'quiz.xlsx');
    assert.equal(await host.locator('.pack[aria-pressed=true], .pack-download').count(), 0);
    await checkPack(host, 1);
    console.log('Default pack, switching between packs and file upload passed.');
    if (noPeer && noMQTT) {
      await host.locator('.warning').waitFor({ state: 'visible', timeout: signalTimeout });
      await host.locator('.manual-entry').click();
      await visible(host, '.manual-qr svg');
      const link = await host.locator('.manual-url').inputValue();
      assert.ok(link.startsWith(url + '?room=' + room + '#direct='));
      const phone = await open('manual', true, link);
      await phone.fill('#name', 'Таня');
      await phone.locator('#join button[type=submit]').tap();
      await visible(phone, '.manual-code');
      await host.fill('.manual-answer', await phone.inputValue('.manual-code'));
      await host.locator('.manual-accept').click();
      await success(phone, '.remote h1');
      await checkNetworkStatus(phone, true);
      await checkWebRTC(phone);
      await textIs(host, '.count', '1');
      await click(host, 'start');
      await visible(host, '.board');
      await checkNetworkStatus(host);
      assert.equal(await action(host, 'question').count(), 25);
      await action(host, 'question').first().click();
      await status(phone, 'Можно отвечать!');
      await checkNetworkStatus(phone, true);
      await phone.locator('#buzzer').tap();
      await textIs(host, '.roster .selected .player-name', 'Таня');
      await click(host, 'correct');
      await score(phone, 100);
      assert.deepEqual(errors, []);
      assert.equal(signals.length, 0);
      console.log('PASS: manual WebRTC, XLSX import, buzz and score with all signalling services blocked.');
      return;
    }

    // Лобби открывается сразу. Ждём регистрации ведущего до первого подключения.
    const deadline = Date.now() + signalTimeout;
    while (!received(host, 'OPEN') && !received(host, 'SUBACK')) {
      assert.ok(Date.now() < deadline, 'Ведущий не подключился ни к PeerJS, ни к MQTT');
      await delay(100);
    }
    async function join(page, name, manual = false) {
      await visible(page, '#name');
      if (manual) {
        await page.fill('#name', name);
        await page.fill('#code', room);
      }
      assert.equal(await page.inputValue('#code'), room);
      if (!await page.inputValue('#name')) await page.fill('#name', name);
      assert.equal(await page.inputValue('#name'), name);
      const start = signals.length;
      await page.locator('#join button[type=submit]').tap();
      await success(page, '.remote h1', signalTimeout);
      await textIs(page, '.remote h1', name);
      await checkNetworkStatus(page, true);
      const peer = received(host, 'OFFER', start) && received(page, 'ANSWER', start);
      const mqtt = received(host, 'PUBLISH', start) && received(page, 'PUBLISH', start);
      assert.ok((!noPeer && peer) || (!noMQTT && mqtt), 'Не зафиксирован обмен сигналами с ведущим');
      await checkWebRTC(page);
      console.log('WebRTC connected. Signalling:', [peer && 'PeerJS', mqtt && 'MQTT'].filter(Boolean).join(', '));
    }

    const first = await open('player-1', true);
    await join(first, 'Саша', true);
    const second = await open('player-2', true, url + '?room=' + room);
    await join(second, 'Оля');
    await textIs(host, '.count', '2');
    await status(first, 'Ждём начала игры');
    await status(second, 'Ждём начала игры');
    const buzzer = await first.locator('#buzzer').elementHandle();
    assert.equal(await first.locator('.remote h1').evaluate(el => getComputedStyle(el).userSelect), 'none');
    assert.equal(await buzzer.evaluate(el => el.dispatchEvent(
      new Event('contextmenu', { cancelable: true, bubbles: true })
    )), false);
    assert.equal(await first.isDisabled('#buzzer'), true);
    assert.equal(await second.isDisabled('#buzzer'), true);
    console.log('Two players joined through code and invitation link.');

    await click(host, 'start');
    await visible(host, '.board');
    await checkNetworkStatus(host);
    assert.equal(await action(host, 'question').count(), 25);
    const grid = await host.locator('.board').elementHandle();
    await status(first, 'Ведущий выбирает вопрос');
    await action(host, 'question').first().click();
    await status(first, 'Открываем вопрос…');
    assert.equal(await first.isDisabled('#buzzer'), true);
    await checkActions(host, ['noAnswer']);
    await Promise.all([first, second].map(p => status(p, 'Можно отвечать!')));
    await checkActions(host, ['noAnswer']);
    await Promise.all([first, second].map(p => checkNetworkStatus(p, true)));
    const question = await host.locator('.prompt p').textContent();
    for (const p of [first, second]) assert.equal((await p.locator('body').textContent()).includes(question), false);
    await first.locator('#buzzer').tap();
    await textIs(host, '.roster .selected .player-name', 'Саша');
    await status(first, 'Вы отвечаете!');
    await checkActions(host, ['correct', 'wrong']);
    assert.ok(await buzzer.evaluate(el => el === document.querySelector('#buzzer')));
    await status(second, 'Отвечает другой игрок');
    assert.equal(await second.isDisabled('#buzzer'), true);
    await click(host, 'wrong');
    await checkReaction(host, 'incorrect_1');
    await score(first, -100);
    await status(first, 'Ждём следующего вопроса');
    assert.equal(await first.isDisabled('#buzzer'), true);
    await status(second, 'Можно отвечать!');
    await checkActions(host, ['reveal', 'next']);
    await second.locator('#buzzer').tap();
    await textIs(host, '.roster .selected .player-name', 'Оля');
    await checkActions(host, ['correct', 'wrong']);
    assert.equal(await host.locator('.reaction').count(), 0);
    await click(host, 'correct');
    await checkReaction(host, 'correct_1');
    await score(second, 100);
    await status(second, 'Верно!');
    await visible(host, '.prompt .answer');
    await click(host, 'next');
    await visible(host, '.board');
    assert.ok(await grid.evaluate(el => el === document.querySelector('.board')));
    assert.equal(await host.locator('.reaction').count(), 0);
    await status(first, 'Ведущий выбирает вопрос');
    assert.equal(await action(host, 'question').count(), 24);
    assert.deepEqual(await host.locator('.roster strong').allTextContents(), ['100', '-100']);
    console.log('Question, first buzz, lock, penalty, second chance, reveal and score passed.');

    await first.reload({ waitUntil: 'domcontentloaded' });
    await join(first, 'Саша');
    await score(first, -100);
    await status(first, 'Ведущий выбирает вопрос');
    assert.equal(await host.locator('.roster li').count(), 2);
    assert.equal(await host.locator('.roster .away').count(), 0);
    await action(host, 'question').first().click();
    await status(first, 'Можно отвечать!');
    await first.locator('#buzzer').tap();
    await textIs(host, '.roster .selected .player-name', 'Саша');
    await click(host, 'correct');
    await checkReaction(host, 'correct_2');
    await score(first, 100);
    await host.locator('.reaction').waitFor({ state: 'detached', timeout: 6000 });
    await click(host, 'next');
    console.log('F5 rejoin with retained -100 and next +200 passed.');

    await action(host, 'question').first().click();
    await Promise.all([first, second].map(p => status(p, 'Можно отвечать!')));
    await click(host, 'noAnswer');
    await visible(host, '.prompt .answer');
    await checkActions(host, ['next']);
    assert.equal(await host.locator('.reaction').count(), 0);
    for (const phone of [first, second]) {
      await status(phone, 'Вопрос закрыт');
      await score(phone, 100);
      assert.equal(await phone.isDisabled('#buzzer'), true);
    }
    await host.waitForFunction(() => window.played === 10);
    await click(host, 'next');

    await action(host, 'question').first().click();
    await status(first, 'Можно отвечать!');
    await first.locator('#buzzer').tap();
    await click(host, 'wrong');
    await score(first, -300);
    await status(second, 'Можно отвечать!');
    await textIs(host, '.retry-actions [data-action=next]', 'К табло');
    await click(host, 'next');
    await visible(host, '.board');
    await status(second, 'Ведущий выбирает вопрос');
    assert.equal(await second.isDisabled('#buzzer'), true);
    assert.equal(await host.locator('.question, .reaction').count(), 0);
    assert.equal(await action(host, 'question').count(), 21);
    console.log('No answer before first buzz, retry and direct return to the board passed.');

    await host.locator('.board button[data-row="1"][data-col="3"]').click();
    await status(first, 'Можно отвечать!');
    await first.locator('#buzzer').tap();
    await click(host, 'correct');
    await score(first, 100);
    await click(host, 'next');
    await click(host, 'finish');
    await click(host, 'results');
    await status(first, 'Игра завершена');
    await status(second, 'Игра завершена');
    assert.deepEqual([...soundFiles].sort(), ['buzz.mp3', 'correct.mp3', 'finish.mp3', 'no_answer.mp3', 'open.mp3', 'wrong.mp3']);
    await host.waitForFunction(() => window.played === 17, null, { timeout: 5000 });
    console.log('All six host MP3 cues played. No audio downloads on players.');
    await textIs(host, '.final h1', 'Ничья!');
    assert.deepEqual(await host.locator('.final .roster strong').allTextContents(), ['100', '100']);
    for (const number of [2, 3]) {
      await click(host, 'again');
      await checkPack(host, number - 1, false);
      await textIs(host, '.count', '2');
      const pack = await checkPack(host, number);
      await click(host, 'start');
      await visible(host, '.board');
      assert.deepEqual(await host.locator('.board .category').allTextContents(), pack.map(row => row.name));
      assert.equal(await action(host, 'question').count(), 25);
      await action(host, 'question').last().click();
      const question = pack.at(-1).questions.at(-1);
      await textIs(host, '.prompt p', question.text);
      await status(first, 'Можно отвечать!');
      await click(host, 'noAnswer');
      await textIs(host, '.prompt .answer', question.answer);
      await click(host, 'next');
      await click(host, 'finish');
      await click(host, 'results');
      await status(second, 'Игра завершена');
    }
    console.log('Rounds with both new packs in the same room passed.');
    await click(host, 'exit');
    await click(host, 'leave');
    await textIs(first, '[role=alert]', 'Ведущий закрыл комнату.');
    await textIs(second, '[role=alert]', 'Ведущий закрыл комнату.');
    assert.deepEqual(errors, []);
    console.log('PASS: final standings, host shutdown, all page errors checked.');
  } catch (error) {
    for (const [label, page] of pages) {
      const summary = await page.locator('#app').evaluate(app => {
        const copy = app.cloneNode(true);
        copy.querySelector('#network-status')?.remove();
        return copy.textContent;
      }, null, { timeout: 1000 }).catch(() => '');
      console.error(label, summary.trim().replace(/\s+/g,' ').replace(/\d{3} ?\d{3}/g, '<room>').slice(0,500));
    }
    throw error;
  } finally {
    const counts = {};
    for (const { host, type } of signals) {
      const key = host + ' ' + type;
      counts[key] = (counts[key] || 0) + 1;
    }
    console.log('WebSocket packets by domain:', counts);
    if (errors.length) console.log('Page errors', errors);
    await browser?.close();
    await otherBrowser?.close();
  }
}
run().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => server.close());
