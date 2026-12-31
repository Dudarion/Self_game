const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const peerOptions = { secure: true, config: { iceServers } };
const roomId = code => 'svoya-igra-v2-' + code;
const connectionError = 'Не удалось подключиться. Проверьте код и общую сеть Wi-Fi. Если код верный, попросите ведущего нажать «Подключить вручную».';
const pulse = 4000;

// Загружаем только файлы сайта. Выполнение библиотек и открытие соединений
// откладываем до явного входа в комнату или создания сервера.
let warmed = false;
export function warmConnection() {
  if (warmed) return;
  warmed = true;
  for (const path of ['../vendor/peerjs.min.js', './rendezvous.js?v=4', '../vendor/paho-mqtt.js', './direct.js?v=4']) {
    const preload = document.createElement('link');
    preload.rel = 'modulepreload';
    preload.href = new URL(path, import.meta.url).href;
    document.head.append(preload);
  }
}

export function makeId() {
  const values = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(values, n => n.toString(16).padStart(2, '0')).join('');
}

function send(link, packet) {
  if (!link?.open) return false;
  try {
    link.send(packet);
    return true;
  } catch {
    link.close();
    return false;
  }
}

export function createServer(game, events) {
  const links = new Map();
  let peer, retry, warning;
  let closed = false;
  let peerOnline = false;
  let backupOnline = false;
  let registration;

  function accept(link) {
    let id;
    let active = true;
    let lastSeen = Date.now();
    const watchdog = setInterval(() => {
      if (Date.now() - lastSeen > 4 * pulse) {
        disconnect();
        link.close();
      } else if (id) send(link, { type: 'ping' });
    }, pulse);
    function disconnect() {
      active = false;
      clearInterval(watchdog);
      if (closed || links.get(id) !== link) return;
      links.delete(id);
      game.leave(id);
      events.update();
    }
    function reject(message) {
      active = false;
      send(link, { type: 'error', message });
      clearInterval(watchdog);
      setTimeout(() => link.close(), 1000);
    }
    link.on('close', disconnect);
    link.on('error', () => { disconnect(); link.close(); });
    link.on('data', data => {
      if (closed || !active || !data || typeof data !== 'object') return;
      lastSeen = Date.now();
      if (!id) {
        if (data.type !== 'join' || typeof data.id !== 'string' || !/^[0-9a-f]{32}$/.test(data.id)) {
          return reject('Откройте ссылку на игру заново.');
        }
        const error = game.join(data.id, data.name);
        if (error) return reject(error);
        id = data.id;
        const previous = links.get(id);
        links.set(id, link);
        previous?.close();
        events.update();
        sendState(id);
        return;
      }
      if (links.get(id) !== link) return;
      if (data.type === 'buzz') {
        if (game.buzz(id, data.turn)) events.buzz();
        else sendState(id);
      } else if (data.type === 'leave') {
        disconnect();
        link.close();
      }
    });
  }

  function sendState(id) {
    send(links.get(id), { type: 'state', ...game.stateFor(id) });
  }

  function status() {
    if (closed) return;
    if (peerOnline || backupOnline) {
      clearTimeout(warning);
      warning = null;
      events.offline(false);
    } else if (!warning) {
      warning = setTimeout(() => events.offline(true), 7000);
    }
  }

  // Открываем лобби локально. Оба способа поиска запускаются независимо,
  // поэтому у ведущего и у телефона могут быть разные сетевые ограничения.
  function register() {
    const code = String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000);
    registration?.abort();
    registration = new AbortController();
    const { signal } = registration;
    backupOnline = peerOnline = false;
    events.ready(code);
    status();

    import('./rendezvous.js?v=4').then(({ watchRoom }) =>
      watchRoom(signal, code, iceServers, accept, online => {
        if (signal.aborted) return;
        backupOnline = online;
        status();
      })
    ).catch(status);

    async function listen() {
      if (signal.aborted) return;
      const lost = () => {
        if (signal.aborted) return;
        peerOnline = false;
        status();
        clearTimeout(retry);
        retry = setTimeout(() => {
          if (peer?.disconnected && !peer.destroyed) peer.reconnect();
          else if (!peer || peer.destroyed) listen();
        }, 12000);
      };
      try {
        await import('../vendor/peerjs.min.js');
        if (signal.aborted) return;
        const candidate = new window.Peer(roomId(code), peerOptions);
        peer = candidate;
        candidate.on('connection', accept);
        candidate.on('open', () => {
          if (signal.aborted || peer !== candidate) return;
          clearTimeout(retry);
          peerOnline = true;
          status();
        });
        candidate.on('disconnected', lost);
        candidate.on('error', error => {
          if (signal.aborted || peer !== candidate || peerOnline) return;
          if (error.type === 'unavailable-id' && !game.players.size && game.phase === 'lobby') {
            clearTimeout(retry);
            register();
            candidate.destroy();
          } else lost();
        });
      } catch { lost(); }
    }
    listen();
  }
  register();

  return {
    accept,
    sync() { for (const id of links.keys()) sendState(id); },
    close() {
      closed = true;
      clearTimeout(retry);
      clearTimeout(warning);
      registration.abort();
      for (const link of links.values()) send(link, { type: 'end' });
      setTimeout(() => {
        for (const link of links.values()) link.close();
        peer?.destroy();
      }, 200);
    },
  };
}

