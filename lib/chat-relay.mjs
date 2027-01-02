import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { renameWithRetry } from './atomic-rename.mjs';
import { gameLogPath } from './b3-config.mjs';
import { maskDiscordWebhookUrl, postDiscord, validateDiscordWebhookUrl } from './discord-webhook.mjs';
import { assertInside, readPromodEntries } from './promod-stats.mjs';
import { openRegular } from './safe-file.mjs';

// Game chat of local instances to a Discord webhook, one direction only. The game log is the source;
// only name and text leave the machine, never GUID or address. Runs only while CONTROL runs.
export const CHAT_POLL_MS = 3_000; // one request per instance and poll stays below Discord's ~30/min per webhook
export const CHAT_QUEUE_MAX = 100;
const READ_MAX = 64 * 1024;
const CONTENT_MAX = 2000;
const fail = (code, field) => { throw Object.assign(new Error(code), { code, field }); };

const CHAT = /^\s*\d+:\d\d\s+(say|sayteam);[^;]*;\d+;([^;]*);(.*)$/;
export function parseChatLine(line) {
  const match = CHAT.exec(line.replace(/\r$/, ''));
  return match ? { team: match[1] === 'sayteam', name: match[2], message: match[3] } : null;
}

// Colour codes are removed until none is left ("^^11" would otherwise rebuild one).
function plain(text) {
  let value = String(text).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '');
  for (let previous; previous !== value;) { previous = value; value = value.replace(/\^[0-9:;]/g, ''); }
  return value.trim();
}
const LINK = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.|discord(?:app)?\.(?:gg|com\/invite)\/)\S*/gi;
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function clean(text, blockedWords) {
  let value = text.replace(LINK, '(link)');
  for (const word of blockedWords) value = value.replace(new RegExp(escapeRegExp(word), 'gi'), '***');
  return value.replace(/[\\*_~`|<>[\]#]/g, '\\$&').replace(/@/g, '@\u200b');
}

// One Discord line, or null when the message must not leave the server.
export function formatChat(entry, { teamChat = false, blockedWords = [] } = {}) {
  if (entry.team && !teamChat) return null;
  // The log line is player input: bounded before any pattern runs over it.
  const message = plain(entry.message.slice(0, 1000)), name = plain(entry.name.slice(0, 200));
  // Commands (B3 / IW4MAdmin, "!auth <password>"), secrets and the game's quick messages stay private.
  if (!message || /^[!@&/\\$]/.test(message) || /QUICKMESSAGE_/.test(message)) return null;
  if (/password|passwd|passwort|rcon|token|api[_ -]?key|secret|authorization/i.test(message)) return null;
  // Escaping and *** can multiply the length; one line must always fit into a message.
  const line = `${entry.team ? '(team) ' : ''}**${clean(name.slice(0, 32) || '?', blockedWords)}**: ${clean(message.slice(0, 300), blockedWords)}`;
  return line.length > 1000 ? line.slice(0, 1000).replace(/\\+$/, '') : line;
}

export function chatPayload(content, serverName) {
  // Discord refuses webhook names with these words or characters.
  const username = String(serverName || '').replace(/discord|clyde|```|[@#:]/gi, '').trim().slice(0, 80) || 'CoD4x';
  return { username, content, allowed_mentions: { parse: [] }, flags: 4 /* no link previews */ };
}

function validWords(input) {
  if (!Array.isArray(input) || input.length > 100 || !input.every(word => typeof word === 'string' && word.length <= 40)) fail('CHAT_RELAY_INVALID', 'blockedWords');
  return [...new Set(input.map(word => word.trim()).filter(Boolean))];
}

export class ChatRelay {
  #file; #audit; #fetch; #now; #list; #settings = new Map(); #state = new Map(); #timer = null; #running = null; #saving = Promise.resolve();
  constructor({ directory, listInstances, audit = () => {}, fetchImpl = fetch, now = Date.now }) {
    this.#file = path.join(directory, 'chat-relay.json');
    this.#list = listInstances; this.#audit = audit; this.#fetch = fetchImpl; this.#now = now;
  }

  async load() {
    let stored = {};
    try { stored = JSON.parse(await fsp.readFile(this.#file, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const [id, item] of Object.entries(stored || {})) {
      try { this.#settings.set(id, { enabled: item.enabled === true, url: validateDiscordWebhookUrl(item.url), teamChat: item.teamChat === true, blockedWords: validWords(item.blockedWords || []) }); }
      catch { /* a damaged entry is off */ }
    }
  }
  #save() {
    const write = async () => {
      await fsp.mkdir(path.dirname(this.#file), { recursive: true });
      const tmp = `${this.#file}.tmp-${randomBytes(4).toString('hex')}`;
      await fsp.writeFile(tmp, JSON.stringify(Object.fromEntries(this.#settings), null, 2) + '\n', { mode: 0o600 });
      await renameWithRetry(tmp, this.#file, { rename: (from, to) => fsp.rename(from, to) });
    };
    return (this.#saving = this.#saving.then(write, write));
  }

  status(id) {
    const item = this.#settings.get(id);
    return { enabled: item?.enabled === true, configured: Boolean(item), url: maskDiscordWebhookUrl(item?.url), teamChat: item?.teamChat === true, blockedWords: item?.blockedWords ?? [], last: this.#state.get(id)?.last ?? null };
  }

  // url: undefined keeps it, null or '' removes the whole entry.
  async configure(id, { enabled, url, teamChat, blockedWords } = {}, actor = null) {
    if (url === null || url === '') return this.remove(id, actor);
    const current = this.#settings.get(id);
    for (const [field, value] of [['enabled', enabled], ['teamChat', teamChat]]) if (value !== undefined && typeof value !== 'boolean') fail('CHAT_RELAY_INVALID', field);
    const next = {
      enabled: enabled ?? current?.enabled ?? false,
      url: url === undefined ? current?.url : validateDiscordWebhookUrl(url),
      teamChat: teamChat ?? current?.teamChat ?? false,
      blockedWords: blockedWords === undefined ? current?.blockedWords ?? [] : validWords(blockedWords),
    };
    if (!next.url) fail('DISCORD_URL_INVALID');
    this.#settings.set(id, next);
    this.#state.delete(id); // start at the end of the log again: nothing old is sent
    await this.#save();
    this.#audit('warn', 'chat_relay.configured', { actor, instanceId: id, enabled: next.enabled, teamChat: next.teamChat, webhookChanged: next.url !== current?.url });
    return this.status(id);
  }
  async remove(id, actor = null) {
    this.#state.delete(id);
    if (this.#settings.delete(id)) {
      await this.#save();
      this.#audit('warn', 'chat_relay.removed', { actor, instanceId: id });
    }
    return this.status(id);
  }

  start() { if (!this.#timer) this.#timer = setInterval(() => { this.pollOnce().catch(() => {}); }, CHAT_POLL_MS).unref(); }
  stop() { clearInterval(this.#timer); this.#timer = null; }
  pollOnce() { return this.#running ??= this.#poll().finally(() => { this.#running = null; }); }

  async #poll() {
    let instances = [];
    try { instances = this.#list(); } catch { return; }
    // In parallel: a slow webhook must not hold up the other servers.
    await Promise.all(instances.map(instance => this.#relay(instance).catch(() => {})));
  }

  async #relay(instance) {
    const settings = this.#settings.get(instance.id);
    if (!settings?.enabled) return;
    let state = this.#state.get(instance.id);
    if (!state) this.#state.set(instance.id, state = { offsets: new Map(), queue: [], skipped: 0, waitUntil: 0, last: null });
    for (const file of await this.#logs(instance)) {
      for (const line of await this.#read(instance.homePath, file, state)) {
        const entry = parseChatLine(line);
        const text = entry && formatChat(entry, settings);
        if (text) state.queue.push(text);
      }
    }
    const surplus = state.queue.length - CHAT_QUEUE_MAX;
    if (surplus > 0) { state.queue.splice(0, surplus); state.skipped += surplus; }
    if (!state.queue.length || this.#now() < state.waitUntil) return;

    let content = state.skipped ? `_(${state.skipped} messages skipped)_` : '';
    let count = 0;
    while (count < state.queue.length && content.length + state.queue[count].length + 1 <= CONTENT_MAX) content += (content ? '\n' : '') + state.queue[count++];
    // A rate limit keeps the lines for a later poll.
    const sent = await postDiscord(settings.url, chatPayload(content, instance.name), { fetchImpl: this.#fetch, retry: false });
    state.last = { at: this.#now(), ok: sent.ok, code: sent.code || null };
    if (sent.status === 429) { state.waitUntil = this.#now() + (sent.retryAfterMs ?? 30_000); return; }
    state.queue.splice(0, count); // any other failure drops the batch: no endless retry against a dead webhook
    state.skipped = 0;
    if (!sent.ok && state.code !== sent.code) this.#audit('warn', 'chat_relay.failed', { instanceId: instance.id, code: sent.code });
    state.code = sent.ok ? null : sent.code;
  }

  // The configured g_log, plus games_mp.log of a mod: Promod switches to it from the second map on.
  async #logs(instance) {
    const files = [];
    const entries = await readPromodEntries(instance);
    try { files.push(gameLogPath(instance, entries.find(entry => entry.name === 'g_log')?.value)); } catch { /* no usable g_log */ }
    if (instance.fsGame) files.push(gameLogPath(instance, 'games_mp.log'));
    return [...new Set(files)];
  }

  // Complete lines appended since the last call. A file seen for the first time starts at its end;
  // one that was missing before, or was replaced or emptied, starts at its beginning.
  async #read(home, file, state) {
    const known = state.offsets.get(file);
    let held;
    try { held = await openRegular(file, { singleLink: true }); } catch (error) { if (error.code === 'ENOENT') state.offsets.set(file, null); return []; }
    try {
      const { handle, stats } = held;
      await assertInside(home, file, stats);
      if (known === undefined) { state.offsets.set(file, { position: stats.size, ino: stats.ino }); return []; }
      let position = known && known.ino === stats.ino && known.position <= stats.size ? known.position : 0;
      const cut = stats.size - position > READ_MAX;
      if (cut) position = stats.size - READ_MAX;
      const buffer = Buffer.alloc(stats.size - position);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      const data = buffer.subarray(0, bytesRead);
      const end = data.lastIndexOf(10) + 1;
      state.offsets.set(file, { position: position + end, ino: stats.ino });
      const lines = new TextDecoder('windows-1252').decode(data.subarray(0, end)).split('\n');
      return cut ? lines.slice(1) : lines;
    } finally { await held.handle.close(); }
  }
}
