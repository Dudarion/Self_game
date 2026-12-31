import '../vendor/paho-mqtt.js';
import { makeOffer, makeAnswer } from './direct.js?v=4';

// Брокеры независимы. Для связи достаточно одного общего брокера.
const brokers = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

// Публичному брокеру не отправляем код комнаты и открытый SDP.
// Короткий код предназначен для компании друзей, это не пароль для секретных данных.
async function roomKeys(code) {
  const subtle = crypto.subtle;
  const password = await subtle.importKey('raw', encoder.encode(code), 'PBKDF2', false, ['deriveBits']);
  const material = await subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', iterations: 120000, salt: encoder.encode('svoya-igra/v2'),
  }, password, 512);
  const topic = 'svoya/v2/' + hex(new Uint8Array(material, 0, 16)) + '/';
  const key = await subtle.importKey('raw', material.slice(32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    topic,
    async seal(message) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(message)));
      const bytes = new Uint8Array(iv.length + data.byteLength);
      bytes.set(iv);
      bytes.set(new Uint8Array(data), iv.length);
      return bytes;
    },
    async read(bytes) {
      const iv = bytes.slice(0, 12);
      const data = await subtle.decrypt({ name: 'AES-GCM', iv }, key, bytes.slice(12));
      return JSON.parse(decoder.decode(data));
    },
  };
}

function subscribe(signal, keys, suffix, receive, status) {
  const active = new Set();
  function publish(destination, bytes) {
    for (const client of active) {
      try { client.send(keys.topic + destination, bytes, 0, false); } catch { /* Переподключение при обрыве сокета. */ }
    }
  }
  for (const url of brokers) {
    const client = new Paho.Client(url, hex(crypto.getRandomValues(new Uint8Array(11))));
    let retry;
    const lost = () => {
      active.delete(client);
      if (signal.aborted) return;
      status(active.size > 0);
      clearTimeout(retry);
      retry = setTimeout(connect, 8000);
    };
    client.onConnectionLost = lost;
    client.onMessageArrived = async message => {
      if (message.retained || signal.aborted || message.payloadBytes.byteLength > 16384) return;
      try {
        const packet = await keys.read(new Uint8Array(message.payloadBytes));
        if (signal.aborted || typeof packet.sdp !== 'string' || !/^[a-f0-9]{32}$/.test(packet.id)) return;
        await receive(packet, publish);
      } catch {
        // Чужое или повреждённое сообщение в публичном канале.
      }
    };
    function disconnect() {
      clearTimeout(retry);
      if (client.isConnected()) client.disconnect();
    }
    function connect() {
      if (signal.aborted) return;
      try {
        client.connect({
          useSSL: true, mqttVersion: 4, cleanSession: true, timeout: 7, keepAliveInterval: 30,
          onFailure: lost,
          onSuccess() {
            if (signal.aborted) return disconnect();
            client.subscribe(keys.topic + suffix, {
              timeout: 5, onFailure: disconnect,
              onSuccess() {
                if (signal.aborted) return disconnect();
                active.add(client);
                status(true);
              },
            });
          },
        });
      } catch { lost(); }
    }
    signal.addEventListener('abort', disconnect, { once: true });
    connect();
  }
  return publish;
}

// MQTT работает без гарантии доставки, сразу по двум маршрутам. Первый пакет
// содержит SDP, каждый следующий повторяет его и все поздние ICE-кандидаты.
// Поэтому потеря или перестановка пакетов не требует нового соединения.
function exchange(signal, keys, id, pc, send) {
  const seen = new Set();
  const candidates = [];
  let sdp, bytes, timer;
  const active = () => !signal.aborted && !['connected', 'failed', 'closed'].includes(pc.connectionState);

  function repeat() {
    if (active() && bytes) send(bytes);
  }
  function schedule() {
    if (timer || !active()) return;
    // Собираем близкие события интерфейсов в один пакет, не ждём ответа STUN.
    timer = setTimeout(async () => {
      timer = null;
      if (!active()) return;
      sdp ??= pc.localDescription.sdp;
      const count = candidates.length;
      const next = await keys.seal({ id, sdp, trickle: true, candidates }).catch(() => null);
      if (!next) return;
      if (count !== candidates.length) return;
      bytes = next;
      repeat();
    }, 25);
  }
  if (pc.iceGatheringState !== 'complete') {
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate || !active()) {
        pc.onicecandidate = null;
        return;
      }
      if (!sdp || !candidate.candidate) return;
      candidates.push(candidate.toJSON());
      schedule();
    };
  }
  schedule();

  function receive(packet) {
    if (!active() || !Array.isArray(packet.candidates)) return;
    for (const candidate of packet.candidates) {
      const line = candidate?.candidate;
      if (typeof line !== 'string' || seen.has(line) || seen.size >= 64) continue;
      seen.add(line);
      pc.addIceCandidate(candidate).catch(() => { /* Другие маршруты ещё проверяются. */ });
    }
  }
  return { receive, repeat };
}

export async function watchRoom(signal, code, iceServers, onChannel, status) {
  const keys = await roomKeys(code);
  if (signal.aborted) return;
  const requests = new Map();
  signal.addEventListener('abort', () => {
    for (const request of requests.values()) {
      if (!request.open) request.connection?.close();
    }
    requests.clear();
  }, { once: true });
  subscribe(signal, keys, 'offers', async (packet, publish) => {
    const { id, sdp, trickle } = packet;
    // Одно предложение может прийти через оба брокера. Создаём только один ответ.
    const known = requests.get(id);
    if (known) {
      const updates = await known.pending;
      updates?.receive(packet);
      updates?.repeat();
      return;
    }
    if (requests.size >= 64) return;
    const request = {};
    requests.set(id, request);
    setTimeout(() => requests.delete(id), 26000);
    request.pending = makeAnswer(sdp, link => {
      request.open = true;
      if (signal.aborted) link.close();
      else onChannel(link);
    }, 22000, iceServers, { trickle: trickle === true }).then(connection => {
      if (signal.aborted) return connection.close();
      request.connection = connection;
      return exchange(signal, keys, id, connection.peerConnection, bytes => publish(id, bytes));
    });
    const updates = await request.pending;
    updates?.receive(packet);
  }, status);
}

export async function dialRoom(signal, code, iceServers, onChannel, watch) {
  const id = hex(crypto.getRandomValues(new Uint8Array(16)));
  let connected = false;
  const offerReady = makeOffer(link => {
    connected = true;
    if (signal.aborted) link.close();
    else onChannel(link);
  }, 22000, iceServers, { trickle: true });
  const [offer, keys] = await Promise.all([offerReady, roomKeys(code)]);
  if (signal.aborted) return offer.close();
  watch(offer.peerConnection);
  signal.addEventListener('abort', () => { if (!connected) offer.close(); }, { once: true });

  // При смене брокера или повторе сообщения устанавливаем SDP лишь один раз.
  let accepting, updates;
  const publish = subscribe(signal, keys, id, async packet => {
    if (packet.id !== id) return;
    accepting ??= offer.accept(packet.sdp).catch(error => {
      accepting = null;
      throw error;
    });
    await accepting;
    updates.receive(packet);
  }, online => { if (online) updates?.repeat(); });
  updates = exchange(signal, keys, id, offer.peerConnection, bytes => publish('offers', bytes));
  const timer = setInterval(updates.repeat, 3000);
  signal.addEventListener('abort', () => clearInterval(timer), { once: true });
}
