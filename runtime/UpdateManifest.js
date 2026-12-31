const UPDATE_CHANNELS = ['release', 'beta'];
function detectUpdateChannel(version) {
  // 0.9.1-beta retains its version suffix but ships on the release channel.
  if (version === '0.9.1-beta') return 'release';
  return typeof version === 'string' && /beta/i.test(version) ? 'beta' : 'release';
}

function tokenizePreRelease(value) {
  if (!value) return [];
  return value.split('.').filter(Boolean).map((token) => (/^\d+$/.test(token) ? Number(token) : token.toLowerCase()));
}

function parseVersion(version) {
  const normalized = String(version || '').trim();
  const match = normalized.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) return null;
  return {
    raw: normalized,
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    preRelease: tokenizePreRelease(match[4])
  };
}

function compareIdentifiers(left, right) {
  const leftIsNumber = typeof left === 'number';
  const rightIsNumber = typeof right === 'number';
  if (leftIsNumber && rightIsNumber) return left - right;
  if (leftIsNumber) return -1;
  if (rightIsNumber) return 1;
  return String(left).localeCompare(String(right));
}

function compareVersions(leftVersion, rightVersion) {
  const left = parseVersion(leftVersion);
  const right = parseVersion(rightVersion);
  if (!left || !right) {
    return String(leftVersion).localeCompare(String(rightVersion), undefined, { numeric: true, sensitivity: 'base' });
  }
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  if (left.patch !== right.patch) return left.patch - right.patch;

  if (left.preRelease.length === 0 && right.preRelease.length === 0) return 0;
  if (left.preRelease.length === 0) return 1;
  if (right.preRelease.length === 0) return -1;

  const maxLength = Math.max(left.preRelease.length, right.preRelease.length);
  for (let index = 0; index < maxLength; index += 1) {
    const leftPart = left.preRelease[index];
    const rightPart = right.preRelease[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    const diff = compareIdentifiers(leftPart, rightPart);
    if (diff !== 0) return diff;
  }
  return 0;
}

function normalizeManifest(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid update manifest.');
  }

  const version = typeof raw.version === 'string' ? raw.version.trim() : '';
  const channel = typeof raw.channel === 'string' ? raw.channel.trim().toLowerCase() : '';
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  const notes = typeof raw.notes === 'string' ? raw.notes.trim() : '';

  if (!parseVersion(version)) throw new Error('Invalid update version.');
  if (!UPDATE_CHANNELS.includes(channel)) throw new Error('Update manifest has an unsupported channel.');
  if (!url) throw new Error('Update manifest is missing url.');
  if (!notes) throw new Error('Update manifest is missing notes.');

  const assets = Array.isArray(raw.assets)
    ? raw.assets.map((asset) => {
        const platform = typeof asset?.platform === 'string' ? asset.platform.trim() : '';
        const arch = typeof asset?.arch === 'string' ? asset.arch.trim() : '';
        const assetUrl = typeof asset?.url === 'string' ? asset.url.trim() : '';
        const fileName = typeof asset?.file_name === 'string' ? asset.file_name.trim() : '';
        const sha256 = typeof asset?.sha256 === 'string' ? asset.sha256.trim().toLowerCase() : '';
        if (!platform || !arch || !assetUrl || !fileName || !/^[a-f0-9]{64}$/.test(sha256)) {
          throw new Error('Update manifest contains an invalid asset.');
        }
        if (fileName === '.' || fileName === '..' || /[\\/:\x00-\x1f]/.test(fileName)) {
          throw new Error('Update manifest contains an unsafe asset file name.');
        }
        return {
          platform,
          arch,
          url: assetUrl,
          fileName,
          sha256,
          size: Number.isFinite(asset.size) && asset.size > 0 ? Number(asset.size) : undefined
        };
      })
    : [];

  return {
    version,
    channel,
    mandatory: raw.mandatory === true,
    pubDate: typeof raw.pub_date === 'string' ? raw.pub_date.trim() : '',
    url,
    title: typeof raw.title === 'string' ? raw.title.trim() : '',
    notes,
    assets
  };
}

function isManifestCompatible(currentChannel, manifestChannel) {
  if (currentChannel === 'beta') {
    return manifestChannel === 'beta' || manifestChannel === 'release';
  }
  return manifestChannel === 'release';
}

module.exports = { detectUpdateChannel, compareVersions, normalizeManifest, isManifestCompatible };
