import type { EditorElement, Track } from '../types.ts';
import { MIN_CLIP_DURATION, selectedClips } from './editing.ts';

export type TrimMode = 'left' | 'right' | 'slip' | 'roll-left' | 'roll-right' | 'slide' | 'ripple-left' | 'ripple-right' | 'stretch';
type ClipPatch = [id: string, updates: Partial<EditorElement>];
type Operation = { clip: EditorElement; start: number; end: number };

const media = (clip: EditorElement) => clip.type === 'VIDEO' || clip.type === 'AUDIO';
const rate = (clip: EditorElement) => clip.props.playbackRate ?? 1;
const endAt = (clip: EditorElement) => clip.startTime + clip.duration;

/** Each coefficient describes how one edge moves for one second of drag. */
export function trimClips(elements: EditorElement[], tracks: Track[], id: string, mode: TrimMode, drag: number): ClipPatch[] {
  const clips = selectedClips(elements, [id], tracks, true);
  if (!clips.length) return [];
  if (mode === 'slip') {
    if (clips.some(clip => !media(clip) || clip.props.isFreezeFrame)) return [];
    const min = Math.max(...clips.map(clip => -clip.mediaOffset / rate(clip)));
    const max = Math.min(...clips.map(clip => clip.props.sourceDuration === undefined ? Infinity :
      (clip.props.sourceDuration - clip.mediaOffset) / rate(clip) - clip.duration));
    const delta = Math.max(Math.min(min, 0), Math.min(Math.max(max, 0), -drag));
    return clips.map(clip => [clip.id, { mediaOffset: clip.mediaOffset + delta * rate(clip) }]);
  }

  const operations = new Map<string, Operation>();
  const put = (clip: EditorElement, start: number, end: number) => operations.set(clip.id, { clip, start, end });
  const neighbors = (clip: EditorElement) => elements.filter(other => other.trackId === clip.trackId && other.id !== clip.id);
  const adjacent = (clip: EditorElement, left: boolean) => neighbors(clip).find(other =>
    Math.abs(left ? endAt(other) - clip.startTime : other.startTime - endAt(clip)) < 0.001);
  for (const clip of clips) {
    switch (mode) {
      case 'slide':
      case 'roll-left':
      case 'roll-right': {
        const left = mode === 'roll-right' ? undefined : adjacent(clip, true);
        const right = mode === 'roll-left' ? undefined : adjacent(clip, false);
        if ((mode !== 'roll-right' && !left) || (mode !== 'roll-left' && !right)) return [];
        if (left) put(left, 0, 1);
        if (right) put(right, 1, 0);
        put(clip, mode !== 'roll-right' ? 1 : 0, mode !== 'roll-left' ? 1 : 0);
        break;
      }
      case 'ripple-left':
      case 'ripple-right': {
        const direction = mode === 'ripple-left' ? -1 : 1;
        put(clip, mode === 'ripple-left' ? 1 : 0, mode === 'ripple-right' ? 1 : 0);
        for (const other of neighbors(clip)) {
          if (other.startTime >= endAt(clip) - 0.001) put(other, direction, direction);
        }
        break;
      }
      case 'left': put(clip, 1, 0); break;
      case 'right':
      case 'stretch': put(clip, 0, 1); break;
    }
  }
  const affected = [...operations.values()];
  const editable = selectedClips(elements, [...operations.keys()], tracks, true);
  if (affected.some(({ clip }) => !editable.includes(clip))) return [];
  // Roll, slide and ripple must leave affected linked groups synchronized.
  if (editable.some(clip => !operations.has(clip.id))) return [];
  if (mode === 'stretch' && clips.some(clip => !media(clip) || clip.props.isFreezeFrame)) return [];

  let min = -Infinity;
  let max = Infinity;
  const bound = (value: number, slope: number, floor: number) => {
    if (slope > 0) min = Math.max(min, (floor - value) / slope);
    if (slope < 0) max = Math.min(max, (floor - value) / slope);
  };
  for (const { clip, start, end } of affected) {
    const length = end - start;
    const rippleIn = mode === 'ripple-left' && clips.includes(clip);
    bound(clip.startTime, rippleIn ? 0 : start, 0);
    bound(clip.duration, length, Math.min(MIN_CLIP_DURATION, clip.duration));
    if (mode === 'stretch') {
      bound(clip.duration, length, clip.duration * rate(clip) / 4);
      bound(-clip.duration, -length, -clip.duration * rate(clip) / 0.25);
    } else if (media(clip) && !clip.props.isFreezeFrame && length) {
      const sourceSlope = (clip.props.isReversed ? -end : start) * rate(clip);
      bound(clip.mediaOffset, sourceSlope, 0);
      if (clip.props.sourceDuration !== undefined) {
        bound(clip.props.sourceDuration - clip.mediaOffset - clip.duration * rate(clip),
          -sourceSlope - length * rate(clip), 0);
      }
    }
  }

  if (mode !== 'slide' && mode !== 'roll-left' && mode !== 'roll-right') {
    for (const { clip, start, end } of affected) {
      const rippleIn = mode === 'ripple-left' && clips.includes(clip);
      const startSlope = rippleIn ? 0 : start;
      const endSlope = rippleIn ? -1 : end;
      for (const other of neighbors(clip)) {
        const operation = operations.get(other.id);
        const otherRippleIn = mode === 'ripple-left' && clips.includes(other);
        const otherStartSlope = otherRippleIn ? 0 : operation?.start ?? 0;
        const otherEndSlope = otherRippleIn ? -1 : operation?.end ?? 0;
        if (endAt(other) <= clip.startTime + 0.001) {
          bound(Math.max(0, clip.startTime - endAt(other)), startSlope - otherEndSlope, 0);
        }
        if (other.startTime >= endAt(clip) - 0.001) {
          bound(Math.max(0, other.startTime - endAt(clip)), otherStartSlope - endSlope, 0);
        }
      }
    }
  }

  const delta = Math.min(Math.max(max, 0), Math.max(Math.min(min, 0), drag));
  return affected.map(({ clip, start, end }) => {
    const length = end - start;
    const duration = clip.duration + length * delta;
    const startTime = mode === 'ripple-left' && clips.includes(clip) ? clip.startTime : clip.startTime + start * delta;
    const updates: Partial<EditorElement> = { startTime, duration };
    if (mode === 'stretch') updates.props = { ...clip.props, playbackRate: clip.duration * rate(clip) / duration };
    else if (media(clip) && !clip.props.isFreezeFrame && length) {
      updates.mediaOffset = Math.max(0, clip.mediaOffset + (clip.props.isReversed ? -end : start) * delta * rate(clip));
    }
    return [clip.id, updates];
  });
}
