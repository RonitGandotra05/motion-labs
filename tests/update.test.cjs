const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync, sign } = require('node:crypto');
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { artifactName, newerVersion, decodeManifest, checkRelease, downloadInstaller, inspectInstaller } = require('../desktop/update-feed.cjs');

const keys = generateKeyPairSync('ed25519');
const version = '1.0.12';
const target = 'win32-x64';
const binary = Buffer.from('test-only installer bytes');
const asset = { name: artifactName(version, target), size: binary.length, sha512: createHash('sha512').update(binary).digest('hex') };
const envelope = (metadata = { schema: 1, version, assets: { [target]: asset } }, key = keys.privateKey) => {
  const body = Buffer.from(JSON.stringify(metadata));
  return Buffer.from(JSON.stringify({ payload: body.toString('base64'), signature: sign(null, body, key).toString('base64') }));
};
const release = { version, ...asset };

test('release versions compare numerically and reject downgrades and prereleases', () => {
  assert.ok(newerVersion('1.0.12', '1.0.9'));
  assert.equal(newerVersion('1.0.9', '1.0.12'), false);
  assert.equal(newerVersion('1.0.12', '1.0.12'), false);
  assert.equal(newerVersion('2.0.0-beta.1', '1.0.12'), false);
});

test('signature is pinned and requires the platform-specific asset name and bounded size', () => {
  assert.deepEqual(decodeManifest(envelope(), keys.publicKey, target), release);
  const outsider = generateKeyPairSync('ed25519');
  assert.throws(() => decodeManifest(envelope(undefined, outsider.privateKey), keys.publicKey, target), /signature/);
  assert.throws(() => decodeManifest(envelope(), keys.publicKey, 'darwin-arm64'), /no valid installer/);
  for (const fields of [{ name: '../Other.exe' }, { size: 1e9 }, { sha512: 'wrong' }]) {
    assert.throws(() => decodeManifest(envelope({ schema: 1, version, assets: { [target]: { ...asset, ...fields } } }), keys.publicKey, target), /no valid installer/);
  }
});

test('signed checks accept GitHub CDN redirects and refuse other hosts or oversized responses', async () => {
  const request = async url => url.hostname === 'github.com'
    ? new Response(null, { status: 302, headers: { location: 'https://release-assets.githubusercontent.com/manifest' } })
    : new Response(envelope());
  const check = { publicKey: keys.publicKey, installed: '1.0.1', target, request };
  assert.deepEqual(await checkRelease(check), release);
  assert.equal(await checkRelease({ ...check, installed: version }), null);
  await assert.rejects(checkRelease({ ...check, request: async () => new Response(null, {
    status: 302, headers: { location: 'https://example.com/' }
  }) }), /outside GitHub/);
  await assert.rejects(checkRelease({ ...check, request: async () => new Response(Buffer.alloc(40_000)) }), /too large/);
});

test('download is streamed, staged, and checked again before applying', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-labs-update-unit-'));
  try {
    const progress = [];
    const file = await downloadInstaller(release, directory, undefined, bytes => progress.push(bytes), async url => {
      assert.ok(url.pathname.endsWith(`/v${version}/${asset.name}`));
      return new Response(binary);
    });
    assert.deepEqual(await readFile(file), binary);
    assert.equal(progress.at(-1), binary.length);
    await inspectInstaller(file, release);
    await writeFile(file, Buffer.alloc(binary.length));
    await assert.rejects(inspectInstaller(file, release), /checksum/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('cancellation and truncated, oversized, or corrupted installers leave no staged files', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-labs-update-errors-'));
  try {
    for (const bytes of [binary.subarray(1), Buffer.alloc(binary.length), Buffer.concat([binary, binary])]) {
      await assert.rejects(downloadInstaller(release, directory, undefined, () => {}, async () => new Response(bytes)), /signed size|checksum/);
      assert.deepEqual(await readdir(directory), []);
    }
    const cancel = new AbortController();
    cancel.abort();
    await assert.rejects(downloadInstaller(release, directory, cancel.signal, () => {}, async () => new Response(binary)), { name: 'AbortError' });
    assert.deepEqual(await readdir(directory), []);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
