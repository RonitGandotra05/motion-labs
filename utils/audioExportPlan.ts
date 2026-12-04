import type { EditorElement, Track } from '../types';
import { audibleSource } from './mediaTiming.ts';

export type AudioExportFormat = 'wav' | 'webm' | 'm4a' | 'mp3';

export const audioExportCodecs = {
  wav: 'pcm-s16', webm: 'opus', m4a: 'aac', mp3: 'mp3'
} as const;

export function singleUnmixedSource(elements: EditorElement[], tracks: Track[], duration: number) {
  const [clip, next] = elements.filter(item => audibleSource(item, tracks));
  if (!clip || next || clip.startTime !== 0 || clip.mediaOffset < 0 || clip.duration !== duration) return;
  const track = tracks.find(item => item.id === clip.trackId);
  const props = clip.props;
  if ((props.playbackRate ?? 1) !== 1 || props.isReversed || props.fadeIn || props.fadeOut ||
      props.highPassFrequency || (props.lowPassFrequency && props.lowPassFrequency < 20000) ||
      track?.pan ||
      elements.some(item => item.id !== clip.id && item.props.ducking)) return;
  const gain = (props.volume ?? 1) * (track?.volume ?? 1);
  const knownDuration = props.sourceDuration;
  const canCopy = gain === 1 && clip.mediaOffset === 0 && (knownDuration === undefined || knownDuration === duration);
  return { src: props.src!, knownDuration, offset: clip.mediaOffset, gain, canCopy };
}

export function canCopyAudio(source: { codec: string | null; bitrate: number }, codec: string, bitrate: number) {
  return source.codec === codec && (codec === 'pcm-s16' ||
    (Number.isFinite(source.bitrate) && Math.abs(source.bitrate - bitrate) <= bitrate * 0.045));
}
