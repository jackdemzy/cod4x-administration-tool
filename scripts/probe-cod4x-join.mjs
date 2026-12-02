#!/usr/bin/env node
// Phase J follow-up (client join): asks a running CoD4x server the first questions a game client asks
// when it joins (getinfo, getstatus, getchallenge) and prints what comes back. If the server answers
// all three on 127.0.0.1, the server side of the handshake works and a "Server connection timed out"
// in the game comes from the client or a later step (authentication, downloads). Read-only: it sends
// three connectionless packets and never sends a password.
//
//   node scripts/probe-cod4x-join.mjs [--host 127.0.0.1] [--port 28960] [--timeout 2000]
import dgram from 'node:dgram';
import { pathToFileURL } from 'node:url';

const OOB = Buffer.from([0xff, 0xff, 0xff, 0xff]);
export const PROBES = [
  { name: 'getinfo', packet: 'getinfo probe', expect: 'infoResponse' },
  { name: 'getstatus', packet: 'getstatus', expect: 'statusResponse' },
  // A legacy CoD4 client sends `getchallenge 0 "<guid>"`; CoD4x answers with challengeResponse.
  { name: 'getchallenge', packet: 'getchallenge 0 "0"', expect: 'challengeResponse' },
];

function printable(buffer) {
  return buffer.subarray(buffer.subarray(0, 4).equals(OOB) ? 4 : 0).toString('latin1').replace(/[^\x20-\x7e\n]/g, '.').slice(0, 400);
}

export async function probe({ host = '127.0.0.1', port = 28960, timeoutMs = 2000, packet }) {
  const socket = dgram.createSocket(host.includes(':') ? 'udp6' : 'udp4');
  try {
    return await new Promise(resolve => {
      const timer = setTimeout(() => resolve({ answered: false, text: '' }), timeoutMs);
      socket.on('message', message => { clearTimeout(timer); resolve({ answered: true, text: printable(message) }); });
      socket.on('error', error => { clearTimeout(timer); resolve({ answered: false, text: '', error: error.code || error.message }); });
      socket.send(Buffer.concat([OOB, Buffer.from(packet, 'latin1')]), port, host);
    });
  } finally { socket.close(); }
}

export async function run({ host, port, timeoutMs, log = console.log }) {
  const results = [];
  for (const entry of PROBES) {
    const result = await probe({ host, port, timeoutMs, packet: entry.packet });
    const ok = result.answered && result.text.startsWith(entry.expect);
    results.push({ name: entry.name, ok, ...result });
    log(`${ok ? 'PASS' : 'FAIL'} ${entry.name}: ${result.answered ? result.text.split('\n')[0] : `no answer within ${timeoutMs} ms${result.error ? ` (${result.error})` : ''}`}`);
  }
  const ok = results.every(result => result.ok);
  log(ok
    ? `Server ${host}:${port} answers the join handshake. A timeout in the game then comes from the client or a later step: try the game console after /connect, and an official CoD4x client.`
    : `Server ${host}:${port} does not answer every join question. Send this output and the server console after a /connect attempt.`);
  return { ok, results };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const option = (name, fallback) => { const index = process.argv.indexOf(name); return index > 0 ? process.argv[index + 1] : fallback; };
  const port = Number(option('--port', '28960')), timeoutMs = Number(option('--timeout', '2000'));
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !(timeoutMs > 0)) { console.error('usage: node scripts/probe-cod4x-join.mjs [--host 127.0.0.1] [--port 28960] [--timeout 2000]'); process.exit(2); }
  const { ok } = await run({ host: option('--host', '127.0.0.1'), port, timeoutMs });
  process.exit(ok ? 0 : 1);
}
