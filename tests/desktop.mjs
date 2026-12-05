import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright';

const profile = await mkdtemp(path.join(tmpdir(), 'motion-labs-desktop-'));
const audio = path.join(profile, 'Tone.wav');
const run = (command, args) => execFileSync(command, args, { timeout: 30000, encoding: 'utf8' });
const launch = () => electron.launch({ args: ['.'], env: { ...process.env, MOTION_LABS_TEST_PROFILE: profile } });
const errors = [];
let app;
let page;
const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const menu = async item => {
  await btn('File menu').click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
};
const saved = () => page.getByRole('status', { name: 'Project autosave' }).getByText('Project saved locally').waitFor();
const current = () => page.evaluate(async () => {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('ReactFrameDB');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('project_state').objectStore('project_state').get('current');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
});
const openWindow = async () => {
  app = await launch();
  page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForURL('motionlabs://editor/');
  await btn('File menu').waitFor();
};
const findDownload = async extension => {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const file = (await readdir(profile)).find(name => name.endsWith(extension));
    if (file && !(await readdir(profile)).some(name => name.endsWith('.crdownload'))) return path.join(profile, file);
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`No ${extension} download found`);
};

try {
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', '-y', audio]);
  await openWindow();
  assert.equal(await app.evaluate(({ app }) => app.getPath('sessionData')), profile);
  assert.deepEqual(await page.evaluate(async () => ({
    secure: isSecureContext,
    bridge: typeof window.motionLabsDesktop?.revealLibrary,
    fileStorage: Boolean(await navigator.storage.getDirectory())
  })), { secure: true, bridge: 'function', fileStorage: true });

  await btn('Rename current project: Untitled project').click();
  let dialog = page.getByRole('dialog', { name: 'Rename project' });
  await dialog.getByLabel('Project name').fill('Desktop edit');
  await btn('Save name', dialog).click();
  await btn('Rename current project: Desktop edit').waitFor();

  const photo = { name: 'Photo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="green"/></svg>') };
  const importFiles = page.locator('#media-import');
  await importFiles.setInputFiles(photo);
  await page.locator('[data-media-asset]').filter({ hasText: 'Photo.svg' }).waitFor();
  await importFiles.setInputFiles(audio);
  const lane = name => page.locator('[data-track-id]', { has: btn(`Lock ${name}`) }).locator('.timeline-track-lane');
  for (const [file, track, x] of [['Photo.svg', 'V1', 310], ['Tone.wav', 'A1', 140]]) {
    await page.locator('[data-media-asset]').filter({ hasText: file }).dragTo(lane(track), { force: true, targetPosition: { x, y: 18 } });
  }
  await page.locator('[data-clip-id]').nth(1).waitFor();
  await saved();
  const placed = (await current()).elements;
  assert.ok(placed.every(clip => clip.startTime > 0));
  assert.notEqual(placed[0].startTime, placed[1].startTime);
  await btn('Delete Gaps').click();
  await saved();
  const compacted = (await current()).elements;
  assert.deepEqual(compacted.map(clip => clip.startTime), [0, 0]);

  await menu('Save project');
  await saved();
  assert.ok(!(await readdir(profile)).some(name => name.endsWith('.motionlabs')));
  await menu('Download project backup');
  assert.match(await findDownload('.motionlabs'), /Desktop edit-\d+\.motionlabs$/);

  await menu('New project');
  dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Project name').fill('desktop edit');
  await btn('Create project', dialog).click();
  await btn('Rename current project: desktop edit (2)').waitFor();
  await saved();
  await app.close();
  app = undefined;

  await openWindow();
  await btn('Rename current project: desktop edit (2)').waitFor();
  assert.equal(await page.locator('[data-media-asset]').count(), 0);
  await menu('Open project');
  dialog = page.getByRole('dialog', { name: 'Open project' });
  await btn('Open library folder', dialog).waitFor();
  await btn('Rename Desktop edit', dialog).click();
  await dialog.getByLabel('Project name').fill('Recovered edit');
  await btn('Save name', dialog).click();
  await btn('Open Recovered edit', dialog).click();
  await btn('Rename current project: Recovered edit').waitFor();
  await page.locator('[data-clip-id]').nth(1).waitFor();
  await saved();
  assert.deepEqual((await current()).elements.map(clip => clip.id), compacted.map(clip => clip.id));
  assert.equal(await page.locator('[data-media-asset]').count(), 2);

  await menu('Open project');
  await btn('Delete desktop edit (2)', dialog).click();
  await btn('Delete project and media', dialog).click();
  await btn('Delete desktop edit (2)', dialog).waitFor({ state: 'hidden' });
  await btn('Close', dialog).click();

  await menu('Export video');
  dialog = page.getByRole('dialog', { name: 'Export settings' });
  const confirm = btn('Export Video', dialog);
  const unsupported = dialog.getByRole('alert');
  await page.waitForFunction(() => {
    const settings = document.querySelector('[aria-label="Export settings"]');
    return settings?.querySelector('[role="alert"]') || [...(settings?.querySelectorAll('button') ?? [])]
      .some(button => button.textContent.trim() === 'Export Video' && !button.disabled);
  });
  let extension = '.mp4';
  if (await unsupported.isVisible()) {
    assert.equal(process.platform, 'win32', await unsupported.innerText());
    assert.match(await unsupported.innerText(), /encode|export format/);
    console.log(`Windows encoder check: ${(await unsupported.innerText()).split('\n')[0]}`);
    await page.waitForFunction(() => document.activeElement?.classList.contains('export-error'));
    await btn('Try WebM', unsupported).click();
    await unsupported.waitFor({ state: 'hidden' });
    extension = '.webm';
  }
  const preview = dialog.getByRole('region', { name: 'Export preview' });
  await btn('Sequence', preview).click();
  assert.equal(await btn('Sequence', preview).getAttribute('aria-pressed'), 'true');
  await btn('Output', preview).click();
  await btn('Play preview', preview).click();
  await page.waitForFunction(() => Number(document.querySelector('.export-preview input')?.value) > 0.1);
  await btn('Pause preview', preview).click();
  const position = preview.getByRole('slider', { name: 'Export preview position' });
  await position.focus();
  await position.press('Home');
  assert.equal(Number(await position.inputValue()), 0);
  await confirm.click();
  const output = await findDownload(extension);
  const metadata = JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', output]));
  const videoStream = metadata.streams.find(stream => stream.codec_type === 'video');
  assert.equal(videoStream.codec_name, extension === '.mp4' ? 'h264' : 'vp9');
  assert.equal(videoStream.width, 1920);
  assert.equal(metadata.streams.find(stream => stream.codec_type === 'audio').codec_name, extension === '.mp4' ? 'aac' : 'opus');
  assert.ok(Math.abs(Number(metadata.format.duration) - Math.max(...compacted.map(clip => clip.duration))) < 0.12);
  await menu('Export audio');
  await dialog.getByRole('button', { name: /^MP3 Audio/ }).click();
  await btn('128 kbps', dialog).click();
  await btn('Export Audio', dialog).click();
  const mp3 = await findDownload('.mp3');
  const mp3Metadata = JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', mp3]));
  assert.equal(mp3Metadata.streams[0].codec_name, 'mp3');
  assert.equal(mp3Metadata.streams[0].sample_rate, '48000');
  assert.equal(mp3Metadata.streams[0].channels, 2);
  if (extension === '.mp4') {
    await page.context().addInitScript(() => {
      const original = AudioEncoder.isConfigSupported.bind(AudioEncoder);
      AudioEncoder.isConfigSupported = config => config.codec.startsWith('mp4a')
        ? Promise.resolve({ supported: false, config }) : original(config);
    });
    await page.reload();
    await page.locator('[data-clip-id]').nth(1).waitFor();
    await menu('Export video');
    await dialog.getByLabel('Filename').fill('codec-software');
    await dialog.getByRole('button', { name: /^HD 720p/ }).click();
    await btn('Export Video', dialog).click();
    const software = await findDownload('codec-software.mp4');
    const softwareMetadata = JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', software]));
    assert.ok(softwareMetadata.streams.some(stream => stream.codec_name === 'aac' && stream.channels === 2));
  }

  await app.evaluate(({ app, ipcMain, BrowserWindow }) => {
    const status = (name, fields = {}) => ({ status: name, installed: app.getVersion(), platform: 'win32', ...fields });
    const window = BrowserWindow.getAllWindows()[0];
    const handlers = {
      check: () => status('available', { version: '9.0.0', size: 1024 }),
      download: () => status('ready', { version: '9.0.0', size: 1024 }),
      install: () => status('ready', { version: '9.0.0', size: 1024, message: 'Test installer verified' })
    };
    for (const [action, handler] of Object.entries(handlers)) {
      ipcMain.removeHandler(`update:${action}`);
      ipcMain.handle(`update:${action}`, event => {
        const snapshot = handler();
        event.sender.send('update:state', snapshot);
        return snapshot;
      });
    }
    window.webContents.send('update:state', status('idle'));
  });
  await btn('Help menu').click();
  await page.getByRole('menuitem', { name: 'Check for updates', exact: true }).click();
  const updater = page.getByRole('dialog', { name: 'Motion Labs updates' });
  await updater.getByText(/Version 9\.0\.0 is available/).waitFor();
  await btn('Close', updater).click();
  await btn('Update available').click();
  await btn('Download update', updater).click();
  await btn('Save and restart', updater).click();
  await updater.getByText('Test installer verified').waitFor();
  assert.equal((await current()).name, 'Recovered edit');
  assert.deepEqual(errors, []);
  console.log(`Electron ${process.platform}/${process.arch}: isolated disk storage, rename, duplicate names, timeline drag, gap deletion, Save, backup, relaunch, history deletion, preview, MP3, and ${extension === '.mp4' ? 'H.264/AAC MP4' : 'VP9/Opus WebM recovery'} export passed.`);
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true });
}
