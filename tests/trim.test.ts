import test from 'node:test';
import assert from 'node:assert/strict';
import type { EditorElement, Track } from '../types.ts';
import { splitClips, splittableClips, emptySequenceRanges } from '../utils/editing.ts';
import { sourceTimeAt } from '../utils/mediaTiming.ts';
import { trimClips } from '../utils/trim.ts';

const track = (id: number, type: Track['type'] = 'video'): Track => ({ id, name: type, type, isLocked: false, isVisible: true });
const clip = (id: string, startTime: number, duration = 4, mediaOffset = 4): EditorElement => ({
  id, name: id, type: 'VIDEO', trackId: 1, startTime, duration, mediaOffset,
  x: 0, y: 0, width: 100, height: 100, rotation: 0, zIndex: 0, props: { sourceDuration: 20 }
} as EditorElement);

test('Razor keeps linked pairs together and preserves the frame mapping at 2x and in reverse', () => {
  const video = { ...clip('video', 2), groupId: 'linked', props: { playbackRate: 2, isReversed: true } };
  const audio = { ...video, id: 'audio', trackId: 2 };
  const tracks = [track(1), track(2, 'audio')];
  const elements = [video, audio];
  const result = splitClips(elements, splittableClips(elements, tracks, 3, ['video']), 3);
  assert.equal(result.length, 4);
  assert.equal(result[0].groupId, result[2].groupId);
  assert.equal(result[1].groupId, result[3].groupId);
  assert.notEqual(result[0].groupId, result[1].groupId);
  assert.equal(sourceTimeAt(result[0], 2.5), sourceTimeAt(video, 2.5));
  assert.equal(sourceTimeAt(result[1], 3.5), sourceTimeAt(video, 3.5));
  assert.deepEqual(splittableClips(elements, [tracks[0], { ...tracks[1], isLocked: true }], 3, ['video']), []);
});

test('trim clamps to source bounds and never extends a clip through its neighbor', () => {
  const first = { ...clip('first', 3, 2, 1), props: { sourceDuration: 6, playbackRate: 2 } };
  const tracks = [track(1)];
  const elements = [first, clip('next', 5)];
  assert.deepEqual(trimClips(elements, tracks, first.id, 'left', -2)[0][1], { startTime: 2.5, duration: 2.5, mediaOffset: 0 });
  assert.equal(trimClips(elements, tracks, first.id, 'right', 2)[0][1].duration, 2);
  assert.equal(trimClips(elements, tracks, first.id, 'slip', -2)[0][1].mediaOffset, 2);
});

test('roll and slide preserve sequence boundaries, ripple closes the trimmed space, and stretch preserves source span', () => {
  const tracks = [track(1)];
  const elements = [clip('left', 0), clip('center', 4), clip('right', 8)];
  const patch = (mode: Parameters<typeof trimClips>[3], delta: number) => Object.fromEntries(trimClips(elements, tracks, 'center', mode, delta));
  assert.deepEqual(patch('roll-left', 1), {
    left: { startTime: 0, duration: 5, mediaOffset: 4 },
    center: { startTime: 5, duration: 3, mediaOffset: 5 }
  });
  assert.deepEqual(patch('slide', 1), {
    left: { startTime: 0, duration: 5, mediaOffset: 4 }, right: { startTime: 9, duration: 3, mediaOffset: 5 },
    center: { startTime: 5, duration: 4 }
  });
  assert.deepEqual(patch('ripple-left', 1), {
    center: { startTime: 4, duration: 3, mediaOffset: 5 }, right: { startTime: 7, duration: 4 }
  });
  const stretch = patch('stretch', -2).center;
  assert.equal(stretch.duration, 2);
  assert.equal(stretch.props?.playbackRate, 2);
});

test('sequence gaps account for overlaps and media on other tracks', () => {
  assert.deepEqual(emptySequenceRanges([clip('long', 0, 9), clip('short', 2, 1), { ...clip('audio', 3, 7), trackId: 2 }, clip('later', 12)]), [[10, 12]]);
});
