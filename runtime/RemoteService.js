const tls = require('node:tls');
const net = require('node:net');
const udp = require('node:dgram');
const os = require('node:os');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { once } = require('node:events');
const derive = promisify(crypto.scrypt);
const DISCOVERY = 'SANAKA-DISCOVER-1';
const SERVICE = 'sanaka';
const deviceName = () => os.hostname().slice(0, 50);
// Discovery is optional. Losing multicast must not interrupt a paired TLS connection.
function bonjour() {
  const { Bonjour } = require('bonjour-service');
  const instance = new Bonjour({}, () => {});
  instance.server.mdns.on('error', () => {});
  return instance;
}
const PORT = 37937;
const lan = (ip) =>
  net.isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.)/.test(ip);
const interfaces = () =>
  Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => !i.internal && lan(i.address));
const hash = (raw) => crypto.createHash('sha256').update(raw).digest('hex');
function line(socket, limit = 16384) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    function fail() {
      cleanup();
      reject(new Error('连接已关闭'));
    }
    function cleanup() {
      socket.off('data', read).off('close', fail);
    }
    function read(data) {
      buf = Buffer.concat([buf, data]);
      const pos = buf.indexOf(10);
      if (pos > limit || (pos < 0 && buf.length > limit)) {
        socket.destroy();
        return fail();
      }
      if (pos < 0) return;
      socket.pause();
      cleanup();
      if (buf.length > pos + 1) socket.unshift(buf.subarray(pos + 1));
      try {
        resolve(JSON.parse(buf.subarray(0, pos).toString()));
      } catch {
        fail();
      }
    }
    socket.on('data', read).once('close', fail);
    socket.resume();
  });
}
function write(s, data) {
  s.write(JSON.stringify(data) + '\n');
}
async function discover() {
  let mdns, browser;
  const s = udp.createSocket('udp4'),
    found = new Map();
  try {
    s.bind(0, '0.0.0.0');
    await once(s, 'listening');
    s.on('error', () => {});
    s.setBroadcast(true);
    const localAddresses = new Set(interfaces().map((i) => i.address));
    try {
      mdns = bonjour();
      browser = mdns.find({ type: SERVICE }, (service) => {
        const addr = service.referer?.address;
        if (service.port !== PORT || !lan(addr) || addr.startsWith('127.') || localAddresses.has(addr)) return;
        found.set(addr, { ip: addr, name: service.name.slice(0, 64), kind: service.txt?.kind === 'phone' ? 'phone' : 'desktop' });
      });
    } catch { /* Continue with directed broadcasts. */ }
    s.on('message', (buf, r) => {
      if (localAddresses.has(r.address) || !lan(r.address) || buf.length > 512 || r.port !== PORT) return;
      try {
        const { name, protocol, kind } = JSON.parse(buf);
        if (protocol === DISCOVERY && typeof name === 'string')
          found.set(r.address, { ip: r.address, name: name.slice(0, 64), kind: kind === 'phone' ? 'phone' : 'desktop' });
      } catch {}
    });
    const targets = new Set([
      '255.255.255.255',
      ...interfaces().map((i) =>
        i.address
          .split('.')
          .map((b, n) => Number(b) | (255 - Number(i.netmask.split('.')[n])))
          .join('.')
      )
    ]);
    for (const delay of [430, 850, 950]) {
      for (const ip of targets) s.send(DISCOVERY, PORT, ip, () => {});
      await new Promise((r) => setTimeout(r, delay));
    }
    return [...found.values()];
  } finally {
    browser?.stop();
    mdns?.destroy();
    s.close();
  }
}
class RemoteService {
  constructor({ approve, command, emit, emitAudio, bind = '0.0.0.0', port = PORT }) {
    Object.assign(this, { approve, command, emit, emitAudio, bind, port });
    this.sockets = new Set();
    this.sessions = new Map();
  }
  async start(password) {
    if (this.server || this.starting) throw new Error('请先关闭当前共享');
    if (typeof password !== 'string' || password.trim().length < 8 || password.length > 128)
      throw new Error('请输入 8 至 128 位密码');
    this.starting = true;
    try {
      const { private: key, cert } = await require('selfsigned').generate(
        [{ name: 'commonName', value: 'Sanaka' }],
        { algorithm: 'sha256', keySize: 2048 }
      );
      const salt = crypto.randomBytes(16),
        digest = await derive(password, salt, 32);
      this.pin = hash(new crypto.X509Certificate(cert).raw);
      const server = (this.server = tls.createServer(
        { key, cert, handshakeTimeout: 5000, minVersion: 'TLSv1.2' },
        (s) => {
          s.on('error', () => {});
          s.setTimeout(65000, () => s.destroy());
          this.serve(s, salt, digest, server).catch(() => {
            if (!s.destroyed) s.end('{"error":"请求未完成，请确认虚拟机状态和连接权限"}\n');
          });
        }
      ));
      server.maxConnections = 24;
      server.on('connection', (s) => {
        if (!lan(s.remoteAddress)) return s.destroy();
        this.sockets.add(s);
        s.once('close', () => this.sockets.delete(s));
      });
      server.listen(this.port, this.bind);
      await once(server, 'listening');
      const d = (this.udp = udp.createSocket('udp4'));
      d.on('message', (b, r) => {
        if (lan(r.address) && b.length === DISCOVERY.length && b.toString() === DISCOVERY)
          d.send(
            JSON.stringify({ protocol: DISCOVERY, name: deviceName(), kind: 'desktop' }),
            r.port,
            r.address,
            () => {}
          );
      });
      d.bind(this.port, this.bind);
      await once(d, 'listening');
      d.on('error', () => {});
      if (this.bind === '0.0.0.0' && this.port === PORT) {
        try {
          this.mdns = bonjour();
          const service = this.mdns.publish({ type: SERVICE, name: deviceName(), port: PORT,
            host: `sanaka-${this.pin.slice(0, 12)}.local`, disableIPv6: true, txt: { kind: 'desktop' } });
          service.on('error', () => {});
        } catch { /* UDP discovery remains available. */ }
      }
      return this.state();
    } catch (e) {
      this.stop();
      throw new Error('无法开始共享，请检查端口 37937 是否被占用');
    } finally {
      this.starting = false;
    }
  }
  state() {
    return this.server
      ? {
          pin: this.pin,
          addresses: interfaces().map((i) => i.address),
          clients: [...this.sessions.values()].map((v) => v.ip),
          phones: [...this.sessions.values()].filter((v) => v.phone).map((v) => v.ip)
        }
      : null;
  }
  async serve(s, salt, digest, server) {
    const q = await line(s),
      ip = s.remoteAddress;
    if (q.action === 'pair') {
      const now = Date.now();
      this.attempts = (this.attempts || []).filter((t) => t > now - 60000);
      if (this.attempts.length >= 8 || this.pending || this.sessions.size >= 8)
        return s.end('{"error":"连接过多，请稍后重试"}\n');
      this.attempts.push(now);
      this.pending = true;
      try {
        if (
          typeof q.password !== 'string' ||
          q.password.length > 128 ||
          !crypto.timingSafeEqual(await derive(q.password, salt, 32), digest) ||
          s.destroyed ||
          !(await this.approve(ip)) ||
          s.destroyed ||
          this.server !== server
        )
          throw Error();
        const token = crypto.randomBytes(32).toString('hex');
        const session = { ip, phone: q.kind === 'phone', streams: new Set() };
        this.sessions.set(token, session);
        session.timer = setTimeout(() => this.revoke(token), 8 * 3600000);
        session.timer.unref();
        write(s, { result: { token } });
        return s.end();
      } finally {
        this.pending = false;
      }
    }
    const session = this.sessions.get(q.token);
    if (!session || session.ip !== ip) throw Error();
    if (q.action === 'leave') {
      this.revoke(q.token);
      write(s, { result: true });
      return s.end();
    }
    const result = await this.command(q);
    if (s.destroyed || !this.sessions.has(q.token)) return s.destroy();
    if (q.action !== 'screen') {
      write(s, { result });
      return s.end();
    }
    if (!Number.isInteger(result) || result < 1 || result > 65535) throw Error();
    const display = net.connect(result, '127.0.0.1');
    display.on('error', () => s.destroy());
    session.streams.add(s);
    s.once('close', () => {
      display.destroy();
      session.streams.delete(s);
    });
    display.once('close', () => s.destroy());
    await once(display, 'connect');
    s.setTimeout(0);
    write(s, { result: true });
    s.pipe(display).pipe(s);
  }
  revoke(token) {
    const v = this.sessions.get(token);
    if (!v) return;
    clearTimeout(v.timer);
    for (const s of v.streams) s.destroy();
    this.sessions.delete(token);
  }
  stop() {
    const mdns = this.mdns;
    this.mdns = null;
    if (mdns) mdns.unpublishAll(() => mdns.destroy());
    for (const token of this.sessions.keys()) this.revoke(token);
    for (const s of this.sockets) s.destroy();
    this.server?.close();
    this.server = null;
    try {
      this.udp?.close();
    } catch {}
    this.udp = null;
  }
  closeScreen() {
    this.cancelled = (this.cancelled || 0) + 1;
    this.audio?.destroy();
    this.audio = null;
    this.stream?.destroy();
    this.stream = null;
  }
  async request(q, parent) {
    const { action } = q;
    if (action === 'host') return this.start(q.password);
    if (action === 'status') return this.state();
    if (action === 'stopHost') {
      this.stop();
      return true;
    }
    if (action === 'discover') return discover();
    if (action === 'close') {
      this.closeScreen();
      return true;
    }
    if (action === 'audio' && (!parent || parent !== this.stream || parent.destroyed)) throw Error('连接已取消');
    if (action === 'screen' || action === 'probe') this.closeScreen();
    const version = this.cancelled;
    if (action === 'input') {
      this.stream?.write(Buffer.from(q.data, 'base64'));
      return true;
    }
    const probe = action === 'probe';
    const { ip, pin, token } = probe ? { ip: q.ip } : this.peer || {};
    if (!lan(ip)) throw new Error('请输入局域网 IPv4 地址');
    // Trust only the certificate compared on both devices, before writing credentials.
    const s = tls.connect({ host: ip, port: this.port, rejectUnauthorized: false, minVersion: 'TLSv1.2' });
    let streaming = false;
    try {
      s.on('error', () => {});
      s.setTimeout(5000, () => s.destroy());
      await Promise.race([
        once(s, 'secureConnect'),
        once(s, 'close').then(() => {
          throw Error('连接失败，请确认对方设备已开启共享');
        })
      ]);
      const actual = hash(s.getPeerCertificate().raw);
      if (probe) {
        this.peer = { ip, pin: actual };
        return actual;
      }
      if (pin !== actual || (action === 'pair' && q.pin !== actual))
        throw Error('设备指纹已更改，请重新核对');
      if (parent && (parent !== this.stream || parent.destroyed)) throw Error('连接已取消');
      s.setTimeout(action === 'stats' ? 2500 : parent ? 5000 : 65000);
      write(s, { ...q, token });
      const res = await line(s, 1048576);
      if (res.error) throw Error(res.error);
      if (action === 'pair') {
        this.peer = { ip, pin, token: res.result.token };
        return true;
      }
      if (action === 'audio') {
        if (this.peer?.token !== token || parent !== this.stream || parent.destroyed ||
            this.cancelled !== version || res.result !== true) throw Error('连接已取消');
        streaming = true;
        this.audio = s;
        s.setTimeout(0);
        s.once('close', () => {
          if (this.audio !== s) return;
          this.audio = null;
          if (parent === this.stream && !parent.destroyed) this.emitAudio('lost');
        });
        this.emitAudio('ready');
        s.on('data', b => {
          if (this.audio === s && !parent.destroyed) this.emitAudio(new Uint8Array(b));
        });
        s.resume();
      }
      if (action === 'screen') {
        if (this.peer?.token !== token || this.cancelled !== version) throw Error('连接已取消');
        this.stream?.destroy();
        this.stream = s;
        streaming = true;
        s.setTimeout(0);
        s.once('close', () => {
          if (this.stream !== s) return;
          this.stream = null;
          this.audio?.destroy();
          this.audio = null;
          this.emit('');
        });
        this.emit('open');
        if (this.emitAudio) {
          if (res.audio === 'pcm48' && typeof res.screen === 'string' && res.screen.length <= 64) {
            void this.request({ action: 'audio', id: q.id, screen: res.screen }, s).catch(() => {
              if (this.stream === s && !s.destroyed) this.emitAudio('lost');
            });
          } else this.emitAudio(res.audio === 'off' ? 'off' : 'unsupported');
        }
        s.on('data', (b) => { if (this.stream === s && !s.destroyed) this.emit(b.toString('base64')); });
        s.resume();
      }
      return res.result;
    } finally {
      if (!streaming) s.destroy();
      if (action === 'leave') {
        this.closeScreen();
        this.peer = null;
      }
    }
  }
}
module.exports = { RemoteService };
