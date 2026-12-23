// @vitest-environment node
import { it, expect } from 'vitest';
import { once } from 'node:events';
import net from 'node:net';
import dgram from 'node:dgram';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { RemoteService } from './RemoteService';
import { machines } from './RemoteMachines';
import { Transfer, manifest } from './FileTransfer';

it('pairs only after approval, tunnels a screen, revokes sessions on stop', async () => {
  const display = net.createServer((s) => {
    s.write('RFB 003.008\n');
    s.pipe(s);
  });
  display.listen(0, '127.0.0.1');
  await once(display, 'listening');
  const sound = [];
  let allow = false,
    frames = '';
  const host = new RemoteService({
    bind: '127.0.0.1',
    // Let the OS bind both listeners. A released TCP port can be busy on UDP.
    port: 0,
    approve: async () => allow,
    command: (q) => (q.action === 'screen' ? display.address().port : [{ title: 'test' }])
  });
  const peer = new RemoteService({
    port: 0,
    emitAudio: (value) => sound.push(value),
    emit: (chunk) => {
      if (chunk !== 'open') frames += Buffer.from(chunk, 'base64').toString();
    }
  });
  try {
    const password = 'test-only-pass';
    const state = await host.start(password);
    const discovery = dgram.createSocket('udp4');
    try {
      const response = once(discovery, 'message', { signal: AbortSignal.timeout(3000) });
      discovery.send('SANAKA-DISCOVER-1', host.udp.address().port, '127.0.0.1');
      expect(JSON.parse((await response)[0].toString())).toMatchObject({protocol: 'SANAKA-DISCOVER-1', kind: 'desktop'});
    } finally {
      discovery.close();
    }
    peer.port = host.server.address().port;
    const pin = await peer.request({ action: 'probe', ip: '127.0.0.1' });
    expect(pin).toBe(state.pin);
    await expect(peer.request({ action: 'list' })).rejects.toThrow();
    await expect(peer.request({ action: 'pair', pin, password })).rejects.toThrow();
    allow = true;
    await expect(peer.request({ action: 'pair', pin, password: 'wrong' })).rejects.toThrow();
    await expect(peer.request({ action: 'pair', pin: 'bogus', password })).rejects.toThrow();
    await peer.request({ action: 'pair', pin, password, kind: 'phone' });
    expect(host.state().phones).toEqual(['127.0.0.1']);
    expect(await peer.request({ action: 'list' })).toEqual([{ title: 'test' }]);
    await peer.request({ action: 'screen' });
    await peer.request({ action: 'input', data: Buffer.from('keys').toString('base64') });
    await expect.poll(() => frames).toBe('RFB 003.008\nkeys');
    expect(sound).toEqual(['unsupported']);
    await peer.request({ action: 'leave' });
    expect(host.sessions.size).toBe(0);
    expect(host.state().phones).toEqual([]);
  } finally {
    peer.stream?.destroy();
    host.stop();
    display.close();
  }
}, 15000);

it('routes console actions to the running device and keeps shared folder paths local', async () => {
  const active = [{ machineId: 'demo', bundlePath: '/test', status: 'running', biosMenu: true }];
  const cmd = machines({
    listRecents: async () => [],
    readSaka: async () => ({ content: 'kind="machine"\nid="demo"\ntitle="Test"\n[template]\nlabel="Windows 7"\n[system]\narch="x86_64"' })
  }, {
    listRunningMachines: async () => active,
    snapshot: async req => ({ ok: true, items: [req] }),
    mountSanakaToolsLinuxIso: async id => ({ok:id==='demo'}),
    resetMachine: async (id, mode, key) => ({ok:id==='demo' && mode==='hard' && key==='f12'}),
    forceStopMachine: async id => ({ok:id==='demo'})
  }, async request => {
    expect(request).toEqual({id:'demo',action:'shareStart',readonly:true});
    return {name:'Shared',drive:'S:',readonly:true,url:'private',path:'private'};
  });
  expect((await cmd({action:'list'}))[0]).toMatchObject({templateLabel:'Windows 7',consoleActions:true});
  const run = (action, args = {}) => cmd({id:'demo',action,...args});
  expect(await run('bios',{key:'f12'})).toBe(true);
  await expect(run('bios',{key:'f8'})).rejects.toThrow();
  expect(await run('snapshot',{operation:'list'})).toEqual({ok:true,items:[{machineId:'demo',operation:'list'}]});
  expect(await run('tools',{os:'linux'})).toBe(true);
  expect(await run('folder',{operation:'shareStart',path:'/ignored'})).toEqual({name:'Shared',drive:'S:',readonly:true});
  await expect(run('folder',{operation:'select'})).rejects.toThrow();
  await expect(run('tools',{os:'custom'})).rejects.toThrow();
  await expect(run('snapshot',{operation:'other'})).rejects.toThrow();
  expect(await run('force')).toBe(true);
  active[0].status='stopping';
  await expect(run('tools',{os:'linux'})).rejects.toThrow();
});

