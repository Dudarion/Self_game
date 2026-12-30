import '../vendor/peerjs.min.js';

// PeerServer передаёт предложения WebRTC. TURN не используется:
// данные игры передаются непосредственно между браузерами.
const peerOptions = {
  secure: true,
  config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] },
};
const roomId = code => 'quizboom-1-' + code;
const connectionError = 'Не удалось установить связь. Проверьте интернет, код комнаты и доступ устройств друг к другу по Wi-Fi.';
const missingRoom = 'Комната не найдена. Проверьте код и убедитесь, что ведущий открыл комнату.';
const pulse = 4000;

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
  let peer, code, retry, timeout;
  let closed = false;
  let ready = false;
  let collisions = 0;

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

  function register() {
    code = String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000);
    const candidate = new window.Peer(roomId(code), peerOptions);
    peer = candidate;
    candidate.on('connection', accept);
    candidate.on('open', () => {
      if (closed || candidate !== peer) return;
      clearTimeout(timeout);
      clearTimeout(retry);
      ready = true;
      events.ready(code);
    });
    candidate.on('error', err => {
      if (closed || candidate !== peer || ready) return;
      if (err.type === 'unavailable-id' && collisions++ < 4) {
        candidate.destroy();
        register();
      } else events.error(connectionError);
    });
    candidate.on('disconnected', () => {
      if (closed || !ready || peer !== candidate) return;
      events.offline();
      clearTimeout(retry);
      retry = setTimeout(() => {
        if (!closed && candidate.disconnected && !candidate.destroyed) candidate.reconnect();
      }, 3000);
    });
  }
  timeout = setTimeout(() => events.error(connectionError), 15000);
  register();

  return {
    sync() { for (const id of links.keys()) sendState(id); },
    close() {
      closed = true;
      clearTimeout(retry);
      clearTimeout(timeout);
      for (const link of links.values()) send(link, { type: 'end' });
      setTimeout(() => peer.destroy(), 150);
    },
  };
}

export function joinServer({ code, id, name }, events) {
  let peer, link, watchdog, retry;
  let closed = false;
  let joined = false;
  let lastSeen;

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(retry);
    clearInterval(watchdog);
    send(link, { type: 'leave' });
    peer?.destroy();
  }

  function fail(message) {
    close();
    events.error(message);
  }

  function reconnect(message = connectionError) {
    if (closed || !peer) return;
    if (!joined) return fail(message);
    const previous = peer;
    peer = link = null;
    clearInterval(watchdog);
    previous.destroy();
    events.offline();
    retry = setTimeout(connect, 2000);
  }

  function check() {
    if (Date.now() - lastSeen > pulse * 4) reconnect();
  }

  function connect() {
    const current = new window.Peer('remote-' + makeId(), peerOptions);
    peer = current;
    lastSeen = Date.now();
    watchdog = setInterval(check, 1000);
    current.on('error', err => {
      if (current === peer && !link?.open) reconnect(err.type === 'peer-unavailable' ? missingRoom : connectionError);
    });
    current.on('connection', other => other.close());
    current.on('open', () => {
      if (closed || current !== peer) return;
      const channel = current.connect(roomId(code), { reliable: true, serialization: 'json' });
      link = channel;
      channel.on('open', () => send(channel, { type: 'join', id, name }));
      channel.on('data', packet => {
        if (closed || channel !== link || !packet) return;
        lastSeen = Date.now();
        if (packet.type === 'ping') send(channel, { type: 'pong' });
        if (packet.type === 'error') fail(packet.message);
        if (packet.type === 'end') fail('Ведущий закрыл комнату.');
        if (packet.type === 'state' && typeof packet.name === 'string' &&
            typeof packet.phase === 'string' && Number.isSafeInteger(packet.score) &&
            Number.isSafeInteger(packet.turn) && typeof packet.enabled === 'boolean') {
          joined = true;
          events.state(packet);
        }
      });
      const lost = () => { if (channel === link) reconnect(); };
      channel.on('close', lost);
      channel.on('error', lost);
    });
  }

  connect();
  return {
    close, check,
    buzz(turn) {
      if (!send(link, { type: 'buzz', turn })) reconnect();
    },
  };
}
