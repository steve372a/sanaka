import { describe, expect, it, vi } from 'vitest';
import { decode, watch } from './BiosSettings';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'smol-toml';

describe('SeaBIOS settings', () => {
  it.each([['~!3','hf-','3hf'],['~!4Hf-','','4Hf'],['~!k-','','k'],['~!J','k-','Jk'],['~!3+','',''],['~!3','bogus-','']])('handles boot attempts %s %s',async (head,tail,result)=>{
    const chunks=[head,tail];
    const record={qmpClient:{execute:vi.fn(async()=>Buffer.from(chunks.shift() || '').toString('base64'))}};
    const notify=vi.fn(value=>{record.bootFailure=value;});
    const watcher=watch(record,vi.fn(),vi.fn(),notify);
    try{
      await new Promise(resolve=>setTimeout(resolve,320));
      if(result){
        expect(notify).toHaveBeenCalledWith(result);
        watcher.arm();
        expect(notify).toHaveBeenLastCalledWith('');
      }else expect(notify).not.toHaveBeenCalled();
    }finally{watcher.close();}
  });
  it.each([['f2', '#'], ['f12', '%']])('sends %s once after RESET and waits for the matching menu', async (key, ack) => {
    const chunks = ['', '~', '', ack];
    const keys = [];
    const qmpClient = { systemReset: vi.fn(), execute: vi.fn(async (command, args) => {
      if (command === 'send-key') return keys.push(args.keys[0].data);
      return Buffer.from(chunks.shift() ?? '').toString('base64');
    }) };
    const watcher = watch({ qmpClient }, vi.fn(), vi.fn());
    try {
      expect(await watcher.restart('enter')).toBe(false);
      const pending = watcher.restart(key);
      expect(await watcher.restart(key)).toBe(false);
      expect(keys).toEqual([]);
      watcher.arm();
      expect(await pending).toBe(true);
      expect(qmpClient.systemReset).toHaveBeenCalledOnce();
      expect(keys).toEqual([key]);
      expect(chunks).toEqual([]);
    } finally { watcher.close(); }
  });
  it('only accepts one complete setup save per POST', () => {
    for (const invalid of ['~!', '~S', 'S!', '~d!', '~?!', '~S!~S!', '~S!\n']) expect(decode(invalid)).toBeNull();
    for (let i = 0; i < 36; i++) {
      const settings = decode(`~${String.fromCharCode(i + 64)}!`);
      expect(settings.boot_order).toBe(['none', 'floppy', 'disk', 'cdrom'][Math.floor(i / 9)]);
      expect(settings.bios_hold).toBe([2, 5, 8][Math.floor(i / 3) % 3]);
      expect(settings.bios_speed).toBe(i % 3);
    }
  });
  it('handles fragmented saves, preserves unrelated settings and disarms until RESET', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sn-bios-'));
    const configPath = join(dir, 'config');
    const chunks = ['~', 'S', '!', '~!'];
    const qmpClient = { execute: vi.fn(async () => Buffer.from(chunks.shift()).toString('base64')), humanMonitorCommand: vi.fn() };
    const changed = vi.fn(), warn = vi.fn();
    const machine = { system: {} };
    await writeFile(configPath, 'kind="machine"\nid="vm"\n[system]\nboot_order="cdrom"\ncpu_cores=4');
    const watcher = watch({ machineId: 'vm', configPath, machine, qmpClient }, changed, warn);
    try {
      await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce(), { timeout: 3000 });
      expect(qmpClient.humanMonitorCommand).toHaveBeenCalledWith('boot_set c');
      expect(parse(await readFile(configPath, 'utf8')).system).toEqual({ cpu_cores: 4, ...decode('~S!') });
      expect(machine.system).toEqual(decode('~S!'));
      expect(chunks).toEqual(['~!']);
      watcher.arm();
      await new Promise(resolve => setTimeout(resolve, 240));
      expect(qmpClient.execute).toHaveBeenCalledTimes(4);
      expect(changed).toHaveBeenCalledOnce();
      expect(warn).not.toHaveBeenCalled();
    } finally { watcher.close(); await rm(dir, { recursive: true }); }
  });
});
