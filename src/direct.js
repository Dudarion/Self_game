/** Канал WebRTC с тем же интерфейсом для игровой логики, что и у PeerJS. */
function directLink(pc, channel) {
  const handlers = {};
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    channel.close();
    pc.close();
    handlers.close?.();
  }
  channel.onclose = channel.onerror = close;
  pc.onconnectionstatechange = () => {
    if (['failed', 'closed'].includes(pc.connectionState)) close();
  };
  channel.onmessage = ({ data }) => {
    if (typeof data !== 'string' || data.length > 4096) return;
    let message;
    try { message = JSON.parse(data); } catch { return; }
    handlers.data?.(message);
  };
  return {
    peerConnection: pc,
    get open() { return channel.readyState === 'open'; },
    on(type, listener) { handlers[type] = listener; },
    send(message) { channel.send(JSON.stringify(message)); },
    close,
  };
}

// Ручным кодам нужен законченный SDP. По MQTT можно начать подключение
// сразу и передать остальные ICE-кандидаты по мере обнаружения.
async function describe(remote, onChannel, lifetime, iceServers, trickle) {
  const pc = new RTCPeerConnection({ iceServers });
  const close = () => {
    clearTimeout(deadline);
    pc.close();
  };
  const deadline = setTimeout(close, lifetime);
  let attached = false;
  function attach(channel) {
    if (attached || channel.label !== 'game') return channel.close();
    attached = true;
    const link = directLink(pc, channel);
    function open() {
      channel.onopen = null;
      clearTimeout(deadline);
      onChannel(link);
    }
    if (link.open) open();
    else channel.onopen = open;
  }
  try {
    if (remote) {
      pc.ondatachannel = event => attach(event.channel);
      await pc.setRemoteDescription({ type: 'offer', sdp: remote });
    } else {
      attach(pc.createDataChannel('game'));
    }
    await pc.setLocalDescription(remote ? await pc.createAnswer() : await pc.createOffer());
    if (!trickle && pc.iceGatheringState !== 'complete') {
      await new Promise(resolve => {
        const timeout = setTimeout(resolve, 1800);
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === 'complete') {
            clearTimeout(timeout);
            resolve();
          }
        };
      });
    }
    pc.onicegatheringstatechange = null;
    return {
      peerConnection: pc,
      sdp: pc.localDescription.sdp,
      accept(sdp) { return pc.setRemoteDescription({ type: 'answer', sdp }); },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}

export function makeOffer(onChannel, lifetime = 22000, iceServers = [], { trickle = false } = {}) {
  return describe(null, onChannel, lifetime, iceServers, trickle);
}

export function makeAnswer(sdp, onChannel, lifetime = 22000, iceServers = [], { trickle = false } = {}) {
  if (!sdp) throw new Error('Пустое приглашение');
  return describe(sdp, onChannel, lifetime, iceServers, trickle);
}
