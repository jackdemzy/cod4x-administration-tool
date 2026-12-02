import dgram from 'node:dgram';

// Found natively on 2026-12-02 (4.18.32 desktop run): with the server bound to 127.0.0.1:28960 only,
// Windows still lets the CoD4 game client (iw3mp.exe) bind 0.0.0.0:28960, its default net_port. The
// server's replies to 127.0.0.1:28960 then reach the server itself instead of the client (join timeout),
// and the next server start fails with EADDRINUSE. While a loopback-bound server runs, this guard holds
// the wildcard address on the same port, so a client started later gets EADDRINUSE and moves on to
// 28961 by itself. A packet to 127.0.0.1 still reaches the server, the more specific binding.
// Linux refuses that wildcard bind next to a specific one already, so the guard is Windows only.

async function bindGuard(type, address, port) {
  const socket = dgram.createSocket({ type, reuseAddr: false, ...(type === 'udp6' ? { ipv6Only: true } : {}) });
  socket.on('message', () => {}); // stray packets are dropped
  await new Promise((resolve, reject) => {
    socket.once('error', error => { socket.close(); reject(error); });
    socket.bind({ port, address, exclusive: true }, () => { socket.removeAllListeners('error'); socket.on('error', () => {}); resolve(); });
  });
  return socket;
}

const closeSocket = socket => new Promise(resolve => { try { socket.close(resolve); } catch { resolve(); } });

export class LoopbackPortGuard {
  constructor({ platform = process.platform, bind = bindGuard, log = message => console.warn(message) } = {}) {
    this.enabled = platform === 'win32';
    this.bind = bind;
    this.log = log;
    this.entries = new Map(); // id -> { port, sockets, state, pending }
  }
  state(id) { return this.entries.get(id)?.state || 'NONE'; }
  // running: the instance's server process runs; loopback: it was started with net_ip 127.0.0.1.
  async sync(id, { running, loopback, port }) {
    if (!this.enabled || !running || !loopback) return this.release(id);
    const current = this.entries.get(id);
    // An UNAVAILABLE guard is tried again: the game client may have closed since (PR #107 review).
    if (current?.port === port && current.state !== 'UNAVAILABLE') return current.pending;
    await this.release(id);
    const entry = { port, sockets: [], state: 'PENDING', pending: null };
    this.entries.set(id, entry);
    entry.pending = (async () => {
      const failures = [];
      let ipv4 = false;
      for (const [type, address] of [['udp4', '0.0.0.0'], ['udp6', '::']]) {
        try { entry.sockets.push(await this.bind(type, address, port)); if (type === 'udp4') ipv4 = true; }
        catch (error) { failures.push(`${address}: ${error.code || error.message}`); }
      }
      if (this.entries.get(id) !== entry) { await Promise.all(entry.sockets.map(closeSocket)); return; }
      // Typically EADDRINUSE: the game client already took the wildcard before the server started. The
      // client joins over IPv4, so only the IPv4 guard counts as HELD (PR #107 review).
      entry.state = ipv4 ? 'HELD' : 'UNAVAILABLE';
      if (failures.length) this.log(`[instances] client port guard for ${id} on ${port}: ${failures.join(', ')}`);
    })();
    return entry.pending;
  }
  async release(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    await entry.pending?.catch(() => {});
    await Promise.all(entry.sockets.map(closeSocket));
    entry.sockets = [];
  }
  async releaseAll() { await Promise.all([...this.entries.keys()].map(id => this.release(id))); }
}
