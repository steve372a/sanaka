import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_MANIFEST_URLS, UpdateService, compareVersions, detectUpdateChannel, isManifestCompatible, normalizeManifest } from './UpdateService';

describe('UpdateService helpers', () => {
  it('detects beta channel from version', () => {
    expect(detectUpdateChannel('0.0.1-beta')).toBe('beta');
    expect(detectUpdateChannel('0.0.1')).toBe('release');
    expect(detectUpdateChannel('0.9.1-beta')).toBe('release');
    expect(detectUpdateChannel('0.9.0-beta')).toBe('beta');
  });

  it('compares release higher than beta prerelease', () => {
    expect(compareVersions('0.0.1', '0.0.1-beta')).toBeGreaterThan(0);
    expect(compareVersions('0.0.3-beta', '0.0.1')).toBeGreaterThan(0);
  });

  it('checks compatible channels', () => {
    expect(isManifestCompatible('release', 'release')).toBe(true);
    expect(isManifestCompatible('release', 'beta')).toBe(false);
    expect(isManifestCompatible('beta', 'beta')).toBe(true);
    expect(isManifestCompatible('beta', 'release')).toBe(true);
  });

  it('normalizes platform update assets', () => {
    const manifest = normalizeManifest({
      version: '0.0.4-beta',
      channel: 'beta',
      url: 'https://example.com/release',
      notes: 'release',
      assets: [{
        platform: 'darwin',
        arch: 'arm64',
        file_name: 'sanaka.dmg',
        url: 'https://example.com/sanaka.dmg',
        sha256: 'a'.repeat(64),
        size: 123
      }]
    });

    expect(manifest.assets).toEqual([expect.objectContaining({ platform: 'darwin', arch: 'arm64', fileName: 'sanaka.dmg', size: 123 })]);
  });
});

