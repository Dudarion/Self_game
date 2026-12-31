import qrcode from '../vendor/qrcode.js';
import { makeOffer, makeAnswer } from './direct.js?v=4';

const lifetime = 3 * 60_000;
const maxBytes = 32 * 1024;

// Первые два знака обозначают тип сообщения (offer/answer) и сжатие (0/1).
async function encodeSDP(sdp, type, compress) {
  let bytes = new TextEncoder().encode(sdp);
  if (bytes.length > maxBytes) throw new Error();
  let flag = '0';
  if (compress && window.CompressionStream && window.DecompressionStream) {
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
      bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      flag = '1';
    } catch { /* Можно передать исходное описание без сжатия. */ }
  }
  return type + flag + btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function decodeSDP(code, type) {
  if (code.length > 45_000 || code[0] !== type || !/^[oa][01][\w-]+$/.test(code)) throw new Error();
  const raw = atob(code.slice(2).replaceAll('-', '+').replaceAll('_', '/'));
  const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
  if (bytes.length > maxBytes) throw new Error();
  if (code[1] === '0') return new TextDecoder().decode(bytes);

  // Ссылка и вставленный текст приходят извне. Ограничиваем и распакованный объём.
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  const reader = stream.getReader();
  const result = new Uint8Array(maxBytes);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder().decode(result.subarray(0, length));
    if (length + value.length > maxBytes) {
      await reader.cancel();
      throw new Error();
    }
    result.set(value, length);
    length += value.length;
  }
}

function showQR(container, url) {
  try {
    const qr = qrcode(0, 'L');
    qr.addData(url);
    qr.make();
    container.innerHTML = qr.createSvgTag({ scalable: true, margin: 8 });
  } catch {
    container.textContent = 'Ссылка слишком длинная для QR-кода. Скопируйте её и передайте игроку.';
  }
}

function manual(dialog, { code, offer, onChannel, onCancel }) {
  const host = code !== undefined;
  dialog.innerHTML = `<form class="manual-form">
    <h2>Прямое подключение</h2>
    <div class="manual-body" hidden>
      ${host ? `<p>Покажите QR-код одному игроку или отправьте ему ссылку. На подключение есть 3 минуты.</p>
        <div class="manual-qr" aria-label="QR-код для одного игрока"></div>
        <input class="manual-url" aria-label="Ссылка для игрока" readonly>
        <div class="manual-links">
          <button type="button" class="link manual-copy">Копировать ссылку</button>
          <button type="button" class="link manual-plain" hidden>Без сжатия</button>
        </div>
        <label>Ответный код от игрока
          <input class="manual-answer" placeholder="Вставьте код из сообщения" required
            autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="45000">
        </label>` : `<p>Скопируйте ответный код и отправьте его ведущему в мессенджере. Вернитесь в эту вкладку и дождитесь подключения.</p>
        <textarea class="manual-code" aria-label="Ответный код" rows="3" readonly></textarea>
        <button type="button" class="btn primary manual-copy">Копировать код</button>`}
    </div>
    <p class="manual-status" role="status">Готовим подключение…</p>
    <div class="confirm">
      <button type="button" class="subtle manual-cancel">Отмена</button>
      ${host ? '<button class="btn primary manual-accept" hidden>Подключить</button>' : ''}
    </div>
  </form>`;
  const form = dialog.firstElementChild;
  const find = name => form.querySelector('.manual-' + name);
  const field = find(host ? 'url' : 'code');
  const status = find('status');
  const submit = find('accept');
  let pending, stopped = false;
  const active = () => !stopped && dialog.open && form.isConnected;
  const timer = setTimeout(() => fail(host
    ? 'Время истекло. Закройте окно и создайте новую ссылку.'
    : 'Время истекло. Попросите ведущего показать новый QR-код.'), lifetime);

  function finish(link) {
    clearTimeout(timer);
    stopped = true;
    dialog.removeEventListener('close', closed);
    if (form.isConnected) {
      dialog.close();
      form.remove();
    }
    if (link) onChannel(link);
    else {
      pending?.close();
      onCancel?.();
    }
  }
  function closed() {
    if (!dialog.open || !form.isConnected) finish();
  }
  function fail(message) {
    if (!active()) return;
    clearTimeout(timer);
    stopped = true;
    pending?.close();
    pending = null;
    find('body').hidden = true;
    if (submit) submit.hidden = true;
    find('cancel').textContent = 'Закрыть';
    status.textContent = message;
  }

  find('cancel').onclick = () => finish();
  dialog.addEventListener('close', closed);
  dialog.showModal();
  find('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(field.value);
      status.textContent = host ? 'Ссылка скопирована.' : 'Код скопирован. Отправьте его ведущему.';
    } catch {
      field.focus();
      field.select();
      status.textContent = 'Скопируйте выделенный текст вручную.';
    }
  };

  async function prepare() {
    const connected = link => active() ? finish(link) : link.close();
    const sdp = host ? null : await decodeSDP(offer, 'o');
    if (!active()) return;
    pending = host ? await makeOffer(connected, lifetime) : await makeAnswer(sdp, connected, lifetime);
    if (!active()) return pending.close();
    const token = await encodeSDP(pending.sdp, host ? 'o' : 'a', host || offer[1] === '1');
    if (!active()) return;
    find('body').hidden = false;
    status.textContent = '';
    if (!host) {
      field.value = token;
      return;
    }

    const setLink = value => {
      field.value = location.origin + location.pathname + '?room=' + code + '#direct=' + value;
      showQR(find('qr'), field.value);
    };
    setLink(token);
    const plain = find('plain');
    plain.hidden = token[1] === '0';
    plain.onclick = async () => {
      setLink(await encodeSDP(pending.sdp, 'o', false));
      plain.hidden = true;
      status.textContent = 'Передайте игроку обновлённую ссылку.';
    };
    submit.hidden = false;
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled || !active()) return;
      submit.disabled = true;
      const input = find('answer');
      try {
        const answer = await decodeSDP(input.value.replace(/\s/g, ''), 'a');
        if (!active()) return;
        await pending.accept(answer);
        input.readOnly = true;
        status.textContent = 'Ждём подключения. Попросите игрока вернуться в игру.';
      } catch {
        if (!active()) return;
        submit.disabled = false;
        status.textContent = 'Не удалось прочитать ответный код. Вставьте его целиком.';
        input.select();
      }
    };
  }
  prepare().catch(() => fail(host
    ? 'Не удалось создать ссылку. Проверьте доступ браузера к локальной сети.'
    : 'Не удалось открыть приглашение. Попросите ведущего создать новую ссылку без сжатия.'));
}

export function showManualHost(dialog, code, onChannel) {
  manual(dialog, { code, onChannel });
}

export function showManualPlayer(dialog, offerFragment, onChannel, onCancel) {
  manual(dialog, { offer: offerFragment, onChannel, onCancel });
}
