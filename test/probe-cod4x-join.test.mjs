import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { run } from '../scripts/probe-cod4x-join.mjs';

const OOB = Buffer.from([0xff, 0xff, 0xff, 0xff]);
async function server(answers) {
  const socket = dgram.createSocket('udp4');
  const seen = [];
  socket.on('message', (message, remote) => {
    const text = message.subarray(4).toString('latin1');
    seen.push(text);
    const answer = answers(text.split(' ')[0]);
    if (answer) socket.send(Buffer.concat([OOB, Buffer.from(answer, 'latin1')]), remote.port, remote.address);
  });
  await new Promise(resolve => socket.bind(0, '127.0.0.1', resolve));
  return { port: socket.address().port, seen, close: () => socket.close() };
}

test('join probe: PASS when the server answers getinfo, getstatus and getchallenge; never sends a password', async t => {
  const fake = await server(verb => ({ getinfo: 'infoResponse\n\\hostname\\x', getstatus: 'statusResponse\n\\mapname\\mp_crash', getchallenge: 'challengeResponse 12345' })[verb]);
  t.after(fake.close);
  const lines = [];
  const { ok, results } = await run({ host: '127.0.0.1', port: fake.port, timeoutMs: 1000, log: line => lines.push(line) });
  assert.equal(ok, true);
  assert.deepEqual(results.map(result => result.name), ['getinfo', 'getstatus', 'getchallenge']);
  assert.deepEqual(fake.seen, ['getinfo probe', 'getstatus', 'getchallenge 0 "0"']);
  assert.ok(!fake.seen.some(text => /rcon|password/i.test(text)));
  assert.match(lines.at(-1), /answers the join handshake/);
});

test('join probe: FAIL names the question the server left unanswered', async t => {
  const fake = await server(verb => verb === 'getchallenge' ? null : verb === 'getinfo' ? 'infoResponse\n' : 'statusResponse\n');
  t.after(fake.close);
  const lines = [];
  const { ok } = await run({ host: '127.0.0.1', port: fake.port, timeoutMs: 300, log: line => lines.push(line) });
  assert.equal(ok, false);
  assert.match(lines.find(line => line.includes('getchallenge')), /^FAIL getchallenge: no answer within 300 ms/);
  assert.match(lines.at(-1), /does not answer every join question/);
});
