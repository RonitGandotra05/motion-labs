import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const engine = process.env.MEDIA_BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(engine === chromium ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const menu = async item => {
  await button('File menu').click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
};
const current = () => page.evaluate(async () => {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open('ReactFrameDB');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('project_state').objectStore('project_state').get('current');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
});
const saved = async () => {
  await page.getByRole('status', { name: 'Project autosave' }).getByText('Project saved locally').waitFor();
  return current();
};

try {
  await page.goto(`${origin}/favicon.svg`);
  const originalBytes = await page.evaluate(async () => {
    const request = indexedDB.open('ReactFrameDB', 3);
    const db = await new Promise((resolve, reject) => {
      request.onupgradeneeded = () => {
        request.result.createObjectStore('project_state', { keyPath: 'id' });
        request.result.createObjectStore('media_assets', { keyPath: 'id' });
        request.result.createObjectStore('media_chunks');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="red"/></svg>';
    const bytes = new TextEncoder().encode(svg);
    const tx = db.transaction(['project_state', 'media_assets', 'media_chunks'], 'readwrite');
    const finished = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    const track = { id: 0, type: 'video', name: 'Video 1', isVisible: true, isLocked: false };
    const clip = { id: 'old-clip', name: 'Restored photo', type: 'IMAGE', assetId: 'old-source', trackId: 0,
      x: 0, y: 0, width: 100, height: 100, rotation: 0, zIndex: 0, duration: 3, startTime: 0, mediaOffset: 0, props: {} };
    tx.objectStore('media_assets').put({ id: 'old-source', type: 'IMAGE', name: 'Old photo.svg', createdAt: 1,
      storage: { kind: 'chunks', key: 'old-chunks', mimeType: 'image/svg+xml' } });
    tx.objectStore('media_chunks').put(bytes.buffer, ['old-chunks', 0]);
    tx.objectStore('project_state').put({ id: 'current', revision: 'v3', updatedAt: 10, elements: [clip],
      tracks: [track], markers: [{ id: 'm1', name: 'Before update', time: 1, color: 'blue' }], aspectRatio: '9:16' });
    await finished;
    db.close();
    return bytes.byteLength;
  });

  await page.goto(origin);
  await page.getByText('Old photo.svg', { exact: true }).waitFor();
  await page.locator('#program-panel img').waitFor();
  const loaded = await saved();
  assert.equal(loaded.revision, 'v3');
  assert.equal(loaded.markers[0].name, 'Before update');
  assert.equal(loaded.aspectRatio, '9:16');

  await menu('New project');
  const newDialog = page.getByRole('dialog', { name: 'New project' });
  await newDialog.getByLabel('Project name').fill('Fresh project');
  await button('Create project', newDialog).click();
  await newDialog.waitFor({ state: 'hidden' });
  assert.equal((await saved()).name, 'Fresh project');
  assert.equal(await page.locator('[data-media-asset]').count(), 0);

  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="lime"/></svg>');
  await page.locator('#media-import').setInputFiles({ name: 'New image.svg', mimeType: 'image/svg+xml', buffer: svg });
  await page.getByText('New image.svg', { exact: true }).waitFor();
  await button('Add New image.svg to timeline').click();
  await page.locator('[data-clip-id]').first().waitFor();
  const fresh = await saved();

  await menu('Open project');
  const open = page.getByRole('dialog', { name: 'Open project' });
  const original = open.getByRole('listitem').filter({ hasText: 'Untitled project' });
  await original.getByText(new RegExp(`${originalBytes} B media`)).waitFor();
  const search = open.getByRole('searchbox', { name: 'Search projects' });
  await search.fill('does not exist');
  await open.getByText('No projects match this search.').waitFor();
  assert.equal(await open.getByRole('listitem').count(), 0);
  await search.fill('untitled');
  assert.equal(await open.getByRole('listitem').count(), 1);
  await button('Open Untitled project', open).click();
  await open.waitFor({ state: 'hidden' });
  await page.getByText('Old photo.svg', { exact: true }).waitFor();
  assert.equal(await page.getByText('New image.svg', { exact: true }).count(), 0);

  await page.reload();
  await page.locator('#program-panel img').waitFor();
  await menu('Open project');
  let picker = page.waitForEvent('filechooser');
  await button('Open backup file…', open).click();
  await (await picker).setFiles({ name: 'Broken.motionlabs', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await open.getByRole('alert').getByText('Invalid or unsupported Motion Labs project file.').waitFor();
  assert.equal((await current()).elements[0].id, 'old-clip');

  await button('Open Fresh project', open).click();
  await open.waitFor({ state: 'hidden' });
  await page.getByText('New image.svg', { exact: true }).first().waitFor();
  assert.equal((await saved()).elements[0].id, fresh.elements[0].id);
  await menu('Open project');
  const download = page.waitForEvent('download');
  await button('Back up Untitled project', open).click();
  assert.match((await download).suggestedFilename(), /Untitled project-.*\.motionlabs/);
  await button('Delete Untitled project', open).click();
  await button('Delete project and media', open).click();
  await button('Open Untitled project', open).waitFor({ state: 'hidden' });
  const retainedMedia = await page.evaluate(async () => {
    const { getAssets } = await import('/utils/db.ts');
    return (await getAssets()).map(asset => asset.name);
  });
  assert.deepEqual(retainedMedia, ['New image.svg']);
  assert.equal((await current()).elements[0].id, fresh.elements[0].id);
  console.log(`${engine.name()} passed v3 upgrade, archive and restore, isolated media, reload, invalid backup recovery, archived backup and deletion.`);
} finally {
  await browser.close();
  await server.close();
}
