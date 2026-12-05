const { createHash, createPrivateKey, createPublicKey, sign } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { readFile, writeFile } = require('node:fs/promises');
const { homedir } = require('node:os');
const path = require('node:path');
const { artifactName, targets, manifestName } = require('../desktop/update-feed.cjs');

async function main() {
  const [directory, version] = process.argv.slice(2);
  const expected = require('../package.json').version;
  if (!directory || version !== expected) throw new Error(`Usage: npm run sign:release -- <artifact directory> ${expected}`);
  const keyFile = process.env.MOTION_LABS_UPDATE_KEY_FILE || path.join(homedir(), '.config', 'motion-labs-release', 'updates-ed25519.pem');
  const key = createPrivateKey(await readFile(keyFile));
  const pinned = await readFile(path.join(__dirname, '../desktop/update-public-key.pem'));
  if (!pinned.equals(Buffer.from(createPublicKey(key).export({ format: 'pem', type: 'spki' })))) {
    throw new Error('The release key does not match the desktop public key.');
  }

  const assets = {};
  const checksums = [];
  for (const target of Object.keys(targets)) {
    const name = artifactName(version, target);
    const sha512 = createHash('sha512');
    const sha256 = createHash('sha256');
    let size = 0;
    for await (const bytes of createReadStream(path.join(directory, name))) {
      size += bytes.length;
      sha512.update(bytes);
      sha256.update(bytes);
    }
    if (!size || size > 512 * 1024 * 1024) throw new Error(`Unexpected installer size for ${name}.`);
    assets[target] = { name, size, sha512: sha512.digest('hex') };
    checksums.push(`${sha256.digest('hex')}  ${name}`);
  }
  const payload = Buffer.from(JSON.stringify({ schema: 1, version, assets }));
  await writeFile(path.join(directory, manifestName), JSON.stringify({ payload: payload.toString('base64'), signature: sign(null, payload, key).toString('base64') }) + '\n');
  await writeFile(path.join(directory, 'SHA256SUMS.txt'), checksums.join('\n') + '\n');
  console.log(`Signed ${Object.keys(assets).length} desktop installers for version ${version}.`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
