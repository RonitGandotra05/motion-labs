import assert from 'node:assert/strict';
import test from 'node:test';
import { aiffToWav } from '../utils/aiff.ts';
import { centeredCrop, cropInsets, getTextAnimation, getTransitionState, naturalFrameHeight, sequencePixelScale } from '../utils/mediaGeometry.ts';

test('title animation values match at all render sizes and finish at full strength', () => {
  const title = { text: 'Motion Labs!', animationDuration: 2 };
  assert.equal(getTextAnimation({ ...title, textAnimation: 'typewriter' }, 1).text, 'Motion');
  assert.equal(getTextAnimation({ ...title, textAnimation: 'slide-up' }, 1).translateY, 6.25);
  assert.equal(getTextAnimation({ ...title, textAnimation: 'fade-in' }, 1).opacity, 0.5);
  assert.equal(getTextAnimation({ ...title, textAnimation: 'scale-up' }, 1).scale, 0.875);
  assert.equal(getTextAnimation({ ...title, textAnimation: 'blur-in' }, 1).blur, 10);
  assert.equal(getTextAnimation({ ...title, textAnimation: 'blur-in' }, 3).blur, 0);
  assert.equal(sequencePixelScale(360), 0.5);
  assert.equal(sequencePixelScale(2160), 3);
});
import type { EditorElement } from '../types';

test('crop ratios apply around the center and keep at least one percent visible', () => {
  const source = 16 / 9;
  const desired = 9 / 16;
  const crop = cropInsets(centeredCrop(source, desired));
  assert.equal(crop.left, crop.right);
  assert.ok(Math.abs(source * (100 - crop.left - crop.right) / 100 - desired) < 1e-12);
  const wide = cropInsets(centeredCrop(1, source));
  assert.equal(wide.top, wide.bottom);
  assert.ok(Math.abs(100 / (100 - wide.top - wide.bottom) - source) < 1e-12);
  assert.deepEqual(cropInsets({ cropLeft: 80, cropRight: 50, cropTop: -1, cropBottom: NaN }), { left:80, right:19, top:0, bottom:0 });
});

test('native ratio converts pixel proportions to sequence percentages', () => {
  assert.equal(naturalFrameHeight(50, 16 / 9, 16 / 9), 50);
  assert.equal(naturalFrameHeight(100, 1, 16 / 9), 56.25);
});

test('zoom effects are evaluated consistently at the beginning, inside, and end of an edit', () => {
  const clip = { startTime: 1, duration: 4, transitionIn: { type:'zoom-in', duration:1 }, transitionOut: { type:'zoom-in', duration:1 } } as EditorElement;
  assert.deepEqual(getTransitionState(clip, 1.5), { opacity:0.5, scale:0.75, translateX:0, translateY:0 });
  assert.deepEqual(getTransitionState(clip, 3), { opacity:1, scale:1, translateX:0, translateY:0 });
  assert.deepEqual(getTransitionState(clip, 4.5), { opacity:0.5, scale:1.25, translateX:0, translateY:0 });
});

test('PCM AIFF conversion preserves stereo samples, 48 kHz metadata, and 16-bit precision', async () => {
  const aiff = Buffer.alloc(62);
  aiff.write('FORM', 0); aiff.writeUInt32BE(54, 4); aiff.write('AIFF', 8);
  aiff.write('COMM', 12); aiff.writeUInt32BE(18, 16);
  aiff.writeUInt16BE(2, 20); aiff.writeUInt32BE(2, 22); aiff.writeUInt16BE(16, 26);
  aiff.writeUInt16BE(16398, 28); aiff.writeBigUInt64BE(0xbb80000000000000n, 30);
  aiff.write('SSND', 38); aiff.writeUInt32BE(16, 42);
  const samples = [100, -200, 32767, -32768];
  samples.forEach((sample, index) => aiff.writeInt16BE(sample, 54 + index * 2));
  const wav = await aiffToWav(new Blob([aiff]));
  assert.equal(wav?.type,'audio/wav');
  const decoded = Buffer.from(await wav!.arrayBuffer());
  assert.equal(decoded.readUInt16LE(22), 2);
  assert.equal(decoded.readUInt32LE(24), 48000);
  assert.equal(decoded.readUInt16LE(34), 16);
  assert.deepEqual(samples.map((_, index) => decoded.readInt16LE(44 + index * 2)), samples);
  await assert.rejects(() => aiffToWav(new Blob([aiff.subarray(0, 60)])), /incomplete/);
});
