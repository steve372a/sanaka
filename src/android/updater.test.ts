import { expect, it, vi } from 'vitest';
import { createMobileUpdater } from './updater';
import { detectUpdateChannel } from '../../runtime/UpdateManifest';

function updater(version = '0.9.0-beta') {
  let skipped = '';
  const store = {read:()=>skipped,write:(_:string,s:string)=>{skipped=s; return true;},post:vi.fn(),mac:()=>''};
  const request = vi.fn(async (action:string,args:Record<string,unknown>) => {
    if (action === 'downloadUpdate') return 'sanaka.apk';
    const channel = version === '0.9.1-beta' ? 'release' : 'beta';
    if (args.channel !== channel || args.source === 'raw') throw Error('offline');
    return `version="0.9.1-beta"
channel="${channel}"
notes="test"
url="https://github.com/steve372a/sanaka/releases/tag/v0.9.1-beta"
[[assets]]
platform="android"
arch="arm64"
size=1024
file_name="sanaka.apk"
sha256="${'a'.repeat(64)}"
url="https://github.com/steve372a/sanaka/releases/download/v0.9.1-beta/sanaka.apk"`;
  });
  return {api:createMobileUpdater(version,request,store),request};
}

it('falls back, remembers skips across checks and still notifies on a manual check', async () => {
  const {api} = updater(); const notify=vi.fn(); const dispose=api.onUpdateAvailable(notify);
  try {
    await api.skipVersion('0.9.1-beta');
    expect((await api.checkForUpdates({silent:true})).hasUpdate).toBe(true);
    expect(notify).not.toHaveBeenCalled();
    await api.checkForUpdates();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({source:'manual',skippedVersion:'0.9.1-beta'}));
  } finally { dispose(); }
});
it('selects the ARM64 APK, deduplicates downloads and refuses downgrades',async()=>{
  const {api,request}=updater('0.9.1-beta');
  expect(detectUpdateChannel('0.9.1-beta')).toBe('release');
  expect(await api.downloadLatest!()).toMatchObject({code:'NO_UPDATE'});
  const download=()=>api.downloadLatest!({force:true});
  const [a,b]=await Promise.all([download(),download()]);
  expect(a).toEqual(b); expect(a.path).toBe('sanaka.apk');
  expect(request.mock.calls.filter(([action])=>action==='downloadUpdate')).toHaveLength(1);
  expect(await updater('0.9.2-beta').api.downloadLatest!({force:true})).toMatchObject({code:'NO_UPDATE'});
});
it('does not report up to date when the main channel is unreachable',async()=>{
  expect((await updater('0.9.0').api.checkForUpdates()).error).toBeTruthy();
});
