import type { EditorElement, Track } from '../types.ts';

/** Linked clips follow selection; a locked member protects its whole group. */
export function selectedClips(elements: EditorElement[], ids: string[], tracks: Track[], editable = false) {
  const selected = new Set(ids);
  const groups = new Set(elements.filter(clip => selected.has(clip.id)).map(clip => clip.groupId).filter(Boolean));
  const locked = new Set(tracks.filter(track => track.isLocked).map(track => track.id));
  const protectedGroups = new Set(elements.filter(clip => locked.has(clip.trackId)).map(clip => clip.groupId).filter(Boolean));
  return elements.filter(clip => (selected.has(clip.id) || (clip.groupId && groups.has(clip.groupId))) &&
    (!editable || (!locked.has(clip.trackId) && (!clip.groupId || !protectedGroups.has(clip.groupId)))));
}

export function cloneClips(clips: EditorElement[], startTime: number) {
  if (!clips.length) return [];
  const origin = Math.min(...clips.map(clip => clip.startTime));
  const groups = new Map<string, string>();
  return clips.map(clip => {
    if (clip.groupId && !groups.has(clip.groupId)) groups.set(clip.groupId, crypto.randomUUID());
    return { ...structuredClone(clip), id: crypto.randomUUID(), name: `${clip.name} Copy`,
      startTime: startTime + clip.startTime - origin, groupId: clip.groupId ? groups.get(clip.groupId) : undefined };
  });
}

export const MIN_CLIP_DURATION = 1 / 30;

export function splitClip(clip: EditorElement, time: number, rightGroup?: string): [EditorElement, EditorElement] {
  const leftDuration = time - clip.startTime;
  const rightDuration = clip.duration - leftDuration;
  const rate = clip.props.playbackRate ?? 1;
  const frozen = clip.props.isFreezeFrame;
  const reversed = clip.props.isReversed;
  return [
    { ...clip, duration: leftDuration, transitionOut: undefined,
      mediaOffset: !frozen && reversed ? clip.mediaOffset + rightDuration * rate : clip.mediaOffset },
    { ...clip, id: crypto.randomUUID(), startTime: time, duration: rightDuration, groupId: rightGroup,
      transitionIn: undefined,
      mediaOffset: !frozen && !reversed ? clip.mediaOffset + leftDuration * rate : clip.mediaOffset }
  ];
}

export function splittableClips(elements: EditorElement[], tracks: Track[], time: number, ids: string[]) {
  return selectedClips(elements, ids.length ? ids : elements.map(clip => clip.id), tracks, true)
    .filter(clip => time > clip.startTime && time < clip.startTime + clip.duration);
}

export function splitClips(elements: EditorElement[], clips: EditorElement[], time: number) {
  const ids = new Set(clips.map(clip => clip.id));
  const rightGroups = new Map<string, string>();
  return elements.flatMap(clip => {
    if (!ids.has(clip.id)) return [clip];
    if (clip.groupId && !rightGroups.has(clip.groupId)) rightGroups.set(clip.groupId, crypto.randomUUID());
    return splitClip(clip, time, clip.groupId ? rightGroups.get(clip.groupId) : undefined);
  });
}

export interface EditRange { start: number; end: number }
export type RangeEdit = 'insert' | 'overwrite' | 'lift' | 'extract';