export function joinServer({ code, id, name, manualLink }, events) {
  let link, peer, watchdog, retry, attempt;
  let closed = false;
  let joined = false;
  let answered = false;
  let lastSeen;

  function stop() {
    attempt?.abort();
    const previous = link;
    link = null;
    previous?.close();
    peer?.destroy();
    peer = null;
    clearTimeout(retry);
    clearInterval(watchdog);
  }

  function close() {
    if (closed) return;
    closed = true;
    send(link, { type: 'leave' });
    stop();
  }

  function fail(message, stage) {
    close();
    events.error(message, stage);
  }

  function reconnect() {
    if (closed || (attempt.signal.aborted && !link)) return;
    if (joined && manualLink) return fail('Связь прервалась. Попросите ведущего создать новое приглашение.', 'Нет связи');
    if (!joined) {
      if (answered) return fail(
        'Ведущий ответил, но прямое соединение не открылось. Проверьте доступ браузера к локальной сети и изоляцию устройств в настройках Wi-Fi.',
        'Сбой прямой связи'
      );
      return fail(connectionError, 'Нет ответа от ведущего');
    }
    stop();
    events.offline();
    retry = setTimeout(connect, 2000);
  }

  function check() {
    // У резервного канала есть время собрать ICE-адреса и дождаться ответа.
    if (Date.now() - lastSeen > (!link && answered ? 26000 : pulse * 4)) reconnect();
  }

  function connect() {
    attempt = new AbortController();
    const { signal } = attempt;
    answered = false;
    lastSeen = Date.now();
    watchdog = setInterval(check, 1000);

    function watch(pc) {
      if (!pc || signal.aborted) return;
      const progress = () => {
        if (signal.aborted || !pc.remoteDescription) return;
        answered = true;
        events.answered(pc);
      };
      pc.addEventListener('signalingstatechange', progress, { signal });
      pc.addEventListener('iceconnectionstatechange', progress, { signal });
      progress();
    }

    // Первая открывшаяся линия выигрывает. Только после этого отправляем
    // имя и идентификатор. Вторая попытка не может вытеснить первую.
    function attach(channel, viaPeer = false) {
      if (signal.aborted || closed) return channel.close();
      link = channel;
      attempt.abort();
      if (!viaPeer) {
        peer?.destroy();
        peer = null;
      }
      lastSeen = Date.now();
      let accepted = false;
      channel.on('data', packet => {
        if (closed || channel !== link || !packet) return;
        lastSeen = Date.now();
        if (packet.type === 'ping') send(channel, { type: 'pong' });
        if (packet.type === 'error') fail(packet.message);
        if (packet.type === 'end') fail('Ведущий закрыл комнату.');
        if (packet.type === 'state' && typeof packet.name === 'string' &&
            typeof packet.phase === 'string' && Number.isSafeInteger(packet.score) &&
            Number.isSafeInteger(packet.turn) && typeof packet.enabled === 'boolean') {
          if (!accepted) {
            accepted = true;
            events.connected(channel.peerConnection);
          }
          joined = true;
          events.state(packet);
        }
      });
      const lost = () => { if (channel === link) reconnect(); };
      channel.on('close', lost);
      channel.on('error', lost);
      if (!send(channel, { type: 'join', id, name })) reconnect();
    }
    if (manualLink) return attach(manualLink);

    // У каждого способа поиска свой сетевой маршрут и свои таймауты.
    // Запускаем оба сразу, а attach отменит проигравшую попытку.
    import('./rendezvous.js?v=4').then(({ dialRoom }) => {
      if (!signal.aborted) return dialRoom(signal, code, iceServers, attach, watch);
    }).catch(() => { /* PeerJS продолжает подключение. */ });
    import('../vendor/peerjs.min.js').then(() => {
      if (signal.aborted) return;
      const current = new window.Peer('remote-' + makeId(), peerOptions);
      peer = current;
      current.on('connection', other => other.close());
      current.on('open', () => {
        if (signal.aborted) return;
        const channel = current.connect(roomId(code), { reliable: true, serialization: 'json' });
        if (!channel) return;
        watch(channel.peerConnection);
        channel.on('open', () => attach(channel, true));
      });
    }).catch(() => { /* MQTT продолжает подключение. */ });
  }

  connect();
  return {
    close, check,
    buzz(turn) {
      if (!send(link, { type: 'buzz', turn })) reconnect();
    },
  };
}
