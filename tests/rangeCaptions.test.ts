import assert from 'node:assert/strict';
import test from 'node:test';
import { editSequenceRange } from '../utils/editing.ts';
import { parseSrt, formatSrt } from '../utils/captions.ts';
import type { EditorElement, Track } from '../types';

const tracks: Track[] = [
  { id: 1, name: 'V1', type: 'video', isLocked: false, isVisible: true },
  { id: 2, name: 'A1', type: 'audio', isLocked: false, isVisible: true },
  { id: 3, name: 'V2', type: 'video', isLocked: true, isVisible: true }
];
const base = { name: 'test', startTime: 0, duration: 8, mediaOffset: 10, groupId: 'linked',
  props: { playbackRate: 2 }, x: 0, y: 0, width: 100, height: 100, rotation: 0, zIndex: 0 };
const elements = [
  { ...base, id: 'video', trackId: 1, type: 'VIDEO' },
  { ...base, id: 'audio', trackId: 2, type: 'AUDIO' },
  { ...base, id: 'locked', trackId: 3, groupId: undefined, type: 'VIDEO' }
] as EditorElement[];

test('range operations preserve linked groups and use source timing when keeping clip tails', () => {
  const range = { start: 2, end: 5 };
  const insert = editSequenceRange(elements, tracks, range, 'insert')!;
  const tails = insert.filter(clip => clip.startTime === 5);
  assert.deepEqual(tails.map(clip => clip.mediaOffset), [14, 14]);
  assert.equal(tails[0].groupId, tails[1].groupId);
  assert.notEqual(tails[0].groupId, base.groupId);
  const lift = editSequenceRange(elements, tracks, range, 'lift')!;
  assert.deepEqual(lift.filter(clip => clip.startTime === 5).map(clip => clip.mediaOffset), [20, 20]);
  const extract = editSequenceRange(elements, tracks, range, 'extract')!;
  assert.deepEqual(extract.filter(clip => clip.startTime === 2).map(clip => clip.mediaOffset), [20, 20]);
  assert.equal(extract.find(clip => clip.id === 'locked'), elements[2]);
});

test('overwrite changes only selected destination tracks and refuses to cut protected links', () => {
  const range = { start: 2, end: 5 };
  const patched = editSequenceRange(elements, tracks, range, 'overwrite', new Set([1]))!;
  assert.equal(patched.filter(clip => clip.trackId === 1).length, 2);
  const unaffectedAudio = patched.find(clip => clip.id === 'audio')!;
  assert.equal(unaffectedAudio.duration, 8);
  assert.equal(unaffectedAudio.groupId, undefined);
  const audioLocked = tracks.map(track => track.id === 2 ? { ...track, isLocked: true } : track);
  assert.equal(editSequenceRange(elements, audioLocked, range, 'overwrite', new Set([1])), null);
  assert.equal(editSequenceRange(elements, audioLocked, range, 'insert', new Set([1])), null);
});

test('SRT import and export round-trip UTF-8, multiline cues, and millisecond timing', () => {
  const cues = parseSrt('\uFEFF2\r\n00:01:00,002 --> 00:01:01.200\r\nDeuxième\r\n\r\n1\r\n00:00:01,999 --> 00:00:04,123\r\nFirst line\r\n<i>Second line</i>');
  assert.deepEqual(cues, [
    { start: 1.999, end: 4.123, text: 'First line\nSecond line' },
    { start: 60.002, end: 61.2, text: 'Deuxième' }
  ]);
  assert.deepEqual(parseSrt(formatSrt(cues)), cues);
  assert.throws(() => parseSrt('1\n00:00:02,000 --> 00:00:01,000\nBad range'), /after/);
  assert.throws(() => parseSrt('1\nno timestamp\nText'), /cue 1/);
});