/** Apply a time edit to existing clips. New source clips are placed by the caller. */
export function editSequenceRange(
  elements: EditorElement[],
  tracks: Track[],
  range: EditRange,
  mode: RangeEdit,
  destinationTracks: ReadonlySet<number> = new Set()
) {
  const { start, end } = range;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return elements;
  const delta = end - start;
  const lockedTracks = new Set(tracks.filter(track => track.isLocked).map(track => track.id));
  const lockedGroups = new Set(elements.flatMap(clip => clip.groupId && lockedTracks.has(clip.trackId) ? [clip.groupId] : []));
  const canEdit = (clip: EditorElement) => !lockedTracks.has(clip.trackId) && (!clip.groupId || !lockedGroups.has(clip.groupId));
  const splits = new Map<string, string>();
  const splitGroup = (group: string | undefined) => {
    if (!group) return undefined;
    if (!splits.has(group)) splits.set(group, crypto.randomUUID());
    return splits.get(group);
  };
  const overlaps = (clip: EditorElement) => clip.startTime < end && clip.startTime + clip.duration > start;
  const partialGroups = new Set<string>();
  if (mode === 'insert' && elements.some(clip => destinationTracks.has(clip.trackId) && overlaps(clip) && !canEdit(clip))) {
    return null;
  }
  if (mode === 'overwrite') {
    const groupsOffTarget = new Set(elements.flatMap(clip => clip.groupId && !destinationTracks.has(clip.trackId) ? [clip.groupId] : []));
    for (const clip of elements) {
      if (!destinationTracks.has(clip.trackId) || !overlaps(clip)) continue;
      if (!canEdit(clip)) return null;
      if (clip.groupId && groupsOffTarget.has(clip.groupId)) partialGroups.add(clip.groupId);
    }
  }
  const rightGroups = new Set(elements.flatMap(clip => {
    const boundary = mode === 'insert' ? start : end;
    return canEdit(clip) && (mode !== 'overwrite' || destinationTracks.has(clip.trackId)) &&
      clip.groupId && clip.startTime < boundary && clip.startTime + clip.duration > boundary ? [clip.groupId] : [];
  }));

  return elements.flatMap(original => {
    const clip = original.groupId && partialGroups.has(original.groupId) ? { ...original, groupId: undefined } : original;
    if (!canEdit(clip) || (mode === 'overwrite' && !destinationTracks.has(clip.trackId))) return [clip];
    const finish = clip.startTime + clip.duration;
    const rightGroup = clip.groupId && rightGroups.has(clip.groupId) ? splitGroup(clip.groupId) : clip.groupId;
    if (mode === 'insert') {
      if (finish <= start) return [clip];
      if (clip.startTime >= start) return [{ ...clip, startTime: clip.startTime + delta, groupId: rightGroup }];
      const [left, right] = splitClip(clip, start, rightGroup);
      return [left, { ...right, startTime: end }];
    }
    if (finish <= start) return [clip];
    const shift = mode === 'extract' ? delta : 0;
    if (clip.startTime >= end) {
      if (!shift && clip.groupId === rightGroup) return [clip];
      return [{ ...clip, startTime: clip.startTime - shift, groupId: rightGroup }];
    }
    const survivors: EditorElement[] = [];
    if (clip.startTime < start) survivors.push(splitClip(clip, start)[0]);
    if (finish > end) {
      const right = splitClip(clip, end, rightGroup)[1];
      survivors.push({ ...right, id: survivors.length ? right.id : clip.id, startTime: end - shift });
    }
    return survivors;
  });
}

export function clipFitsTrack(clip: EditorElement, track: Track) {
  if (clip.props.isCaption) return track.type === 'caption';
  if (clip.type === 'AUDIO') return track.type === 'audio';
  return track.type === 'video' || track.type === 'overlay';
}

/** Paste insert opens space across unlocked tracks, splitting clips at the playhead. */
export function pasteClips(elements: EditorElement[], tracks: Track[], clipboard: EditorElement[], time: number, insert = false) {
  const pasted = cloneClips(clipboard, time);
  if (!pasted.length) return { elements, tracks, pastedIds: [] as string[] };
  const nextTracks = [...tracks];
  const destinations = new Map<number, number>();
  for (const clip of pasted) {
    if (!destinations.has(clip.trackId)) {
      const track = nextTracks.find(track => track.id === clip.trackId && !track.isLocked && clipFitsTrack(clip, track));
      if (track) destinations.set(clip.trackId, track.id);
      else {
        const id = Math.max(-1, ...nextTracks.map(track => track.id)) + 1;
        const type = clip.props.isCaption ? 'caption' : clip.type === 'AUDIO' ? 'audio' : 'video';
        nextTracks.push({ id, name: type === 'caption' ? 'Captions' : type === 'audio' ? 'Audio' : 'Video', type, isLocked: false, isVisible: true });
        destinations.set(clip.trackId, id);
      }
    }
    clip.trackId = destinations.get(clip.trackId)!;
  }
  const span = Math.max(...pasted.map(clip => clip.startTime + clip.duration)) - time;
  const shifted = insert ? editSequenceRange(elements, tracks, { start: time, end: time + span }, 'insert') ?? elements : elements;
  return { elements: [...shifted, ...pasted], tracks: nextTracks, pastedIds: pasted.map(clip => clip.id) };
}

