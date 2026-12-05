const { createHash, verify } = require('node:crypto');
const { createWriteStream } = require('node:fs');
const { lstat, mkdir, mkdtemp, rm } = require('node:fs/promises');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const repository = 'RonitGandotra05/motion-labs';
const releaseOrigin = `https://github.com/${repository}/releases`;
const manifestName = 'update-manifest.json';
const manifestLimit = 32 * 1024;
const artifactLimit = 512 * 1024 * 1024;
const format = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const targets = {
  'win32-x64': 'Windows-x64-Setup.exe',
  'darwin-arm64': 'macOS-Apple-Silicon.dmg',
  'darwin-x64': 'macOS-Intel.dmg'
};

function artifactName(version, target) {
  if (!format.test(version) || !Object.hasOwn(targets, target)) throw new Error('Invalid update version or platform.');
  return `Motion-Labs-${version}-${targets[target]}`;
}

function newerVersion(version, installed) {
  if (!format.test(version) || !format.test(installed)) return false;
  const previous = installed.split('.').map(Number);
  for (const [index, part] of version.split('.').map(Number).entries()) {
    if (part !== previous[index]) return part > previous[index];
  }
  return false;
}

function decodeManifest(bytes, publicKey, target) {
  const { payload, signature } = JSON.parse(bytes.toString('utf8'));
  if (typeof payload !== 'string' || typeof signature !== 'string') throw new Error('The update manifest is invalid.');
  const signed = Buffer.from(payload, 'base64');
  const proof = Buffer.from(signature, 'base64');
  if (proof.length !== 64 || !verify(null, signed, publicKey, proof)) throw new Error('The update manifest signature is invalid.');
  const manifest = JSON.parse(signed.toString('utf8'));
  const { version } = manifest;
  if (manifest.schema !== 1 || typeof version !== 'string' || !format.test(version)) throw new Error('The update version is invalid.');
  const asset = manifest.assets?.[target];
  if (!asset || asset.name !== artifactName(version, target) || !Number.isSafeInteger(asset.size) ||
      asset.size < 1 || asset.size > artifactLimit || typeof asset.sha512 !== 'string' || !/^[0-9a-f]{128}$/.test(asset.sha512)) {
    throw new Error('The signed release has no valid installer for this device.');
  }
  return { version, name: asset.name, size: asset.size, sha512: asset.sha512 };
}

function allowedReleaseUrl(url) {
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  if (url.hostname === 'github.com') return url.pathname.toLowerCase().startsWith(`/${repository.toLowerCase()}/releases/`);
  return ['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(url.hostname);
}

async function fetchRelease(url, signal, request = fetch) {
  let next = new URL(url);
  for (let redirects = 0; redirects < 6; redirects++) {
    if (!allowedReleaseUrl(next)) throw new Error('The update server redirected outside GitHub Releases.');
    const response = await request(next, { redirect: 'manual', signal, cache: 'no-store' });
    if (response.status >= 300 && response.status < 400 && response.headers.has('location')) {
      await response.body?.cancel();
      next = new URL(response.headers.get('location'), next);
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(`GitHub Releases returned HTTP ${response.status}. Try again later.`);
    }
    return response;
  }
  throw new Error('The update server returned too many redirects.');
}

async function checkRelease({ publicKey, target, installed, signal, request }) {
  const response = await fetchRelease(`${releaseOrigin}/latest/download/${manifestName}`, signal, request);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > manifestLimit) throw new Error('The update manifest is too large.');
    chunks.push(chunk);
  }
  const release = decodeManifest(Buffer.concat(chunks), publicKey, target);
  return newerVersion(release.version, installed) ? release : null;
}

async function inspectInstaller(file, release) {
  const { createReadStream } = require('node:fs');
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size !== release.size) throw new Error('The installer size changed. Download the update again.');
  const digest = createHash('sha512');
  for await (const bytes of createReadStream(file)) digest.update(bytes);
  if (digest.digest('hex') !== release.sha512) throw new Error('The installer checksum failed. Download the update again.');
}

async function downloadInstaller(release, directory, signal, onProgress, request) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const staged = await mkdtemp(path.join(directory, 'staged-'));
  const file = path.join(staged, release.name);
  let received = 0;
  const hash = createHash('sha512');
  try {
    const response = await fetchRelease(`${releaseOrigin}/download/v${release.version}/${release.name}`, signal, request);
    await pipeline(Readable.fromWeb(response.body), new Transform({
      transform(chunk, _encoding, callback) {
        received += chunk.length;
        if (received > release.size) return callback(new Error('The installer exceeded its signed size.'));
        hash.update(chunk);
        onProgress(received);
        callback(null, chunk);
      }
    }), createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal });
    if (received !== release.size || hash.digest('hex') !== release.sha512) throw new Error('The installer failed its signed size or checksum check.');
    return file;
  } catch (error) {
    await rm(staged, { recursive: true, force: true });
    throw error;
  }
}

module.exports = { artifactName, targets, manifestName, releaseOrigin, newerVersion, decodeManifest, checkRelease, downloadInstaller, inspectInstaller };
