const { readFileSync } = require('node:fs');
const { readdir, lstat, rm } = require('node:fs/promises');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { targets, checkRelease, downloadInstaller, inspectInstaller } = require('./update-feed.cjs');

function launchWindowsUpdate(installer) {
  // NSIS picks up the registered install directory and launches the updated app.
  const child = spawn(installer, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', error => console.error('Could not start Motion Labs installer:', error.message));
  child.unref();
  return child;
}

async function discardExpired(directory) {
  const limit = Date.now() - 7 * 24 * 60 * 60 * 1000;
  for (const name of await readdir(directory).catch(() => [])) {
    if (!/^staged-[A-Za-z0-9]+$/.test(name)) continue;
    const artifact = path.join(directory, name);
    const info = await lstat(artifact).catch(() => null);
    if (info?.isDirectory() && info.mtimeMs < limit) await rm(artifact, { recursive: true, force: true }).catch(() => {});
  }
}

function createUpdates({ app, shell, directory, publish }) {
  const target = `${process.platform}-${process.arch}`;
  const enabled = app.isPackaged && Object.hasOwn(targets, target);
  const installed = app.getVersion();
  const platform = process.platform;
  let state = { status: enabled ? 'idle' : 'unavailable', installed, platform };
  let release;
  let staged;
  let transfer;
  const get = () => state;
  const set = (status, values = {}) => {
    state = { status, installed, platform, ...(release && { version: release.version, size: release.size }), ...values };
    publish(state);
    return state;
  };
  const error = reason => set('error', { message: reason instanceof Error ? reason.message : 'Could not complete the update.' });

  async function check() {
    if (!enabled || ['checking', 'downloading', 'ready', 'installing'].includes(state.status)) return get();
    release = undefined;
    set('checking');
    try {
      release = await checkRelease({ publicKey: readFileSync(path.join(__dirname, 'update-public-key.pem')), target, installed,
        signal: AbortSignal.timeout(20_000) });
      return set(release ? 'available' : 'current');
    } catch (reason) { return error(reason); }
  }

  async function download() {
    if (!release || !['available', 'error'].includes(state.status)) return get();
    transfer = new AbortController();
    const active = transfer;
    set('downloading', { received: 0 });
    try {
      let previous = 0;
      const signal = AbortSignal.any([active.signal, AbortSignal.timeout(20 * 60_000)]);
      staged = await downloadInstaller(release, directory, signal, received => {
        if (Date.now() - previous < 150) return;
        previous = Date.now();
        set('downloading', { received });
      });
      return set('ready');
    } catch (reason) {
      return active.signal.aborted ? set('available') : error(reason);
    } finally { transfer = undefined; }
  }

  async function install() {
    if (state.status !== 'ready' || !staged || !release) return get();
    set('installing');
    try {
      await inspectInstaller(staged, release);
      if (platform === 'darwin') {
        const reason = await shell.openPath(staged);
        if (reason) throw new Error('The disk image could not be opened. Download the update again.');
        set('ready');
        app.quit();
        return get();
      }
      const installFile = staged;
      const finish = () => launchWindowsUpdate(installFile);
      app.once('quit', finish);
      setTimeout(() => {
        app.removeListener('quit', finish);
        if (state.status === 'installing') set('ready', { message: 'The editor stayed open. Save your work and try again.' });
      }, 5000).unref();
      app.quit();
      return get();
    } catch (reason) { return error(reason); }
  }

  if (enabled) {
    void discardExpired(directory).catch(() => {});
    setTimeout(() => { if (state.status === 'idle') void check(); }, 4500).unref();
    setInterval(() => { if (['idle', 'current', 'error'].includes(state.status)) void check(); }, 6 * 60 * 60_000).unref();
  }
  return { get, check, download, cancel: () => transfer?.abort(), install };
}

module.exports = { createUpdates, launchWindowsUpdate };
