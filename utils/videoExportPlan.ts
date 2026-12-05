import type { EditorElement } from '../types';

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
