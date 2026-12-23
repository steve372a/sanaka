import { parse } from 'smol-toml';
import { compareVersions, detectUpdateChannel, normalizeManifest } from '../../runtime/UpdateManifest';
import type { UpdateAvailableEvent, UpdateDownloadResult, UpdateManifest } from '../types/electron';

type Request = (action: string, args: Record<string, unknown>) => Promise<string>;
const releases = 'https://github.com/steve372a/sanaka/releases';
const allowedPage = (url: string) => url === releases || url.startsWith(`${releases}/tag/`);

export function createMobileUpdater(version: string, request: Request, storage: NonNullable<Window['SanakaNative']>): Window['electronAPI']['updater'] {
  const currentChannel = detectUpdateChannel(version);
  const info = () => ({currentVersion:version, currentChannel, skippedVersion:storage.read('skippedUpdate') || ''});
  const listeners = new Set<(event: UpdateAvailableEvent) => void>();
  let pending: Promise<UpdateManifest> | undefined;
  let downloading: Promise<UpdateDownloadResult> | undefined;

  async function readChannel(channel: string) {
    for (const source of ['raw','api']) {
      try {
        const manifest = normalizeManifest(parse(await request('updateManifest', {channel,source})));
        if (manifest.channel === channel && allowedPage(manifest.url)) return manifest;
      } catch { /* Try GitHub's second endpoint, including after malformed TOML. */ }
    }
    return null;
  }
  async function newest() {
    const [primary, stable] = await Promise.all([readChannel(currentChannel), currentChannel === 'beta' ? readChannel('release') : null]);
    if (stable && compareVersions(stable.version, primary?.version || version) > 0) return stable;
    if (!primary) throw Error('Update channel unavailable');
    return primary;
  }
  function latest() {
    if (!pending) pending = newest().finally(() => { pending = undefined; });
    return pending;
  }
  async function checkForUpdates({silent = false} = {}) {
    try {
      const manifest = await latest();
      const current = info();
      const hasUpdate = compareVersions(manifest.version, version) > 0;
      if (hasUpdate && (!silent || current.skippedVersion !== manifest.version)) {
        listeners.forEach(fn => fn({...current, manifest, source:silent ? 'automatic' : 'manual'}));
      }
      return {...current, hasUpdate, latest:hasUpdate ? manifest : undefined};
    } catch { return {...info(), hasUpdate:false, error:'Update check failed'}; }
  }
  async function download(force: boolean): Promise<UpdateDownloadResult> {
    try {
      const manifest = await latest();
      const order = compareVersions(manifest.version,version);
      if (order < 0 || (!force && !order)) return {ok:false,code:'NO_UPDATE'};
      const asset = manifest.assets?.find(a => a.platform === 'android' && a.arch === 'arm64');
      if (!asset || !asset.fileName.endsWith('.apk') || asset.url !== `${releases}/download/v${manifest.version}/${asset.fileName}`) {
        return {ok:false,code:'ASSET_UNAVAILABLE'};
      }
      const path = await request('downloadUpdate',{...asset,version:manifest.version});
      return path ? {ok:true,version:manifest.version,path,fileName:asset.fileName} : {ok:false,code:'CANCELLED'};
    } catch { return {ok:false,code:'DOWNLOAD_FAILED'}; }
  }
  return {
    getCurrentInfo: async () => info(), checkForUpdates,
    async skipVersion(skippedVersion) {
      if (!storage.write('skippedUpdate',skippedVersion)) throw Error('Update preference not saved');
      return {ok:true,skippedVersion};
    },
    async openUpdatePage(url) {
      if (!allowedPage(url)) throw Error('Unexpected release page');
      await request('open',{url}); return {ok:true};
    },
    onUpdateAvailable(fn) {
      listeners.add(fn);
      const check = () => { if (!document.hidden) void checkForUpdates({silent:true}); };
      const first = setTimeout(check,5000);
      const timer = setInterval(check,8*60*60*1000);
      return () => { clearTimeout(first); clearInterval(timer); listeners.delete(fn); };
    },
    downloadLatest(options) {
      if (!downloading) downloading = download(Boolean(options?.force)).finally(() => { downloading = undefined; });
      return downloading;
    },
    onDownloadProgress(fn) {
      const handle = (event: Event) => fn(JSON.parse((event as CustomEvent<string>).detail));
      window.addEventListener('android:updateProgress',handle);
      return () => window.removeEventListener('android:updateProgress',handle);
    }
  };
}
