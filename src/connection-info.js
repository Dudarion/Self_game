// Для сравнения сетей нужны адреса интерфейсов. Публичный адрес роутера,
// серверы STUN, адреса TURN и имена mDNS не выдаём за локальный IP.
export function privateAddress(address) {
  if (typeof address !== 'string') return '';
  const parts = address.split('.');
  if (parts.length === 4 && parts.every(n => /^\d{1,3}$/.test(n) && Number(n) <= 255)) {
    const [a, b] = parts.map(Number);
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) || (a === 169 && b === 254)) return address;
  }
  if (/^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):[0-9a-f:]+$/i.test(address)) {
    try { return new URL('http://[' + address + ']/').hostname.slice(1, -1); } catch { /* Не IPv6. */ }
  }
  return '';
}

function hostAddress(candidate) {
  const type = candidate?.candidateType ?? candidate?.type;
  return type === 'host' ? privateAddress(candidate.address || candidate.ip) : '';
}

export function localAddresses(sdp = '') {
  const result = new Set();
  for (const line of sdp.split(/\r?\n/)) {
    if (!line.startsWith('a=candidate:')) continue;
    const tokens = line.split(/\s+/);
    const address = privateAddress(tokens[4]);
    if (tokens[7] === 'host' && address) result.add(address);
  }
  return [...result];
}

async function probe() {
  // Пустой список ICE-серверов. Пробное соединение не выходит в интернет
  // и не запрашивает доступ к камере или микрофону.
  const pc = new RTCPeerConnection({ iceServers: [] });
  try {
    pc.createDataChannel('ip');
    await pc.setLocalDescription(await pc.createOffer());
    if (pc.iceGatheringState !== 'complete') {
      await new Promise(resolve => {
        const deadline = setTimeout(resolve, 2000);
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === 'complete') {
            clearTimeout(deadline);
            resolve();
          }
        };
      });
    }
    const addresses = new Set(localAddresses(pc.localDescription?.sdp));
    const ice = pc.sctp?.transport?.iceTransport;
    for (const candidate of ice?.getLocalCandidates?.() ?? []) {
      const address = hostAddress(candidate);
      if (address) addresses.add(address);
    }
    return [...addresses];
  } finally { pc.close(); }
}

export function selectedPair(stats) {
  for (const entry of stats.values()) {
    if (entry.type !== 'transport' || !entry.selectedCandidatePairId) continue;
    const pair = stats.get(entry.selectedCandidatePairId);
    if (pair) return {
      local: stats.get(pair.localCandidateId),
      remote: stats.get(pair.remoteCandidateId),
    };
  }
}

// Отдельная кнопка сохраняется при перерисовке табло и пульта.
export function connectionInfo(button) {
  let local = 'определяется…';
  let stage = '';
  let selected = '';
  let remote = '';
  let probeId = 0;
  let active;
  function paint() {
    button.textContent = ['Локальный IP ' + (selected || local), remote, stage].filter(Boolean).join(' · ');
    const summary = document.querySelector('dialog[open] .network-summary');
    if (summary) summary.textContent = button.textContent;
  }
  async function refresh() {
    const id = ++probeId;
    try {
      const addresses = await probe();
      if (id !== probeId) return;
      local = addresses.join(', ') || 'скрыт браузером';
    } catch {
      if (id !== probeId) return;
      local = 'недоступен';
    }
    paint();
  }
  function reset(text = '') {
    active?.abort();
    active = null;
    stage = text;
    remote = selected = '';
    paint();
  }
  function answered(pc) {
    const candidates = localAddresses(pc.remoteDescription?.sdp);
    if (candidates.length) remote = 'Возможный IP ведущего ' + candidates.join(', ');
    stage = 'Ведущий ответил, устанавливаем связь';
    paint();
  }
  function connected(pc) {
    reset('Ведущий подключён');
    if (!pc) return;
    active = new AbortController();
    const { signal } = active;
    const transport = pc.sctp?.transport?.iceTransport;
    async function update() {
      try {
        const pair = transport?.getSelectedCandidatePair?.() || selectedPair(await pc.getStats());
        if (!pair || signal.aborted) return;
        selected = hostAddress(pair.local);
        const host = hostAddress(pair.remote);
        remote = host ? 'Ведущий ' + host : '';
        stage = host ? 'Подключено' : 'Ведущий подключён';
        if (pair.remote?.candidateType === 'srflx' || pair.remote?.type === 'srflx') {
          stage = 'Ведущий подключён через внешний адрес';
        }
        paint();
      } catch { /* Некоторые браузеры не публикуют выбранную пару. */ }
    }
    transport?.addEventListener('selectedcandidatepairchange', update, { signal });
    pc.addEventListener('iceconnectionstatechange', update, { signal });
    update();
  }
  paint();
  refresh();
  window.addEventListener('online', refresh);
  navigator.connection?.addEventListener('change', refresh);
  function failed(text) {
    if (!text) return reset();
    stage = text;
    paint();
  }
  return { refresh, reset, answered, connected, failed };
}
