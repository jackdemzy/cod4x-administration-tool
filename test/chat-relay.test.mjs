import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ChatRelay, CHAT_QUEUE_MAX, chatPayload, formatChat, parseChatLine } from '../lib/chat-relay.mjs';

const URL_OK = `https://discord.com/api/webhooks/123456789012345678/${'a'.repeat(68)}`;
const say = message => ({ team: false, name: 'Wolf', message });

test('only say lines of the game log are chat; the GUID is dropped', () => {
  assert.deepEqual(parseChatLine(' 12:34 say;2310346613;3;Wolf;hi; there\r'), { team: false, name: 'Wolf', message: 'hi; there' });
  assert.equal(parseChatLine(' 12:34 sayteam;;3;Wolf;b').team, true);
  for (const line of ['say: Wolf: hi', ' 1:00 J;guid;3;Wolf', ' 1:00 K;say;1;x']) assert.equal(parseChatLine(line), null);
});

test('commands, secrets, quick and team messages never leave', () => {
  for (const message of ['!auth hunter22', '@auth hunter22', '/rcon status', '\u0015!help', '^1!kick x', 'my password is x', 'QUICKMESSAGE_FOLLOW_ME', '^1^2', '']) assert.equal(formatChat(say(message)), null, message);
  assert.equal(formatChat({ ...say('go b'), team: true }), null);
  assert.match(formatChat({ ...say('go b'), team: true }, { teamChat: true }), /^\(team\) /);
});

test('mentions, markdown, links, colour codes and blocked words are defused', () => {
  const line = formatChat({ team: false, name: '^1**@everyone**', message: 'hi @here <@123> [x](https://evil.test/a) ht^^11tp://evil.test discord.gg/abc BadWord' }, { blockedWords: ['badword'] });
  assert.doesNotMatch(line, /@(?!\u200b)/);
  assert.doesNotMatch(line, /evil|discord\.gg|badword|\^/i);
  assert.ok(line.endsWith(' \\*\\*\\*'));
  assert.ok(line.includes('\\<'));
  assert.ok(formatChat(say('a'.repeat(300)), { blockedWords: ['a'] }).length <= 1000); // must fit, or the queue would stick
  const payload = chatPayload(line, 'My Discord @ Server');
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  assert.doesNotMatch(payload.username, /discord|@/i);
});

test('relay sends only new lines, keeps them on a rate limit and caps the queue', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'chat-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), log = path.join(home, 'main', 'logs', 'games_mp.log');
  await fs.mkdir(path.dirname(log), { recursive: true });
  const configPath = path.join(home, 'main', 'server.cfg');
  await fs.writeFile(configPath, 'set g_log "logs/games_mp.log"\n', { mode: 0o600 });
  await fs.writeFile(log, '  0:01 say;1;1;Old;history\n');
  const instance = { id: 'a', name: 'Server', homePath: home, configPath, fsGame: '' };
  const sent = []; let status = 204, time = 1_000_000;
  const relay = new ChatRelay({
    directory: path.join(root, 'config'), listInstances: () => [instance], now: () => time,
    fetchImpl: async (_url, options) => { sent.push(JSON.parse(options.body).content); return new Response(status === 204 ? null : JSON.stringify({ retry_after: 5 }), { status }); },
  });
  await relay.load();
  await assert.rejects(relay.configure('a', { enabled: true }), { code: 'DISCORD_URL_INVALID' });
  await relay.configure('a', { enabled: true, url: URL_OK });
  assert.ok(!JSON.stringify(relay.status('a')).includes('a'.repeat(68)));
  await relay.pollOnce();
  assert.equal(sent.length, 0);

  await fs.appendFile(log, '  0:02 say;1;1;Wolf;hello\n  0:03 say;1;1;Wolf;half');
  status = 429; await relay.pollOnce();
  await relay.pollOnce(); // still waiting: no second request
  assert.equal(sent.length, 1);
  status = 204; time += 6000; await fs.appendFile(log, ' line\n'); await relay.pollOnce();
  assert.equal(sent.at(-1), '**Wolf**: hello\n**Wolf**: half line');

  await fs.writeFile(log, '  0:00 say;1;1;Wolf;new map\n'); // emptied by the log cap
  await relay.pollOnce();
  assert.equal(sent.at(-1), '**Wolf**: new map');

  await fs.appendFile(log, '  0:05 say;1;1;Wolf;x\n'.repeat(CHAT_QUEUE_MAX + 7));
  await relay.pollOnce();
  assert.match(sent.at(-1), /^_\(7 messages skipped\)_\n/);

  const reloaded = new ChatRelay({ directory: path.join(root, 'config'), listInstances: () => [] });
  await reloaded.load();
  assert.equal(reloaded.status('a').enabled, true);
  await reloaded.remove('a');
  assert.equal(reloaded.status('a').configured, false);
});

test('a mod server is read from games_mp.log, even when that file only appears later', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'chat-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), mod = path.join(home, 'mods', 'pml');
  await fs.mkdir(path.join(home, 'main'), { recursive: true });
  await fs.mkdir(mod, { recursive: true });
  const configPath = path.join(home, 'main', 'server.cfg');
  await fs.writeFile(configPath, 'set g_log "logs/games_mp.log"\n', { mode: 0o600 });
  const sent = [];
  const relay = new ChatRelay({ directory: root, listInstances: () => [{ id: 'a', name: 'S', homePath: home, configPath, fsGame: 'mods/pml' }], fetchImpl: async (_url, options) => { sent.push(JSON.parse(options.body).content); return new Response(null, { status: 204 }); } });
  await relay.configure('a', { enabled: true, url: URL_OK });
  await relay.pollOnce();
  await fs.writeFile(path.join(mod, 'games_mp.log'), Buffer.from('  0:02 say;1;1;J\xfcrgen;gr\xfc\xdfe\n', 'latin1'));
  await relay.pollOnce();
  assert.deepEqual(sent, ['**Jürgen**: grüße']);
});
