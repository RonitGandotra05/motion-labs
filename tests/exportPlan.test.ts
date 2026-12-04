import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EditorElement, Track } from '../types.ts';
import { canCopyAudio, singleUnmixedSource } from '../utils/audioExportPlan.ts';
import { isStillClip, videoFrameTimes, youtubeResolution } from '../utils/videoExportPlan.ts';

const track: Track = { id: 1, name: 'Audio', type: 'audio', isVisible: true, isLocked: false };
const clip: EditorElement = { id: 'intro', name: 'Intro', type: 'AUDIO' as EditorElement['type'], trackId: 1,
  startTime: 0, duration: 120, mediaOffset: 0, x: 0, y: 0, width: 100, height: 100, rotation: 0, zIndex: 0,
  props: { src: 'blob:audio', sourceDuration: 120 } };

test('copy is eligible for one unchanged clip and ignores muted audio', () => {
  const muted = { ...clip, id: 'muted', props: { ...clip.props, isMuted: true } };
  assert.deepEqual(singleUnmixedSource([clip, muted], [track], 120), {
    src: 'blob:audio', knownDuration: 120, offset: 0, gain: 1, canCopy: true
  });
  assert.equal(singleUnmixedSource([clip, { ...clip, id: 'overlap' }], [track], 120), undefined);
  assert.equal(singleUnmixedSource([clip], [{ ...track, isMuted: true }], 120), undefined);
});

test('copy preserves trim, fades, processing, track mixing, and sequence silence', () => {
  for (const edit of [{ startTime: 1 }, { mediaOffset: -1 }, { duration: 119 }]) {
    assert.equal(singleUnmixedSource([{ ...clip, ...edit }], [track], 120), undefined);
  }
  for (const edit of [{ fadeIn: 1 }, { playbackRate: 2 }, { isReversed: true }, { highPassFrequency: 40 }]) {
    assert.equal(singleUnmixedSource([{ ...clip, props: { ...clip.props, ...edit } }], [track], 120), undefined);
  }
  assert.equal(singleUnmixedSource([clip], [{ ...track, pan: -0.5 }], 120), undefined);
  assert.equal(singleUnmixedSource([clip], [track], 125), undefined);
  assert.equal(singleUnmixedSource([{ ...clip, duration: 119 }], [track], 119)?.canCopy, false);
  const trimmed = singleUnmixedSource([{ ...clip, mediaOffset: 1, duration: 119 }], [track], 119);
  assert.equal(trimmed?.canCopy, false);
  assert.equal(trimmed?.offset, 1);
  const quiet = singleUnmixedSource([{ ...clip, props: { ...clip.props, volume: 0.5 } }], [track], 120);
  assert.equal(quiet?.canCopy, false);
  assert.equal(quiet?.gain, 0.5);
});

test('only a matching codec and bitrate qualify for passthrough', () => {
  assert.equal(canCopyAudio({ codec: 'mp3', bitrate: 128_001 }, 'mp3', 128_000), true);
  assert.equal(canCopyAudio({ codec: 'mp3', bitrate: 128_001 }, 'mp3', 256_000), false);
  assert.equal(canCopyAudio({ codec: 'mp3', bitrate: 128_001 }, 'aac', 128_000), false);
  assert.equal(canCopyAudio({ codec: 'opus', bitrate: NaN }, 'opus', 128_000), false);
  assert.equal(canCopyAudio({ codec: 'pcm-s16', bitrate: 1_536_000 }, 'pcm-s16', 0), true);
});

test('YouTube chooses a suitable HD, portrait 1080p or UHD size from footage', () => {
  assert.equal(youtubeResolution([]), 'hd');
  assert.equal(youtubeResolution([clip]), 'full-hd');
  const moving = (sourceWidth: number, sourceHeight: number) => ({ ...clip, props: { sourceWidth, sourceHeight } });
  assert.equal(youtubeResolution([moving(640, 480)]), 'hd');
  assert.equal(youtubeResolution([moving(1080, 1920)]), 'full-hd');
  assert.equal(youtubeResolution([moving(640, 480), moving(3840, 2160)]), 'uhd-4k');
});

test('static optimization preserves subsecond cuts and final duration', () => {
  const photo = { ...clip, type: 'IMAGE' as EditorElement['type'], startTime: 0.41, duration: 0.6, props: {} };
  assert.equal(isStillClip(photo), true);
  assert.equal(isStillClip({ ...photo, type: 'VIDEO' as EditorElement['type'] }), false);
  assert.ok(!isStillClip({ ...photo, props: { textAnimation: 'typewriter' } }));
  const normal = [...videoFrameTimes(3.25, 30, [photo], false)];
  const optimized = [...videoFrameTimes(3.25, 30, [photo], true)];
  const cuts = optimized.map(({ time }) => Math.round(time * 30));
  assert.deepEqual(cuts, [0, 13, 31, 61, 91]);
  assert.ok(optimized.every(({ duration }) => duration <= 1));
  const final = optimized.at(-1)!;
  assert.equal(Math.round((final.time + final.duration) * 30), normal.length);
  assert.equal([...videoFrameTimes(10800, 30, [], true)].length, 10800);
});
