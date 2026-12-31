import assert from 'node:assert/strict';
import test from 'node:test';
import { localAddresses, privateAddress, selectedPair } from '../src/connection-info.js';

test('Для сравнения сетей показываем только адреса локальных интерфейсов', () => {
  for (const address of ['10.0.0.8', '172.16.0.1', '172.31.5.13', '192.168.10.8', '169.254.1.1', 'fd12::2', 'fe80::a']) {
    assert.equal(privateAddress(address), address);
  }
  for (const address of ['127.0.0.1', '192.168.1.256', '172.32.0.2', '172.15.0.1', '203.0.113.1',
    '0.0.0.0', 'abc.local', '::', '::1', '2001:db8::1', 'fd00::::', null, undefined]) {
    assert.equal(privateAddress(address), '');
  }
});

test('Несколько интерфейсов без дублей, имён mDNS и адресов роутера или ретранслятора', () => {
  const sdp = [
    'v=0',
    'a=candidate:1 1 UDP 12 192.168.2.3 5599 typ host',
    'a=candidate:2 1 TCP 10 192.168.2.3 9 typ host tcptype active',
    'a=candidate:3 1 UDP 12 10.10.0.4 5555 typ host',
    'a=candidate:4 1 UDP 12 10.1.0.9 5001 typ srflx raddr 0.0.0.0 rport 0',
    'a=candidate:5 1 UDP 12 10.1.0.8 5001 typ relay',
    'a=candidate:6 1 UDP 12 machine.local 5001 typ host',
  ].join('\r\n');
  assert.deepEqual(localAddresses(sdp), ['192.168.2.3', '10.10.0.4']);
  assert.deepEqual(localAddresses(), []);
});

test('Путь определяется по выбранной паре, даже если доступно несколько', () => {
  const stats = new Map([
    ['transport', { type: 'transport', selectedCandidatePairId: 'used' }],
    ['unused', { type: 'candidate-pair', state: 'succeeded' }],
    ['used', { type: 'candidate-pair', localCandidateId: 'local', remoteCandidateId: 'remote' }],
    ['local', { address: '10.10.1.2' }],
    ['remote', { address: '10.10.1.3' }],
  ]);
  assert.deepEqual(selectedPair(stats), { local: stats.get('local'), remote: stats.get('remote') });
  stats.delete('transport');
  assert.equal(selectedPair(stats), undefined);
});
