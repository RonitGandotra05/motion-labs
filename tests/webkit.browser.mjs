// WebKit's ephemeral profile reproduces the IndexedDB Blob-write error.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { webkit } from 'playwright';
import { createServer } from 'vite';

const directory = await mkdtemp(path.join(tmpdir(), 'motion-labs-webkit-'));
const source = path.join(directory, 'webkit.mp4');
execFileSync('ffmpeg', [
  '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:duration=12:rate=30',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '8', '-c:a', 'aac', '-shortest', source
], { timeout: 30000 });
assert.ok((await stat(source)).size > 4 * 1024 * 1024);
const server = await createServer({ server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const url = process.env.EDITOR_TEST_URL ?? `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
page.setDefaultTimeout(20000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const menu = async (group, label) => {
  await button(`${group} menu`).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
};
const dbCounts = () => page.evaluate(async () => {
  const request = indexedDB.open('ReactFrameDB');
  const db = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await Promise.all(['media_assets', 'media_chunks'].map(name => new Promise((resolve, reject) => {
      const count = db.transaction(name).objectStore(name).count();
      count.onsuccess = () => resolve(count.result);
      count.onerror = () => reject(count.error);
    })));
  } finally { db.close(); }
});

try {
  await page.goto(url);
  await page.locator('#media-import').setInputFiles(source);
  await page.locator('[data-media-asset]').first().dblclick();
  const clips = page.locator('[data-clip-id]');
  await clips.nth(1).waitFor();
  const [assets, chunks] = await dbCounts();
  assert.equal(assets, 1);
  if (chunks) assert.ok(chunks >= 2, 'The fallback fixture should cross a storage chunk boundary');
  const program = page.locator('.preview-stage').locator('..');
  await button('Play', program).click();
  await button('Pause', program).click();
  await button('Add marker', page.locator('.timeline-panel')).click();
  await page.getByRole('status', { name: 'Project autosave' }).getByText('Project saved locally').waitFor();
  await page.reload();
  await clips.nth(1).waitFor();
  await page.waitForFunction(() => {
    const video = document.querySelector('.preview-stage video');
    return video && video.videoWidth === 640 && video.duration >= 11.9;
  });

  const backup = page.waitForEvent('download');
  await menu('File', 'Download project backup');
  const file = path.join(directory, (await backup).suggestedFilename());
  await (await backup).saveAs(file);
  assert.ok((await stat(file)).size >= (await stat(source)).size);

  await menu('File', 'Export video');
  const exportDialog = page.getByRole('dialog', { name:'Export settings' });
  await exportDialog.getByRole('button', { name:/^HD 720p/ }).click();
  const exportDownload = page.waitForEvent('download', { timeout: 45000 });
  await button('Export Video', exportDialog).click();
  const exported = path.join(directory, 'webkit-export.mp4');
  await (await exportDownload).saveAs(exported);
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', exported]));
  const video = streams.find(stream => stream.codec_type === 'video');
  assert.equal(video.codec_name, 'h264');
  assert.equal(video.width, 1280);
  assert.equal(video.height, 720);
  assert.equal(video.avg_frame_rate, '30/1');
  assert.equal(Number(video.nb_read_frames), 360);
  assert.ok(streams.some(stream => stream.codec_name === 'aac' && stream.channels === 2));
  await exportDialog.waitFor({ state:'hidden' });

  await menu('File', 'Export audio');
  await exportDialog.getByRole('button', { name: /^MP3 Audio/ }).click();
  const mp3Download = page.waitForEvent('download', { timeout: 45000 });
  mp3Download.catch(() => {});
  await button('Export Audio', exportDialog).click();
  const mp3File = path.join(directory, 'webkit-export.mp3');
  await (await mp3Download).saveAs(mp3File);
  const [mp3] = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', mp3File])).streams;
  assert.equal(mp3.codec_name, 'mp3');
  assert.equal(mp3.channels, 2);
  assert.ok(Math.abs(Number(mp3.duration) - 12) < 0.12);

  await menu('Edit', 'Select all');
  await menu('Clip', 'Delete');
  await page.getByRole('status', { name: 'Project autosave' }).getByText('Project saved locally').waitFor();
  await button('Delete webkit.mp4 from project').click();
  await button('Delete').click();
  await page.locator('[data-media-asset]').waitFor({ state: 'detached' });
  assert.deepEqual(await dbCounts(), [0, 0]);
  assert.deepEqual(errors, []);
  console.log(`WebKit passed media import, linked playback, refresh, backup, verified MP4 and MP3 exports, and deletion. IndexedDB chunks used: ${chunks}.`);
} finally {
  await browser.close();
  await server.close();
  await rm(directory, { recursive: true, force: true });
}
