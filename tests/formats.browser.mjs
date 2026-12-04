import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { createServer } from 'vite';

const dir = await mkdtemp(path.join(tmpdir(), 'motion-labs-formats-'));
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { timeout: 30000 });
const file = name => path.join(dir, name);
const main = file('baseline.mp4');
ffmpeg('-f','lavfi','-i','testsrc2=size=160x90:rate=24:duration=2','-f','lavfi','-i',
  'aevalsrc=0.12*sin(2*PI*375*t)|0.3*sin(2*PI*550*t):s=48000:d=2','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',main);
ffmpeg('-f','lavfi','-i','testsrc2=size=160x90:rate=60:duration=1','-c:v','libx264','-pix_fmt','yuv420p',file('native60.mp4'));
ffmpeg('-i',main,'-c','copy',file('quicktime.mov'));
ffmpeg('-i',main,'-c','copy',file('matroska.mkv'));
ffmpeg('-i',main,'-c:v','libvpx-vp9','-c:a','libopus',file('vp9.webm'));
ffmpeg('-i',main,'-c:v','libvpx','-c:a','libopus',file('vp8.webm'));
const audioFiles = [
  ['pcm.wav','pcm_s16le'],['uncompressed.aiff','pcm_s16be'],['track.mp3','libmp3lame'],['track.m4a','aac'],
  ['lossless.flac','flac'],['track.ogg','libopus'],['raw.aac','aac']
];
for (const [name,codec] of audioFiles) ffmpeg('-i',main,'-vn','-c:a',codec,file(name));
for (const name of ['photo.png','photo.jpg','photo.bmp','photo.gif']) ffmpeg('-i',main,'-frames:v','1',file(name));
await writeFile(file('graphic.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#2988a7"/></svg>');
await writeFile(file('unreadable.mov'), 'this is not a media file');
const videos = ['baseline.mp4','native60.mp4','quicktime.mov','matroska.mkv','vp9.webm','vp8.webm'];
const images = ['photo.png','photo.jpg','photo.bmp','photo.gif','graphic.svg'];
const server = await createServer({ server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const origin = process.env.EDITOR_TEST_URL ?? `http://127.0.0.1:${server.httpServer.address().port}`;
const engine = process.env.MEDIA_BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(engine === chromium ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
page.setDefaultTimeout(20000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const menu = async (heading, item) => {
  await button(`${heading} menu`).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
};
const readStore = name => page.evaluate(async name => {
  const req = indexedDB.open('ReactFrameDB');
  const db = await new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(name).objectStore(name).getAll();
      request.onsuccess = () => resolve(name === 'media_assets'
        ? request.result.map(record => ({ name: record.name, type: record.type, mimeType: record.blob?.type ?? record.storage?.mimeType }))
        : request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}, name);
const saveReady = () => page.getByRole('status', { name: 'Project autosave' }).getByText('Project saved locally').waitFor();
const savedElements = async () => { await saveReady(); return (await readStore('project_state'))[0].elements; };
const program = page.locator('#program-panel');
const source = page.locator('#source-panel');
const clipItems = page.locator('[data-clip-id]');
const waveform = page.getByRole('slider', { name: 'Timeline zoom', exact: true });
try {
  await page.goto(origin);
  if (engine === chromium) {
    const webp = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 160; canvas.height = 90;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#a03050'; ctx.fillRect(0,0,160,90);
      return canvas.toDataURL('image/webp');
    });
    await writeFile(file('photo.webp'), Buffer.from(webp.split(',')[1], 'base64'));
    images.push('photo.webp');
  }
  const names = [...videos, ...audioFiles.map(([name]) => name), ...images];
  await page.locator('#media-import').setInputFiles([...names, 'unreadable.mov'].map(file));
  await page.getByRole('heading', { name: 'Could not import media' }).waitFor({ timeout: 45000 });
  const failed = (await page.getByRole('heading', { name: 'Could not import media' }).locator('..').innerText()).trim();
  const records = await readStore('media_assets');
  console.log(JSON.stringify({ saved: records.map(record => [record.name, record.type, record.mimeType]), failed }, null, 2));
  assert.equal(records.length, names.length, failed);
  assert.match(failed, /unreadable\.mov/);
  assert.equal(records.find(record => record.name === 'uncompressed.aiff').mimeType, 'audio/wav');
  await button('OK').click();
  const asset = name => page.locator('[data-media-asset]').filter({ hasText: name });
  for (const name of videos) {
    await asset(name).click();
    await source.locator('video').waitFor();
    await page.waitForFunction(() => document.querySelector('#source-panel video')?.readyState >= 2);
    assert.ok(await button('Play', source).isEnabled(), name);
    const fps = name === 'baseline.mp4' ? 24 : name === 'native60.mp4' ? 60 : undefined;
    if (fps) {
      await button('Next frame', source).click();
      const time = await source.locator('video').evaluate(video => video.currentTime);
      assert.ok(Math.abs(time - 1 / fps) < 0.002, `${name} stepped to ${time}`);
      await button('Previous frame', source).click();
      assert.ok(await source.locator('video').evaluate(video => video.currentTime < 0.002), name);
    }
  }
  for (const [name] of audioFiles) {
    await asset(name).click();
    await source.locator('audio').waitFor({ state: 'attached' });
    await button('Play', source).click();
    await page.waitForFunction(() => document.querySelector('#source-panel audio')?.currentTime > 0);
    await button('Pause', source).click();
  }
  for (const name of images) {
    await asset(name).click();
    await source.locator('img').waitFor();
    assert.ok(await source.locator('img').evaluate(async image => { await image.decode(); return image.naturalWidth > 0; }), name);
  }
  await asset('matroska.mkv').dblclick();
  await clipItems.nth(1).waitFor();
  const canvas = page.getByLabel('Audio waveform', { exact: true });
  await canvas.waitFor();
  const amplitude = () => canvas.evaluate(canvas => {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    const half = canvas.height / 2;
    let first = 0, second = 0;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] < 80) continue;
      if (Math.floor(i / 4 / canvas.width) < half) first++; else second++;
    }
    return [first, second];
  });
  const original = await amplitude();
  assert.ok(original[0] > 0 && original[1] > original[0] * 1.25, JSON.stringify(original));
  await page.getByLabel('Waveform scale').selectOption('4');
  await page.waitForFunction(() => document.querySelector('[aria-label="Waveform scale"]').value === '4');
  const enlarged = await amplitude();
  assert.ok(enlarged[1] > original[1] * 1.5, JSON.stringify({original,enlarged}));
  await button('Zoom timeline in').click();
  assert.ok(Number(await waveform.inputValue()) > 0);
  assert.ok(await canvas.evaluate(canvas => canvas.width <= Math.ceil(window.innerWidth * Math.min(2, devicePixelRatio))));
  const media = (await savedElements()).find(clip => clip.type === 'VIDEO');
  await menu('Window','Effect controls');
  const inspector = page.locator('#inspector-panel');
  await program.getByLabel('Sequence aspect ratio').selectOption('1:1');
  const beforeResize = (await savedElements()).find(clip => clip.id === media.id);
  const northHandle = program.locator('.cursor-n-resize');
  const handleBox = await northHandle.boundingBox();
  assert.ok(handleBox);
  const handleX = handleBox.x + handleBox.width / 2;
  const handleY = handleBox.y + handleBox.height / 2;
  await page.mouse.move(handleX, handleY);
  await page.mouse.down();
  await page.mouse.move(handleX, handleY + 18, { steps: 6 });
  await page.mouse.up();
  const resized = (await savedElements()).find(clip => clip.id === media.id);
  assert.ok(resized.height < beforeResize.height);
  assert.ok(Math.abs(resized.width / resized.height - beforeResize.width / beforeResize.height) < 0.001);
  await menu('Edit', 'Undo');
  assert.equal((await savedElements()).find(clip => clip.id === media.id).height, beforeResize.height);
  await page.locator(`[data-clip-id="${media.id}"]`).click();
  await inspector.getByLabel('Crop ratio').selectOption('9:16');
  assert.ok((await savedElements()).find(clip => clip.id === media.id).props.cropLeft > 30);
  await inspector.getByLabel('Crop left',{exact:true}).press('End');
  const edited = (await savedElements()).find(clip => clip.id === media.id);
  assert.ok(edited.props.cropLeft + edited.props.cropRight < 100);
  await inspector.getByLabel('Media zoom',{exact:true}).press('End');
  assert.equal((await savedElements()).find(clip => clip.id === media.id).props.mediaZoom, 3);
  await button('Reset Crop',inspector).click();
  assert.equal((await savedElements()).find(clip => clip.id === media.id).props.cropLeft, 0);
  await page.reload();
  await clipItems.nth(1).waitFor();
  assert.equal(await program.getByLabel('Sequence aspect ratio').inputValue(),'1:1');
  assert.equal((await savedElements()).find(clip => clip.id === media.id).props.mediaZoom,3);
  await page.locator(`[data-clip-id="${media.id}"]`).click();
  await button('Fit', inspector).click();
  assert.equal((await savedElements()).find(clip => clip.id === media.id).props.mediaZoom, 3);
  await button('Fit and reset zoom', inspector).click();
  assert.equal(await button('Fit', inspector).getAttribute('aria-pressed'), 'false');
  assert.equal(await button('Fit and reset zoom', inspector).getAttribute('aria-pressed'), 'true');
  assert.equal((await savedElements()).find(clip => clip.id === media.id).props.mediaZoom, 1);
  await inspector.getByLabel('Media zoom', { exact: true }).press('End');

  if (engine === chromium) {
    await button('Export').click();
    const dialog = page.getByRole('dialog',{name:'Export settings'});
    assert.equal(await dialog.getByRole('button',{name:/^Full HD 1080p/}).getAttribute('aria-pressed'), 'true');
    await dialog.getByText(/Output: 1920x1920 at 24 FPS/).waitFor();
    await dialog.getByText(/Upscaling preserves framing/).waitFor();
    await dialog.getByRole('button',{name:/^HD 720p/}).click();
    await dialog.getByLabel('Frame rate').selectOption('60');
    await dialog.getByText(/repeats source frames to reach 60 FPS/).waitFor();
    const download = page.waitForEvent('download',{timeout:30000});
    await button('Export Video',dialog).click();
    const out = file('matrix.mp4');
    await (await download).saveAs(out);
    const {streams} = JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_streams','-of','json',out]));
    assert.ok(streams.some(stream => stream.codec_name === 'h264' && stream.width === 1280 && stream.height === 1280 &&
      stream.avg_frame_rate === '60/1' && stream.r_frame_rate === '60/1'), JSON.stringify(streams));
    assert.ok(streams.some(stream => stream.codec_name === 'aac' && stream.channels === 2));

    await button('Export').click();
    await dialog.getByLabel('Export preset').selectOption('youtube');
    await dialog.getByText(/Output: 1280x1280 at 24 FPS · 5 Mbps target/).waitFor();
    assert.equal(await dialog.getByLabel('Video format').inputValue(), 'video/mp4');
    await dialog.getByLabel('Export preset').selectOption('instagram');
    await dialog.getByText(/Output: 1080x1920 at 30 FPS/).waitFor();
    await dialog.getByText(/sequence fits inside the 9:16 frame with black bars/).waitFor();
    const reel = page.waitForEvent('download',{timeout:30000});
    await button('Export Video', dialog).click();
    const reelFile = file('reel.mp4');
    await (await reel).saveAs(reelFile);
    const reelStreams = JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',reelFile])).streams;
    assert.ok(reelStreams.some(stream => stream.codec_name === 'h264' && stream.width === 1080 &&
      stream.height === 1920 && stream.avg_frame_rate === '30/1'), JSON.stringify(reelStreams));
    assert.equal(await program.getByLabel('Sequence aspect ratio').inputValue(), '1:1');

    await program.getByLabel('Sequence aspect ratio').selectOption('16:9');
    await button('Export').click();
    await dialog.getByLabel('Export preset').selectOption('youtube');
    await dialog.getByRole('button', { name: /^4K UHD/ }).click();
    await dialog.getByLabel('Frame rate').selectOption('60');
    await dialog.getByText(/Output: 3840x2160 at 60 FPS · 68 Mbps target/).waitFor();
    const youtube = page.waitForEvent('download',{timeout:45000});
    await button('Export Video', dialog).click();
    const youtubeFile = file('youtube.mp4');
    await (await youtube).saveAs(youtubeFile);
    const youtubeStreams = JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_streams','-of','json',youtubeFile])).streams;
    assert.ok(youtubeStreams.some(stream => stream.codec_name === 'h264' && stream.width === 3840 &&
      stream.height === 2160 && stream.avg_frame_rate === '60/1' && Number(stream.nb_read_frames) >= 120), JSON.stringify(youtubeStreams));
    assert.ok(youtubeStreams.some(stream => stream.codec_name === 'aac' && stream.sample_rate === '48000'));

    const noNativeAAC = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
    await noNativeAAC.addInitScript(() => {
      const original = AudioEncoder.isConfigSupported.bind(AudioEncoder);
      AudioEncoder.isConfigSupported = config => config.codec.startsWith('mp4a')
        ? Promise.resolve({ supported: false, config }) : original(config);
    });
    await noNativeAAC.goto(origin);
    await noNativeAAC.locator('#media-import').setInputFiles(file('pcm.wav'));
    await button('Add pcm.wav to timeline', noNativeAAC).click();
    await button('Export', noNativeAAC).click();
    const conversion = noNativeAAC.getByRole('dialog', { name: 'Export settings' });
    await conversion.getByRole('button', { name: /^MP3 Audio/ }).click();
    await button('128 kbps', conversion).click();
    await button('Mono', conversion).click();
    await button('44.1 kHz', conversion).click();
    const mp3 = noNativeAAC.waitForEvent('download', { timeout: 45000 });
    mp3.catch(() => {});
    await button('Export Audio', conversion).click();
    const mp3File = file('converted.mp3');
    await (await mp3).saveAs(mp3File);
    const [mp3Stream] = JSON.parse(execFileSync('ffprobe', ['-v','error','-show_streams','-of','json',mp3File])).streams;
    assert.equal(mp3Stream.codec_name, 'mp3');
    assert.equal(mp3Stream.channels, 1);
    assert.equal(mp3Stream.sample_rate, '44100');

    await button('Export', noNativeAAC).click();
    await button('Video', conversion).click();
    await conversion.getByLabel('Export preset').selectOption('youtube');
    await conversion.getByText(/YouTube accepts WebM/).waitFor();
    assert.equal(await conversion.getByLabel('Video format').inputValue(), 'video/webm;codecs=vp9,opus');
    const autoWebm = noNativeAAC.waitForEvent('download', { timeout: 45000 });
    autoWebm.catch(() => {});
    await button('Export Video', conversion).click();
    const autoFile = file('youtube-auto.webm');
    await (await autoWebm).saveAs(autoFile);
    const autoStreams = JSON.parse(execFileSync('ffprobe', ['-v','error','-show_streams','-of','json',autoFile])).streams;
    assert.ok(autoStreams.some(stream => stream.codec_name === 'vp9' && stream.width === 1280));
    assert.ok(autoStreams.some(stream => stream.codec_name === 'opus' && stream.sample_rate === '48000' && stream.channels === 2));

    await button('Export', noNativeAAC).click();
    await button('Video', conversion).click();
    await conversion.getByLabel('Video format').selectOption('video/mp4');
    const softwareMp4 = noNativeAAC.waitForEvent('download', { timeout: 45000 });
    softwareMp4.catch(() => {});
    await button('Export Video', conversion).click();
    const softwareFile = file('software-aac.mp4');
    await (await softwareMp4).saveAs(softwareFile);
    const softwareStreams = JSON.parse(execFileSync('ffprobe', ['-v','error','-show_streams','-of','json',softwareFile])).streams;
    assert.ok(softwareStreams.some(stream => stream.codec_name === 'h264' && stream.width === 1280));
    assert.ok(softwareStreams.some(stream => stream.codec_name === 'aac' && stream.sample_rate === '48000' && stream.channels === 2));
    await noNativeAAC.close();

    const compact = await browser.newPage({ viewport: { width: 390, height: 700 }, acceptDownloads: true });
    await compact.addInitScript(() => {
      const original = VideoEncoder.isConfigSupported.bind(VideoEncoder);
      VideoEncoder.isConfigSupported = config => config.codec.startsWith('avc')
        ? Promise.resolve({ supported: false, config }) : original(config);
    });
    await compact.goto(origin);
    await button('Add text', compact).click();
    await button('Export', compact).click();
    const compactDialog = compact.getByRole('dialog', { name: 'Export settings' });
    const error = compactDialog.getByRole('alert');
    await error.getByText(/cannot encode this resolution/).waitFor();
    assert.ok(await error.evaluate(node => {
      const box = node.getBoundingClientRect();
      return document.activeElement === node && box.top >= 0 && box.bottom < innerHeight;
    }));
    assert.equal(await button('Export Video', compactDialog).isEnabled(), false);
    await button('Try WebM', error).click();
    await error.waitFor({ state: 'hidden' });
    const recovered = compact.waitForEvent('download', { timeout: 30000 });
    await button('Export Video', compactDialog).click();
    const recoveredPath = file('recovered.webm');
    await (await recovered).saveAs(recoveredPath);
    assert.equal(JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', recoveredPath])).streams[0].codec_name, 'vp9');
    await compact.close();
  }
  assert.deepEqual(errors,[]);
  console.log(`${engine.name()} passed mixed batch import, preview, crop/zoom, stereo waveform magnification, reload${engine === chromium ? ', square, Instagram Reels, 4K 60 FPS YouTube MP4, automatic YouTube WebM, software AAC in MP4, MP3, and focused MP4 error with WebM recovery at mobile width' : ''}.`);
} finally {
  await browser.close();
  await server.close();
  await rm(dir,{recursive:true,force:true});
}