const intervals = (clips: EditorElement[]) => {
  const merged: [number, number][] = [];
  for (const clip of [...clips].sort((a, b) => a.startTime - b.startTime)) {
    const end = clip.startTime + clip.duration;
    const last = merged[merged.length - 1];
    if (last && clip.startTime <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([clip.startTime, end]);
  }
  return merged;
};

/** Ripple deletion is safe only when other clips on the affected tracks do not cross the removed intervals. */
export function canRippleDelete(elements: EditorElement[], selection: EditorElement[]) {
  if (!selection.length) return false;
  const ids = new Set(selection.map(clip => clip.id));
  return !elements.some(clip => !ids.has(clip.id) && selection.some(selected => selected.trackId === clip.trackId &&
    selected.startTime < clip.startTime + clip.duration && selected.startTime + selected.duration > clip.startTime));
}

export function deleteClips(elements: EditorElement[], selection: EditorElement[], ripple = false) {
  if (ripple && !canRippleDelete(elements, selection)) return elements;
  const ids = new Set(selection.map(clip => clip.id));
  const ranges = new Map<number, [number, number][]>();
  for (const clip of selection) if (!ranges.has(clip.trackId)) ranges.set(clip.trackId, intervals(selection.filter(other => other.trackId === clip.trackId)));
  return elements.filter(clip => !ids.has(clip.id)).map(clip => {
    if (!ripple) return clip;
    const shift = (ranges.get(clip.trackId) || []).reduce((sum, [start, end]) => sum + (end <= clip.startTime ? end - start : 0), 0);
    return shift ? { ...clip, startTime: clip.startTime - shift } : clip;
  });
}


export function emptySequenceRanges(elements: EditorElement[]): [number, number][] {
  let end = 0;
  const gaps: [number, number][] = [];
  for (const clip of [...elements].sort((a, b) => a.startTime - b.startTime)) {
    if (clip.startTime > end + 1e-7) gaps.push([end, clip.startTime]);
    end = Math.max(end, clip.startTime + clip.duration);
  }
  return gaps;
}

// An overlap or a linked edit must move as one unit. Neighboring units can
// advance independently until they meet an earlier edit or a locked unit.
export function compactTrackGaps(elements: EditorElement[], tracks: Track[]) {
  const parent = elements.map((_, index) => index);
  const root = (index: number) => {
    while (index !== parent[index]) {
      parent[index] = parent[parent[index]];
      index = parent[index];
    }
    return index;
  };
  const join = (from: number, to: number) => { parent[root(to)] = root(from); };
  const groups = new Map<string, number>();
  const lanes = new Map<number, number[]>();
  elements.forEach((clip, index) => {
    const lane = lanes.get(clip.trackId) ?? [];
    lane.push(index);
    lanes.set(clip.trackId, lane);
    if (clip.groupId) {
      const first = groups.get(clip.groupId);
      if (first === undefined) groups.set(clip.groupId, index);
      else join(first, index);
    }
  });
  const edges: { prior: number; next: number; gap: number }[] = [];
  const tolerance = 1e-7;
  for (const lane of lanes.values()) {
    lane.sort((a, b) => elements[a].startTime - elements[b].startTime);
    let first = lane[0];
    let end = elements[first].startTime + elements[first].duration;
    for (const index of lane.slice(1)) {
      const clip = elements[index];
      if (clip.startTime < end - tolerance) {
        join(first, index);
        end = Math.max(end, clip.startTime + clip.duration);
      } else {
        edges.push({ prior: first, next: index, gap: Math.max(0, clip.startTime - end) });
        first = index;
        end = clip.startTime + clip.duration;
      }
    }
  }
  const locked = new Set(tracks.filter(track => track.isLocked).map(track => track.id));
  const shifts = new Map<number, number>();
  elements.forEach((clip, index) => {
    const unit = root(index);
    shifts.set(unit, Math.min(shifts.get(unit) ?? Infinity, locked.has(clip.trackId) ? 0 : clip.startTime));
  });
  const downstream = new Map<number, { next: number; gap: number }[]>();
  for (const edge of edges) {
    const prior = root(edge.prior);
    const next = root(edge.next);
    if (prior === next) continue;
    const items = downstream.get(prior) ?? [];
    items.push({ next, gap: edge.gap });
    downstream.set(prior, items);
  }
  const pending = new Set(shifts.keys());
  for (const prior of pending) {
    pending.delete(prior);
    for (const { next, gap } of downstream.get(prior) ?? []) {
      const allowable = shifts.get(prior)! + gap;
      if (allowable < shifts.get(next)! - tolerance) {
        shifts.set(next, allowable);
        pending.add(next);
      }
    }
  }
  return elements.flatMap((clip, index): [string, Partial<EditorElement>][] => {
    const shift = shifts.get(root(index))!;
    return shift > tolerance ? [[clip.id, { startTime: Math.max(0, clip.startTime - shift) }]] : [];
  });
}
