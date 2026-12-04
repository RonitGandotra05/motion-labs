import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const dir = await mkdtemp(path.join(tmpdir(), 'motion-labs-editor-'));
const source = path.join(dir, 'clip.mp4');
const silent = path.join(dir, 'silent.mp4');
const broken = path.join(dir, 'broken.mp4');
await writeFile(broken, 'invalid');
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args], { timeout: 30000 });
ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', source);
ffmpeg('-i', source, '-an', '-c:v', 'copy', silent);

const server = await createServer({ server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const url = process.env.EDITOR_TEST_URL ?? `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true, permissions: ['camera', 'microphone'] });
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const menu = async (group, name) => {
  await button(`${group} menu`).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
};
const readProject = target => target.evaluate(async () => {
  const store = await new Promise((resolve, reject) => {
    const open = indexedDB.open('ReactFrameDB');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const request = store.transaction('project_state').objectStore('project_state').get('current');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { store.close(); }
});
const saved = async () => {
  await page.getByRole('status', { name: 'Project autosave' }).getByText('Project saved locally').waitFor();
  return readProject(page);
};
const clips = page.locator('[data-clip-id]');
const program = page.locator('.preview-stage').locator('..');
const sourceMonitor = page.locator('.source-monitor');
const seek = async (value, scope = program) => {
  const slider = scope.getByRole('slider', { name: 'Playback position' });
  await slider.focus();
  await slider.press('Home');
  await slider.evaluate((input, position) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(position));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
};
const drag = async (locator, dx, dy = 0, modifier) => {
  const box = await locator.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  if (modifier) await page.keyboard.down(modifier);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 8 });
  await page.mouse.up();
  if (modifier) await page.keyboard.up(modifier);
};

try {
  await page.goto(url);
  await button('File menu').waitFor();
  await page.evaluate(() => localStorage.setItem('gemini_api_key', 'retired-test-key'));
  await page.reload();
  await button('File menu').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('gemini_api_key')), null);
  assert.equal(await button('Settings').count(), 0);
  assert.equal(await button('Generators').count(), 0);
  assert.equal(await page.locator('[data-tip="Generate AI Component"]').count(), 0);
  assert.ok(await button('Play', program).isDisabled());
  const workspace = page.getByRole('navigation', { name: 'Workspace' });
  const sourceDock = page.getByRole('region', { name: 'Source Monitor', exact: true });
  const programDock = page.getByRole('region', { name: 'Program Monitor', exact: true });
  const inspector = page.getByRole('region', { name: 'Clip inspector', exact: true });
  const editTimeline = page.getByRole('region', { name: 'Timeline', exact: true });
  for (const panel of [sourceDock, programDock, inspector, editTimeline]) assert.ok(await panel.isVisible());
  assert.ok(await programDock.getByText('No clips in the sequence').isVisible());
  await page.setViewportSize({ width: 1280, height: 720 });
  const audioLane = page.locator('[data-track-id]', { has: button('Lock A1') });
  assert.ok(await audioLane.evaluate(row =>
    row.getBoundingClientRect().bottom <= row.closest('.custom-scrollbar').getBoundingClientRect().bottom));
  await page.setViewportSize({ width: 1440, height: 1000 });
  const toolbar = page.getByRole('group', { name: 'Timeline tools' });
  assert.equal(await toolbar.getByRole('button').count(), 11);
  assert.ok(await toolbar.evaluate(element => element.scrollWidth <= element.clientWidth));
  const resizer = page.getByRole('separator', { name: 'Resize source and project panels' });
  const originalWidth = (await sourceDock.boundingBox()).width;
  await resizer.press('ArrowRight');
  assert.equal((await sourceDock.boundingBox()).width, originalWidth + 12);
  await drag(resizer, 18);
  assert.equal((await sourceDock.boundingBox()).width, originalWidth + 30);
  await button('Color', workspace).click();
  assert.equal(await button('Color', inspector).getAttribute('aria-pressed'), 'true');
  assert.ok((await editTimeline.boundingBox()).height > 100);
  await button('Audio', workspace).click();
  assert.equal(await button('Mixer', inspector).getAttribute('aria-pressed'), 'true');
  await menu('Window', 'Reset workspace');
  assert.equal(await button('Edit', workspace).getAttribute('aria-pressed'), 'true');
  assert.equal((await sourceDock.boundingBox()).width, originalWidth);
  await page.keyboard.press('Shift+Digit2');
  assert.equal(await page.evaluate(() => document.activeElement.closest('#source-panel')?.id), 'source-panel');
  await button('Export').click();
  await page.getByRole('dialog', { name: 'Export settings' }).waitFor();
  await page.keyboard.press('Escape');
  await button('Switch to light theme').click();
  assert.equal(await page.locator('html').evaluate(el => el.classList.contains('dark')), false);
  await button('Switch to dark theme').click();
  await page.locator('#media-import').setInputFiles([source, silent, broken]);
  await page.getByText('Could not import media', { exact: true }).waitFor();
  await page.getByText(/broken\.mp4.*Check that it plays in another app/).waitFor();
  await button('OK').click();
  assert.equal(await page.locator('[data-media-asset]').count(), 2);
  await button('Grid').click();
  assert.equal(await button('Grid').getAttribute('aria-pressed'), 'true');
  const gridThumbnail = page.locator('[data-media-asset] video').first();
  const thumbnailHeight = () => gridThumbnail.evaluate(video => video.parentElement.getBoundingClientRect().height);
  const initialThumbnailHeight = await thumbnailHeight();
  await button('Larger thumbnails').click();
  assert.ok(await thumbnailHeight() > initialThumbnailHeight);
  const smallerThumbnails = button('Smaller thumbnails');
  for (let step = 0; step < 3; step++) {
    const previousHeight = await thumbnailHeight();
    await smallerThumbnails.click();
    assert.ok(await thumbnailHeight() < previousHeight);
  }
  assert.ok(await smallerThumbnails.isDisabled());
  await button('List').click();
  await page.getByRole('textbox', { name: 'Search media' }).fill('silent');
  assert.equal(await page.locator('[data-media-asset]').count(), 1);
  await page.getByRole('textbox', { name: 'Search media' }).clear();

  const media = name => page.locator('[data-media-asset]', { has: page.getByText(name, { exact: true }) });
  const firstVideoLane = page.locator('[data-track-id]', { has: button('Lock V1') }).locator('.timeline-track-lane');
  await media('silent.mp4').dragTo(audioLane.locator('.timeline-track-lane'), { targetPosition: { x: 70, y: 20 } });
  await button('Lock V1').click();
  await media('silent.mp4').dragTo(firstVideoLane, { targetPosition: { x: 70, y: 20 } });
  await button('Lock V1').click();
  assert.equal((await saved()).elements.length, 0);
  await media('silent.mp4').dragTo(firstVideoLane, { targetPosition: { x: 70, y: 20 } });
  await clips.first().waitFor();
  const dropped = (await saved()).elements[0];
  assert.equal(dropped.name, 'silent.mp4');
  const secondVideoLane = page.locator('[data-track-id]', { has: button('Lock V2') }).locator('.timeline-track-lane');
  const firstClipStart = await clips.first().evaluate(clip => parseFloat(clip.style.left));
  await media('silent.mp4').dragTo(secondVideoLane, { targetPosition: { x: firstClipStart + 5, y: 20 } });
  await clips.nth(1).waitFor();
  const snapped = (await saved()).elements.find(clip => clip.id !== dropped.id);
  assert.notEqual(snapped.trackId, dropped.trackId);
  assert.equal(snapped.startTime, dropped.startTime);
  await menu('Edit', 'Undo');
  await clips.first().click();
  await programDock.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal((await saved()).elements[0].x, dropped.x + 1);
  await menu('Edit', 'Undo');
  assert.equal((await saved()).elements[0].x, dropped.x);
  await menu('Edit', 'Undo');
  await page.setViewportSize({ width: 1280, height: 720 });
  await media('silent.mp4').dragTo(firstVideoLane, { targetPosition: { x: 180, y: 20 } });
  const bottomGap = audioLane.getByRole('button', { name: 'Sequence gap at 00:00' });
  await bottomGap.waitFor();
  const gapBox = await bottomGap.boundingBox();
  await page.mouse.click(gapBox.x + gapBox.width - 8, gapBox.y + gapBox.height - 3, { button: 'right' });
  const deleteAllGaps = button('Delete All Gaps');
  assert.ok(await deleteAllGaps.evaluate(item => item.getBoundingClientRect().bottom <= window.innerHeight));
  await deleteAllGaps.click();
  assert.equal((await saved()).elements[0].startTime, 0);
  await menu('Edit', 'Undo');
  await menu('Edit', 'Undo');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await media('clip.mp4').dragTo(sourceDock);
  await sourceMonitor.locator('video').waitFor();
  const timelineDivider = page.getByRole('separator', { name: 'Resize timeline' });
  await timelineDivider.press('End');
  assert.ok(await sourceMonitor.locator('video').evaluate(video => video.clientHeight >= 50));
  await menu('Window', 'Reset workspace');
  await sourceMonitor.getByLabel('Source zoom').selectOption('200');
  assert.equal(await sourceMonitor.locator('video').evaluate(el => el.style.transform), 'scale(2)');
  await button('Play', sourceMonitor).click();
  await button('Pause', sourceMonitor).click();
  await button('Go to end', sourceMonitor).click();
  await button('Go to start', sourceMonitor).click();
  await button('Next frame', sourceMonitor).click();
  await button('Previous frame', sourceMonitor).click();
  await seek(0.5, sourceMonitor);
  await button('Mark in', sourceMonitor).click();
  await seek(5.5, sourceMonitor);
  await button('Mark out', sourceMonitor).click();
  await button('Insert', sourceMonitor).click();
  await clips.nth(1).waitFor();
  let project = await saved();
  assert.equal(project.elements.length, 2);
  assert.ok(project.elements.every(clip => Math.abs(clip.duration - 5) < 0.05 && Math.abs(clip.mediaOffset - 0.5) < 0.05));
  assert.equal(new Set(project.elements.map(clip => clip.groupId)).size, 1);
  const linkedAudio = project.elements.find(clip => clip.type === 'AUDIO');
  await menu('Clip', 'Ungroup clips');
  await page.locator(`[data-clip-id="${linkedAudio.id}"]`).click();
  await menu('Clip', 'Delete');
  assert.deepEqual((await saved()).elements.map(clip => clip.type), ['VIDEO']);
  await menu('Edit', 'Undo');
  await menu('Edit', 'Undo');
  assert.ok((await saved()).elements.every(clip => clip.groupId));
  assert.equal(await program.locator('video').count(), 1);
  await button('Play', program).click();
  await page.waitForFunction(() => Number(document.querySelector('[role="meter"]')?.getAttribute('aria-valuenow')) > 0);
  await button('Pause', program).click();
  await button('Go to start', program).click();
  const originalId = project.elements.find(clip => clip.type === 'VIDEO').id;

  await seek(2);
  await sourceMonitor.focus();
  await page.keyboard.press('f');
  await page.waitForFunction(() => Math.abs(document.querySelector('.source-monitor video')?.currentTime - 2.5) < 0.06);
  await sourceMonitor.getByLabel('Source video track').selectOption({ label: 'Video 1' });
  await sourceMonitor.getByLabel('Source audio track').selectOption({ label: 'Audio 1' });
  await seek(0.5, sourceMonitor);
  await page.keyboard.press('i');
  await seek(1.5, sourceMonitor);
  await page.keyboard.press('o');
  await button('Overwrite', sourceMonitor).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-clip-id]').length === 6);
  project = await saved();
  assert.equal(project.elements.length, 6);
  assert.equal(project.elements.find(clip => clip.type === 'VIDEO' && Math.abs(clip.startTime - 2) < 0.05).duration, 1);
  assert.ok(project.elements.some(clip => Math.abs(clip.startTime - 3) < 0.05 && Math.abs(clip.mediaOffset - 3.5) < 0.05));
  await menu('Edit', 'Undo');
  assert.equal((await saved()).elements.length, 2);
  await seek(2);
  await sourceMonitor.focus();
  await page.keyboard.press(',');
  await page.waitForFunction(() => document.querySelectorAll('[data-clip-id]').length === 6);
  project = await saved();
  assert.ok(Math.abs(Math.max(...project.elements.map(clip => clip.startTime + clip.duration)) - 6) < 0.05);
  assert.ok(project.elements.some(clip => Math.abs(clip.startTime - 3) < 0.05 && Math.abs(clip.mediaOffset - 2.5) < 0.05));
  await menu('Edit', 'Undo');
  assert.equal((await saved()).elements.length, 2);
  await seek(1);
  await menu('Sequence', 'Mark sequence in');
  await seek(3);
  await menu('Sequence', 'Mark sequence out');
  await menu('Sequence', 'Lift marked range');
  project = await saved();
  assert.equal(project.elements.length, 4);
  assert.ok(project.elements.some(clip => Math.abs(clip.startTime - 3) < 0.05));
  await menu('Edit', 'Undo');
  await seek(1);
  await menu('Sequence', 'Mark sequence in');
  await seek(3);
  await menu('Sequence', 'Mark sequence out');
  await menu('Sequence', 'Extract marked range');
  project = await saved();
  assert.equal(project.elements.length, 4);
  assert.ok(project.elements.some(clip => Math.abs(clip.startTime - 1) < 0.05));
  assert.ok(Math.abs(Math.max(...project.elements.map(clip => clip.startTime + clip.duration)) - 3) < 0.05);
  await menu('Edit', 'Undo');
  await button('Go to start', program).click();

  await button('Razor Tool (C)').click();
  const box = await page.locator(`[data-clip-id="${originalId}"]`).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await clips.nth(3).waitFor();
  project = await saved();
  assert.equal(project.elements.length, 4);
  assert.equal(new Set(project.elements.map(clip => clip.groupId)).size, 2);
  await menu('Edit', 'Undo');
  assert.equal((await saved()).elements.length, 2);
  await menu('Edit', 'Redo');
  assert.equal((await saved()).elements.length, 4);

  await button('Selection Tool (V)').click();
  await button('Snap in timeline').click();
  assert.equal(await button('Snap in timeline').getAttribute('aria-pressed'), 'false');
  await button('Lock A1').click();
  await page.locator(`[data-clip-id="${originalId}"]`).click();
  await page.keyboard.press('Delete');
  assert.equal((await readProject(page)).elements.length, 4);
  await button('Lock A1').click();
  await button('Mute A1').click();
  assert.equal((await saved()).tracks.find(track => track.type === 'audio').isMuted, true);
  await button('Solo A1').click();
  assert.equal((await saved()).tracks.find(track => track.type === 'audio').isSoloed, true);
  await button('Mute A1').click();
  await button('Solo A1').click();

  const left = page.locator(`[data-clip-id="${originalId}"]`);
  const beforeTrim = (await saved()).elements.find(clip => clip.id === originalId).duration;
  await drag(left.locator('[data-trim-edge="right"]'), -35);
  project = await saved();
  const pair = project.elements.filter(clip => clip.groupId === project.elements.find(clip => clip.id === originalId).groupId);
  assert.ok(pair.every(clip => clip.duration < beforeTrim && clip.duration === pair[0].duration));
  await menu('Edit', 'Undo');
  assert.equal((await saved()).elements.find(clip => clip.id === originalId).duration, beforeTrim);
  await button('Track Select Forward (A)').click();
  await left.click();
  await menu('Clip', 'Duplicate');
  assert.equal((await saved()).elements.length, 8);
  await menu('Edit', 'Undo');

  await button('Selection Tool (V)').click();
  await left.click();
  await menu('Window', 'Audio mixer');
  const mixer = inspector.getByRole('region', { name: 'Audio mixer', exact: true });
  await mixer.getByRole('slider', { name: 'Audio 1 volume' }).press('Home');
  assert.equal((await saved()).tracks.find(track => track.type === 'audio').volume, 0);
  await mixer.getByRole('slider', { name: 'Audio 1 volume' }).press('End');
  await page.keyboard.press('Escape');
  await programDock.focus();
  await page.keyboard.press('Shift+Digit7');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'project-panel');
  await page.getByRole('textbox', { name: 'Search effects' }).fill('gray');
  await button('Grayscale').click();
  assert.equal((await saved()).elements.find(clip => clip.id === originalId).props.grayscale, 1);
  await menu('Window', 'Color');
  await button('Noir').click();
  assert.equal((await saved()).elements.find(clip => clip.id === originalId).props.lutPreset, 'noir');
  await button('Reset color').click();
  assert.equal((await saved()).elements.find(clip => clip.id === originalId).props.lutPreset, 'none');
  await button('Toggle safe margins', program).click();
  await button('Toggle center guides', program).click();
  assert.equal(await button('Toggle center guides', program).getAttribute('aria-pressed'), 'true');
  await program.getByLabel('Sequence aspect ratio').selectOption('9:16');
  await seek(1);
  await button('Add marker', page.locator('.timeline-panel')).click();
  project = await saved();
  assert.equal(project.aspectRatio, '9:16');
  assert.ok(Math.abs(project.markers[0].time - 1) < 0.06);
  await seek(2);
  await programDock.focus();
  await page.keyboard.press('Alt+Shift+m');
  assert.ok(Math.abs(Number(await program.getByRole('slider', { name: 'Playback position' }).inputValue()) - 1) < 0.06);

  await menu('Window', 'Project');
  await button('Delete clip.mp4 from project').click();
  await button('Delete').click();
  await page.getByText('Media is in use', { exact: true }).waitFor();
  await button('OK').click();
  const exportDialog = page.getByRole('dialog', { name: 'Export settings' });
  const renderer = /\/(?:assets\/renderVideo-[^/]+\.js|utils\/renderVideo\.ts)(?:\?.*)?$/;
  const failRenderer = route => route.abort();
  await page.route(renderer, failRenderer);
  await menu('File', 'Export video');
  await button('Export Video', exportDialog).click();
  await exportDialog.getByRole('alert').getByText(/video exporter could not load.*reload Motion Labs/).waitFor();
  await page.unroute(renderer, failRenderer);
  await page.reload();
  await clips.nth(3).waitFor();
  await menu('File', 'Export video');
  await exportDialog.getByLabel('Filename').fill('editor-workflow');
  await exportDialog.getByRole('button', { name: /^HD 720p/ }).click();
  const exported = page.waitForEvent('download', { timeout: 30000 });
  await button('Export Video', exportDialog).click();
  const mp4 = path.join(dir, (await exported).suggestedFilename());
  await (await exported).saveAs(mp4);
  const metadata = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', mp4]));
  assert.equal(metadata.streams.find(stream => stream.codec_type === 'video').height, 1280);
  assert.ok(metadata.streams.some(stream => stream.codec_type === 'audio'));
  assert.ok(Math.abs(Number(metadata.format.duration) - 5) < 0.12);
  await exportDialog.waitFor({ state: 'hidden' });
  await seek(1);
  await menu('Sequence', 'Mark sequence in');
  await seek(3);
  await menu('Sequence', 'Mark sequence out');
  const marks = (await saved()).sequenceMarks;
  assert.ok(Math.abs(marks.in - 1) < 0.05 && Math.abs(marks.out - 3) < 0.05);
  const backup = page.waitForEvent('download');
  await menu('File', 'Download project backup');
  const file = path.join(dir, (await backup).suggestedFilename());
  await (await backup).saveAs(file);
  assert.equal((await readFile(file)).subarray(0, 12).toString(), 'MOTIONLABS2\n');

  await menu('File', 'New project');
  const newProject = page.getByRole('dialog', { name: 'New project' });
  await newProject.getByLabel('Project name').fill('Second edit');
  await button('Create project', newProject).click();
  await newProject.waitFor({ state: 'hidden' });
  assert.equal((await saved()).elements.length, 0);
  assert.equal(await page.locator('[data-media-asset]').count(), 0);
  assert.deepEqual((await saved()).sequenceMarks ?? {}, {});
  await menu('File', 'Open project');
  const history = page.getByRole('dialog', { name: 'Open project' });
  await button('Open Untitled project', history).click();
  await history.waitFor({ state: 'hidden' });
  assert.equal((await saved()).elements.length, 4);
  await page.reload();
  await clips.nth(3).waitFor();
  assert.equal(await program.getByLabel('Sequence aspect ratio').inputValue(), '9:16');
  assert.equal((await saved()).markers.length, 1);
  assert.deepEqual((await saved()).sequenceMarks, marks);
  assert.ok(await button('Lift marked range', programDock).isEnabled());
  await program.locator('video').waitFor();
  assert.ok((await program.locator('video').getAttribute('src')).startsWith('blob:'));

  await page.getByText('silent.mp4', { exact: true }).dblclick();
  await clips.filter({ hasText: 'silent.mp4' }).waitFor();
  project = await saved();
  assert.equal(project.elements.filter(clip => clip.name.startsWith('silent.mp4')).length, 1);
  await menu('Clip', 'Delete');
  await button('Delete silent.mp4 from project').click();
  await button('Delete').click();
  await page.getByText('silent.mp4', { exact: true }).waitFor({ state: 'hidden' });

  const revisionBeforeOpen = (await saved()).revision;
  await menu('File', 'Open project');
  const chooser = page.waitForEvent('filechooser');
  await button('Open backup file…', history).click();
  await (await chooser).setFiles(file);
  for (let attempt = 0; attempt < 100 && (await readProject(page)).revision === revisionBeforeOpen; attempt++) {
    await page.waitForTimeout(50);
  }
  assert.notEqual((await readProject(page)).revision, revisionBeforeOpen);
  project = await saved();
  await page.getByText('silent.mp4', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-media-asset]').count(), 2);
  assert.equal(project.elements.length, 4);
  assert.equal(project.markers.length, 1);
  assert.deepEqual(project.sequenceMarks, marks);
  assert.ok(project.elements.every(clip => clip.assetId));

  const legacy = {
    version: 1, name: 'Legacy backup', tracks: project.tracks, markers: project.markers,
    elements: [
      ...project.elements.map(clip => ({ ...clip, assetId: 'legacy-source' })),
      {
        id: 'legacy-html', trackId: project.elements.find(clip => clip.type === 'VIDEO').trackId,
        type: 'AI_GENERATED', name: 'Legacy HTML overlay', startTime: 0, duration: 10,
        x: 30, y: 30, width: 30, height: 30, props: { html: '<p>Saved overlay content</p>' }
      }
    ],
    assets: [{ id: 'legacy-source', name: 'legacy.mp4', type: 'VIDEO', mimeType: 'video/mp4',
      data: 'data:video/mp4;base64,' + (await readFile(source)).toString('base64') }]
  };
  await menu('File', 'Open project');
  const legacyChooser = page.waitForEvent('filechooser');
  await button('Open backup file…', history).click();
  await (await legacyChooser).setFiles({ name: 'legacy.motionlabs', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(legacy)) });
  await page.getByText('legacy.mp4', { exact: true }).waitFor();
  assert.equal((await saved()).elements.length, 5);
  const legacyOverlay = page.locator('iframe[title="Legacy HTML overlay"]');
  assert.equal(await legacyOverlay.getAttribute('sandbox'), '');
  await legacyOverlay.contentFrame().getByText('Saved overlay content', { exact: true }).waitFor();
  await button('Export').click();
  const legacyExport = page.getByRole('dialog', { name: 'Export settings' });
  await button('Export Video', legacyExport).click();
  await legacyExport.getByRole('alert').getByText(/Video export cannot render the legacy HTML overlay/).waitFor();
  await page.keyboard.press('Escape');
  await menu('File', 'Open project');
  await button('Open Untitled project', history).first().click();
  await history.waitFor({ state: 'hidden' });

  const second = await context.newPage();
  await second.goto(url);
  await second.getByRole('button', { name: 'File menu', exact: true }).waitFor();
  await button('Add marker', page.locator('.timeline-panel')).click();
  const winning = await saved();
  await second.getByRole('button', { name: 'Add marker', exact: true }).click();
  await second.getByRole('alert').getByText(/changed in another tab/).waitFor();
  assert.equal((await readProject(second)).revision, winning.revision);
  second.on('dialog', dialog => dialog.accept());
  await second.close();

  await menu('Window', 'Project');
  const record = button('Record');
  const camera = page.locator('[data-tip="Record video from Camera"]');
  if (!await camera.isVisible()) await record.click();
  await camera.click();
  await button('Stop recording').waitFor();
  await page.waitForFunction(() => Array.from(document.querySelectorAll('video')).some(video => video.srcObject && video.videoWidth > 0));
  await page.getByText('0:01', { exact: true }).waitFor();
  const cameraStream = await page.evaluateHandle(() => [...document.querySelectorAll('video')].find(video => video.srcObject).srcObject);
  await button('Stop recording').click();
  await page.getByText(/Camera recording/).first().waitFor();
  assert.ok(await cameraStream.evaluate(stream => stream.getTracks().every(track => track.readyState === 'ended')));
  await cameraStream.dispose();
  await page.locator('[data-tip="Capture Photo"]').click();
  await page.waitForFunction(() => Array.from(document.querySelectorAll('video')).some(video => video.srcObject && video.videoWidth > 0));
  await button('Take photo').click();
  await page.getByText(/^Photo .*\.png$/).first().waitFor();

  await button('Captions', page.locator('#project-panel')).click();
  const captionTools = page.getByRole('region', { name: 'Caption tools' });
  await captionTools.getByLabel('Import SRT').setInputFiles({
    name: 'dialogue.srt', mimeType: 'application/x-subrip',
    buffer: Buffer.from('1\n00:00:00,500 --> 00:00:02,250\nFirst line\nSecond line\n\n2\n00:00:02,500 --> 00:00:04,000\nAnother caption\n')
  });
  await captionTools.getByRole('status').getByText('Imported 2 captions.').waitFor();
  project = await saved();
  assert.equal(project.tracks.filter(track => track.type === 'caption').length, 1);
  assert.equal(project.elements.filter(clip => clip.props.isCaption).length, 2);
  await captionTools.getByRole('button', { name: /First line/ }).click();
  const captionText = inspector.getByRole('textbox', { name: 'Caption text' });
  await captionText.fill('Edited caption\nSecond line');
  await program.getByText(/Edited caption/).waitFor();
  const subtitles = page.waitForEvent('download');
  await button('Export SRT', captionTools).click();
  await (await subtitles).saveAs(path.join(dir, 'edited.srt'));
  assert.match(await readFile(path.join(dir, 'edited.srt'), 'utf8'), /00:00:00,500 --> 00:00:02,250\nEdited caption\nSecond line/);
  await button('Export').click();
  const captionsExport = page.getByRole('dialog', { name: 'Export settings' });
  assert.ok(await captionsExport.getByRole('checkbox', { name: 'Burn visible captions into video' }).isChecked());
  await page.keyboard.press('Escape');
  await saved();
  await page.reload();
  await button('Captions', page.locator('#project-panel')).click();
  await page.getByRole('button', { name: /Edited caption/ }).waitFor();
  assert.equal((await saved()).tracks.filter(track => track.type === 'caption').length, 1);

  await menu('Window', 'Project');
  const assets = page.locator('.assets-panel');
  await assets.locator('summary', { hasText: 'Titles & layers' }).click();
  for (const [name, type] of [['Text', 'TEXT'], ['Shape', 'SHAPE'], ['Adjust', 'ADJUSTMENT']]) {
    const previousCount = (await saved()).elements.filter(clip => clip.type === type).length;
    await button(name, assets).click();
    assert.equal((await saved()).elements.filter(clip => clip.type === type).length, previousCount + 1);
  }

  await page.setViewportSize({ width: 1024, height: 720 });
  for (const panel of [sourceDock, programDock, inspector, editTimeline]) assert.ok(await panel.isVisible());
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1024);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('tab', { name: 'Timeline' }).waitFor();
  await button('More actions').click();
  assert.equal(await page.getByRole('menuitem', { name: /Settings & AI key/ }).count(), 0);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Media' }).click();
  await page.getByText('clip.mp4', { exact: true }).first().click();
  await page.getByRole('dialog', { name: 'Source monitor', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Timeline' }).click();
  assert.ok(await page.getByRole('button', { name: 'Add text', exact: true }).isVisible());
  await button('Add text').click();
  assert.ok((await saved()).elements.some(clip => clip.type === 'TEXT'));
  assert.deepEqual(errors, []);
  console.log('Editor workflow passed: legacy generator removal, manual titles and layers, import validation, source ranges, insert/overwrite, match frame, lift/extract, captions, linked Razor, undo/redo, drag trim, track controls, audio meters, effects, color, markers, MP4 download, binary and legacy backups, refresh, two-tab safety, simulated camera and photo, and mobile.');
} finally {
  await browser.close();
  await server.close();
  await rm(dir, { recursive: true, force: true });
}