describe('UpdateService', () => {
  it('ignores a broken optional channel and invalid TOML on the first endpoint', async () => {
    const service = new UpdateService({appVersion:'0.9.0-beta', loadSettings:async()=>({}), emitToRenderer:vi.fn(),
      manifestUrls:{beta:['bad','valid'],release:'offline'}, fetchImpl:async url => ({ok:url!=='offline',text:async()=>url==='valid'
        ? 'version="0.9.1-beta"\nchannel="beta"\nurl="https://example.com"\nnotes="ok"' : '<html>'})});
    expect(await service.checkForUpdates()).toMatchObject({hasUpdate:true,latest:{version:'0.9.1-beta'}});
  });

  it('does not offer a downgrade when a user requests a new copy', async () => {
    const service = new UpdateService({appVersion:'0.9.0',loadSettings:async()=>({}),fetchImpl:async()=>({ok:true,
      text:async()=> 'version="0.0.1"\nchannel="release"\nurl="https://example.com"\nnotes="old"'})});
    expect(await service.downloadLatest({force:true})).toMatchObject({code:'NO_UPDATE'});
  });
  it('only obtains update metadata from the GitHub repository', () => {
    expect(DEFAULT_MANIFEST_URLS.beta).toEqual([
      'https://raw.githubusercontent.com/steve372a/sanaka/main/updates/beta.toml',
      'https://api.github.com/repos/steve372a/sanaka/contents/updates/beta.toml?ref=main'
    ]);
    expect(DEFAULT_MANIFEST_URLS.release).toEqual([
      'https://raw.githubusercontent.com/steve372a/sanaka/main/updates/release.toml',
      'https://api.github.com/repos/steve372a/sanaka/contents/updates/release.toml?ref=main'
    ]);
  });

  it('falls back to the contents API when GitHub raw exceeds the request timeout', async () => {
    const fetchImpl = vi.fn((url, options = {}) => {
      if (url.startsWith('https://raw.githubusercontent.com/')) {
        return new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(new Error('request aborted')), { once: true });
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => 'version = "0.0.4"\nchannel = "release"\nmandatory = false\npub_date = "2026-07-29"\nurl = "https://example.com/release"\nnotes = """\nrelease\n"""'
      });
    });
    const service = new UpdateService({
      appVersion: '0.0.3',
      loadSettings: vi.fn(async () => ({ updates: { skippedVersion: '' } })),
      saveSettings: vi.fn(async (value) => value),
      emitToRenderer: vi.fn(),
      openExternal: vi.fn(async () => ({ ok: true })),
      fetchImpl,
      manifestUrls: { release: DEFAULT_MANIFEST_URLS.release },
      requestTimeoutMs: 10
    });

    const result = await service.checkForUpdates({ silent: true });

    expect(result.hasUpdate).toBe(true);
    expect(result.latest?.version).toBe('0.0.4');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1][0]).toBe(DEFAULT_MANIFEST_URLS.release[1]);
  });

  it('falls back to the contents API when GitHub raw returns an HTTP error', async () => {
    const fetchImpl = vi.fn(async (url) => url.startsWith('https://raw.githubusercontent.com/')
      ? { ok: false, status: 503, text: async () => '' }
      : {
          ok: true,
          status: 200,
          text: async () => 'version = "0.0.4"\nchannel = "release"\nmandatory = false\npub_date = "2026-07-29"\nurl = "https://example.com/release"\nnotes = """\nrelease\n"""'
        });
    const service = new UpdateService({
      appVersion: '0.0.3',
      loadSettings: vi.fn(async () => ({ updates: { skippedVersion: '' } })),
      saveSettings: vi.fn(async (value) => value),
      emitToRenderer: vi.fn(),
      openExternal: vi.fn(async () => ({ ok: true })),
      fetchImpl,
      manifestUrls: { release: DEFAULT_MANIFEST_URLS.release },
      requestTimeoutMs: 10
    });

    const result = await service.checkForUpdates({ silent: true });

    expect(result.hasUpdate).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('prefers newer release manifest for beta builds', async () => {
    const fetchImpl = vi.fn(async (url) => ({
      ok: true,
      status: 200,
      text: async () =>
        url.includes('beta')
          ? 'version = "0.0.3-beta"\nchannel = "beta"\nmandatory = false\npub_date = "2026-06-05"\nurl = "https://example.com/beta"\nnotes = """\nbeta\n"""'
          : 'version = "0.0.3"\nchannel = "release"\nmandatory = false\npub_date = "2026-06-05"\nurl = "https://example.com/release"\nnotes = """\nrelease\n"""'
    }));
    const emitToRenderer = vi.fn();
    const service = new UpdateService({
      appVersion: '0.0.1-beta',
      loadSettings: vi.fn(async () => ({ updates: { skippedVersion: '' } })),
      saveSettings: vi.fn(async (value) => value),
      emitToRenderer,
      openExternal: vi.fn(async () => ({ ok: true })),
      fetchImpl
    });

    const result = await service.checkForUpdates({ silent: true });
    expect(result.hasUpdate).toBe(true);
    expect(result.latest?.version).toBe('0.0.3');
    expect(emitToRenderer).toHaveBeenCalledWith('app:update-available', expect.objectContaining({ source: 'automatic' }));
  });

  it('suppresses automatic reminder for skipped version', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => 'version = "0.0.3"\nchannel = "release"\nmandatory = false\npub_date = "2026-06-05"\nurl = "https://example.com/release"\nnotes = """\nrelease\n"""'
    }));
    const emitToRenderer = vi.fn();
    const service = new UpdateService({
      appVersion: '0.0.1',
      loadSettings: vi.fn(async () => ({ updates: { skippedVersion: '0.0.3' } })),
      saveSettings: vi.fn(async (value) => value),
      emitToRenderer,
      openExternal: vi.fn(async () => ({ ok: true })),
      fetchImpl
    });

    const result = await service.checkForUpdates({ silent: true });
    expect(result.hasUpdate).toBe(true);
    expect(emitToRenderer).not.toHaveBeenCalled();
  });

  it('can override remote version for debug checks', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => 'version = "0.0.3"\nchannel = "release"\nmandatory = false\npub_date = "2026-06-05"\nurl = "https://example.com/release"\nnotes = """\nrelease\n"""'
    }));
    const service = new UpdateService({
      appVersion: '0.0.1',
      loadSettings: vi.fn(async () => ({ updates: { skippedVersion: '' } })),
      saveSettings: vi.fn(async (value) => value),
      emitToRenderer: vi.fn(),
      openExternal: vi.fn(async () => ({ ok: true })),
      fetchImpl,
      forcedRemoteVersion: '9.9.9'
    });

    const result = await service.checkForUpdates({ silent: true });
    expect(result.hasUpdate).toBe(true);
    expect(result.latest?.version).toBe('9.9.9');
  });

  it('only re-downloads the installed version when force is enabled', async () => {
    const packageBody = Buffer.from('sanaka update package');
    const digest = 'd726363e83dd78d290e9fd6316fd2277d4a7d48c2749e3a39a9f5ea967cbeb73';
    const manifestText = `version = "0.0.4-beta"
channel = "beta"
mandatory = false
url = "https://example.com/release"
notes = "release"

[[assets]]
platform = "darwin"
arch = "arm64"
file_name = "sanaka.dmg"
url = "https://example.com/sanaka.dmg"
sha256 = "${digest}"
size = ${packageBody.length}
`;
    const downloadsDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'sanaka-update-'));
    const emitDownloadProgress = vi.fn();
    const fetchImpl = vi.fn(async (url) => {
      if (url.endsWith('.dmg')) {
        return new Response(packageBody, { status: 200, headers: { 'content-length': String(packageBody.length) } });
      }
      return { ok: true, status: 200, text: async () => manifestText };
    });
    const service = new UpdateService({
      appVersion: '0.0.4-beta',
      loadSettings: vi.fn(async () => ({ updates: { skippedVersion: '' } })),
      saveSettings: vi.fn(),
      emitToRenderer: vi.fn(),
      openExternal: vi.fn(),
      fetchImpl,
      manifestUrls: { beta: 'https://example.com/beta.toml', release: 'https://example.com/release.toml' },
      downloadsDirectory,
      platform: 'darwin',
      arch: 'arm64',
      emitDownloadProgress
    });

    try {
      expect(await service.downloadLatest()).toEqual(expect.objectContaining({ ok: false, code: 'NO_UPDATE' }));

      const result = await service.downloadLatest({ force: true });

      expect(result).toEqual(expect.objectContaining({ ok: true, fileName: 'sanaka.dmg' }));
      expect(await fs.readFile(result.path)).toEqual(packageBody);
      expect(emitDownloadProgress).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'completed', percent: 100 }));
    } finally {
      await fs.rm(downloadsDirectory, { recursive: true, force: true });
    }
  });
});
