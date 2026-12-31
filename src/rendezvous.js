import '../vendor/paho-mqtt.js';
import { makeOffer, makeAnswer } from './direct.js?v=3';

// Брокеры независимы. Ведущий слушает оба, а пульт обращается к ним,
// только если PeerJS не установил прямое соединение достаточно быстро.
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
  subscribe(signal, keys, 'offers', async ({ id, sdp }, publish) => {
    // Одно предложение может прийти через оба брокера. Создаём только один ответ.
    const known = requests.get(id);
    if (known) {
      if (known.response) publish(id, known.response);
      return;
    }
    if (requests.size >= 64) return;
    const request = {};
    requests.set(id, request);
    setTimeout(() => requests.delete(id), 26000);
    const connection = await makeAnswer(sdp, link => {
      request.open = true;
      if (signal.aborted) link.close();
      else onChannel(link);
    }, 22000, iceServers);
    if (signal.aborted) return connection.close();
    if (!request.open) request.connection = connection;
    request.response = await keys.seal({ id, sdp: connection.sdp });
    if (!signal.aborted) publish(id, request.response);
  }, status);
}

export async function dialRoom(signal, code, iceServers, onChannel, watch) {
  const id = hex(crypto.getRandomValues(new Uint8Array(16)));
  let connected = false;
  const offer = await makeOffer(link => {
    connected = true;
    if (signal.aborted) link.close();
    else onChannel(link);
  }, 22000, iceServers);
  if (signal.aborted) return offer.close();
  watch(offer.peerConnection);
  signal.addEventListener('abort', () => { if (!connected) offer.close(); }, { once: true });
  const keys = await roomKeys(code);
  const bytes = await keys.seal({ id, sdp: offer.sdp });
  if (signal.aborted) return;
  let answered = false;
  const announce = () => { if (!answered) publish('offers', bytes); };
  const publish = subscribe(signal, keys, id, async packet => {
    if (packet.id !== id || answered) return;
    answered = true;
    await offer.accept(packet.sdp);
  }, online => { if (online) announce(); });
  const timer = setInterval(announce, 3000);
  signal.addEventListener('abort', () => clearInterval(timer), { once: true });
}
