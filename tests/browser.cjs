// npm run test:browser [URL] — изолированные контексты, настоящие PeerJS и WebRTC.
const { chromium } = require('playwright-core');
const http = require('node:http');
const path = require('node:path');
const { readFile } = require('node:fs/promises');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const contentTypes = {
  '.js': 'application/javascript', '.html': 'text/html', '.css': 'text/css',
  '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const server = http.createServer(async (req, res) => {
  try {
    let file = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
    const type = contentTypes[path.extname(file)];
    if (!type || !/^(?:index\.html|style\.css|(?:src|vendor|assets|examples)\/[\w.-]+)$/.test(file)) {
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
async function success(page, selector) {
  await visible(page, selector + ', [role=alert]');
  const alert = page.locator('[role=alert]');
  if (await alert.isVisible()) throw new Error(await alert.innerText());
}
async function textIs(page, selector, value) {
  await page.waitForFunction(([selector, value]) => document.querySelector(selector)?.textContent.trim() === value, [selector, value]);
}
const status = (p, value) => textIs(p, '.remote p', value);
const score = (p, value) => textIs(p, '.remote strong', String(value));

async function run() {
  const url = process.argv[2] || await localURL();
  const origin = new URL(url).origin;
  const pages = [];
  const errors = [];
  const signals = [];
  let browser, otherBrowser;
  try {
    browser = await chromium.launch({ channel: 'chrome' });
    if (process.env.TEST_EDGE) {
      otherBrowser = await chromium.launch({ channel: 'msedge' });
      console.log('Edge', otherBrowser.version());
    }
    console.log('Chrome', browser.version(), origin);
    async function open(label, mobile = false, src = url) {
      const instance = (otherBrowser && label === 'player-2') ? otherBrowser : browser;
      const context = await instance.newContext({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        hasTouch: mobile, isMobile: mobile, locale: 'ru-RU',
      });
      await context.route('**/*', route => {
        const target = new URL(route.request().url());
        return (target.origin === origin || target.hostname === '0.peerjs.com') ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      pages.push([label, page]);
      page.setDefaultTimeout(22000);
      page.on('pageerror', e => errors.push([label, e.message]));
      page.on('websocket', ws => {
        console.log(label, 'WebSocket', new URL(ws.url()).hostname);
        ws.on('framereceived', ({payload}) => {
          try { signals.push(JSON.parse(payload).type); } catch {}
        });
        ws.on('socketerror', error => console.error(label, 'WebSocket error', error));
      });
      page.on('console', message => {
        if (message.type() === 'error') {
          console.error(label, message.text().replace(/wss:[^\s]+/g, 'wss:<hidden>'));
        }
      });
      await page.goto(src, { waitUntil: 'domcontentloaded' });
      return page;
    }
    const host = await open('host');
    await click(host, 'host');
    await success(host, '.invitation strong');
    const room = (await host.locator('.invitation strong').textContent()).replace(/\D/g,'');
    assert.match(room, /^\d{6}$/);
    assert.equal(await host.locator('.qr svg').count(), 1);
    assert.equal(await action(host, 'start').isEnabled(), false);
    console.log('Room created, QR rendered.');

    await click(host, 'example');
    await success(host, '#drop.loaded');
    assert.match(await host.locator('#drop').textContent(), /25/);
    await host.locator('#file').setInputFiles(path.join(root,'examples','quiz.xlsx'));
    await textIs(host, '#drop.loaded b', 'quiz.xlsx');
    console.log('Demo and file upload passed.');
    async function join(page, name, manual = false) {
      await visible(page, '#name');
      if (manual) {
        await page.fill('#name', name);
        await page.fill('#code', room);
      }
      assert.equal(await page.inputValue('#code'), room);
      if (!await page.inputValue('#name')) await page.fill('#name', name);
      assert.equal(await page.inputValue('#name'), name);
      await page.locator('#join button[type=submit]').tap();
      await success(page, '.remote h1');
      await textIs(page, '.remote h1', name);
    }

    const first = await open('player-1', true);
    await join(first, 'Саша', true);
    const second = await open('player-2', true, url + '?room=' + room);
    await join(second, 'Оля');
    await textIs(host, '.count', '2');
    await status(first, 'Ждём начала игры');
    await status(second, 'Ждём начала игры');
    assert.equal(await first.isDisabled('#buzzer'), true);
    assert.equal(await second.isDisabled('#buzzer'), true);
    console.log('Two players joined through code and invitation link.');

    await click(host, 'start');
    await visible(host, '.board');
    assert.equal(await action(host, 'question').count(), 25);
    await status(first, 'Ведущий выбирает вопрос');
    await action(host, 'question').first().click();
    await status(first, 'Открываем вопрос…');
    assert.equal(await first.isDisabled('#buzzer'), true);
    await Promise.all([first, second].map(p => status(p, 'Можно отвечать!')));
    const question = await host.locator('.prompt p').textContent();
    for (const p of [first, second]) assert.equal((await p.locator('body').textContent()).includes(question), false);
    await first.locator('#buzzer').tap();
    await textIs(host, '.roster .selected .player-name', 'Саша');
    await status(first, 'Вы отвечаете!');
    await status(second, 'Отвечает другой игрок');
    assert.equal(await second.isDisabled('#buzzer'), true);
    await click(host, 'wrong');
    await score(first, -100);
    await status(first, 'Ждём следующего вопроса');
    assert.equal(await first.isDisabled('#buzzer'), true);
    await status(second, 'Можно отвечать!');
    await second.locator('#buzzer').tap();
    await textIs(host, '.roster .selected .player-name', 'Оля');
    await click(host, 'correct');
    await score(second, 100);
    await status(second, 'Верно!');
    await visible(host, '.prompt .answer');
    await click(host, 'next');
    await visible(host, '.board');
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
    await score(first, 100);
    await click(host, 'next');
    console.log('F5 rejoin with retained -100 and next +200 passed.');

    await click(host, 'finish');
    await click(host, 'results');
    await status(first, 'Игра завершена');
    await status(second, 'Игра завершена');
    await textIs(host, '.final h1', 'Ничья!');
    assert.deepEqual(await host.locator('.final .roster strong').allTextContents(), ['100', '100']);
    await click(host, 'exit');
    await click(host, 'leave');
    await textIs(first, '[role=alert]', 'Ведущий закрыл комнату.');
    await textIs(second, '[role=alert]', 'Ведущий закрыл комнату.');
    assert.deepEqual(errors, []);
    assert.ok(signals.filter(type => type === 'OFFER').length >= 3);
    assert.ok(signals.filter(type => type === 'ANSWER').length >= 3);
    console.log('PASS: final standings, host shutdown, all page errors checked.');
  } catch (error) {
    for (const [label, page] of pages) {
      console.error(label, (await page.locator('#app').textContent({timeout: 1000}).catch(()=>'')).trim().replace(/\s+/g,' ').replace(/\d{3} ?\d{3}/g, '<room>').slice(0,500));
    }
    throw error;
  } finally {
    console.log('WebSocket packet types:', signals.reduce((counts, key) => ({...counts, [key]: (counts[key] ?? 0) + 1}), {}));
    if (errors.length) console.log('Page errors', errors);
    await browser?.close();
    await otherBrowser?.close();
  }
}
run().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => server.close());
