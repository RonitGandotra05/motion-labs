import type { EditorElement } from '../types';
import type { ExportPreset } from './exportVideo';

export function youtubeResolution(movingClips: EditorElement[]): ExportPreset['id'] {
  const sourceEdge = movingClips.reduce((edge, clip) => Math.max(edge, clip.props.sourceWidth ?? 0, clip.props.sourceHeight ?? 0), 0);
  if (!sourceEdge) return movingClips.length ? 'full-hd' : 'hd';
  if (sourceEdge <= 1280) return 'hd';
  if (sourceEdge <= 1920) return 'full-hd';
  if (sourceEdge <= 2560) return 'qhd';
  return 'uhd-4k';
}

export function isStillClip(clip: EditorElement) {
  return (clip.type !== 'VIDEO' || !!clip.props.isFreezeFrame) &&
    (!clip.transitionIn || clip.transitionIn.type === 'none') && (!clip.transitionOut || clip.transitionOut.type === 'none') &&
    (!clip.props.textAnimation || clip.props.textAnimation === 'none');
}

export function* videoFrameTimes(duration: number, fps: number, visuals: EditorElement[], holdStills: boolean) {
  const totalFrames = Math.ceil(duration * fps - 1e-7);
  if (!holdStills) {
    for (let frame = 0; frame < totalFrames; frame++) yield { time: frame / fps, duration: 1 / fps };
    return;
  }

  // Quantize cuts to the regular frame grid. Between cuts, refresh at least once per second.
  const cuts = [...new Set(visuals.flatMap(clip => [clip.startTime, clip.startTime + clip.duration])
    .map(time => Math.ceil(time * fps - 1e-7)).filter(frame => frame > 0 && frame < totalFrames))].sort((a, b) => a - b);
  let nextCut = 0;
  for (let frame = 0; frame < totalFrames;) {
    while (cuts[nextCut] <= frame) nextCut++;
    const end = Math.min(totalFrames, frame + Math.max(1, Math.floor(fps)), cuts[nextCut] ?? Infinity);
    yield { time: frame / fps, duration: (end - frame) / fps };
    frame = end;
  }
}