it('limits edits to stopped, unchanged recent machines without revealing local paths', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'remote-')),
    configPath = path.join(dir, 'test.svm');
  let active = [];
  try {
    await fs.writeFile(
      configPath,
      'kind="machine"\nid="demo"\ntitle="test"\n[system]\narch="x86_64"\n[media]\niso="private.iso"\n'
    );
    const cmd = machines(
      {
        listRecents: async () => [{ path: dir }],
        readSaka: async () => ({ configPath, content: await fs.readFile(configPath, 'utf8') })
      },
      { listRunningMachines: async () => active, getMachineState: async () => null }
    );
    const [vm] = await cmd({ action: 'list' });
    expect(JSON.stringify(vm)).not.toContain('private');
    const req = { ...vm, action: 'edit', cores: 4, ram: 8192 };
    await cmd(req);
    expect((await cmd({ action: 'list' }))[0].cores).toBe(4);
    await expect(cmd(req)).rejects.toThrow();
    await expect(cmd({ action: 'saveSaka' })).rejects.toThrow();
    active = [{ machineId: 'demo', bundlePath: dir, status: 'running' }];
    await expect(cmd({ ...req, revision: (await cmd({ action: 'list' }))[0].revision })).rejects.toThrow();
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

it('validates hover, waits for release before requesting bytes, reports progress and commits folder trees', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'drop-')),
    events = [];
  const t = new Transfer(
    (message, p) => events.push([message, p]),
    async () => {}
  );
  try {
    const { code } = await t.open();
    const [port, key] = code.split('-');
    const api = (op, name, body) =>
      fetch(`http://127.0.0.1:${port}/${op}`, {
        method: op.startsWith('poll') || op.startsWith('get') ? 'GET' : 'POST',
        headers: { 'X-Sanaka': key, ...(name ? { 'X-Name': Buffer.from(name).toString('base64') } : {}) },
        body
      });
    await api('poll');
    const hover = t.check(0.3, 0.1);
    const [op, ref] = (await (await api('poll')).text()).split(' ');
    expect(op).toBe('hover');
    await api(`hover/${ref}/no`);
    expect(await hover).toBe(false);
    let release;
    const drag = t.drag(0.4, 0.6, () => new Promise((r) => (release = r)));
    expect(await (await api('poll')).text()).toBe('');
    release(dir);
    await drag;
    expect(await (await api('poll')).text()).toContain('export');
    const buf = Buffer.alloc(3 * 1024 * 1024, 79);
    const id = await (await api('begin/drag/' + buf.length)).text();
    await api('dir/' + id, '文件夹');
    await api('file/' + id, '文件夹/doc', buf);
    expect(events.some(([, p]) => p?.done > 0 && p?.total === buf.length)).toBe(true);
    const dest = path.join(dir, '文件夹');
    await expect(fs.stat(dest)).rejects.toThrow();
    expect((await api('commit/' + id + '/drag')).ok).toBe(true);
    expect((await fs.readFile(path.join(dest, 'doc'))).equals(buf)).toBe(true);
    await t.send([dest], 'drop', 0.1, 0.4);
    const task = (await (await api('poll')).text()).split(' ')[0];
    expect(Buffer.from(await (await api(`get/${task}/1`)).arrayBuffer()).equals(buf)).toBe(true);
    await api(`done/${task}/ok`);
    const batch = await (await api('begin/copy/1')).text();
    expect((await api('file/' + batch, '../block', 'x')).status).toBe(409);
    expect((await manifest([dest])).length).toBe(2);
    await t.drag(0.4, 0.6, async () => dir);
    await api('poll');
    const collision = await (await api('begin/drag/0')).text();
    await api('dir/' + collision, '文件夹');
    expect((await api('commit/' + collision + '/drag')).status).toBe(409);
    expect((await fs.readFile(path.join(dest, 'doc'))).equals(buf)).toBe(true);
    await t.drag(0.4, 0.6, async () => dir);
    await api('poll');
    const partial = await (await api('begin/drag/22')).text();
    await api('file/' + partial, 'short', 'abc');
    expect((await api('commit/' + partial + '/drag')).status).toBe(409);
    expect(await fs.readdir(dir)).toEqual(['文件夹']);
  } finally {
    t.stop();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
