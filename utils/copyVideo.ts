import { ALL_FORMATS, Conversion, Input, Mp4OutputFormat, Output, UrlSource, WebMOutputFormat } from 'mediabunny';
import { ElementType, type EditorElement, type Track } from '../types';
import { audibleSource } from './mediaTiming';
import { visualFilter } from './visualFilters';
import { createExportTarget } from './exportTarget';
import { exportStep } from './exportStep';

export async function copyUnchangedVideo(
  elements: EditorElement[], tracks: Track[], duration: number, width: number, height: number, fps: number,
  mime: string, filename: string, signal?: AbortSignal, onProgress?: (time: number) => void
) {
  const visible = elements.filter(clip => clip.type !== ElementType.AUDIO &&
    tracks.find(track => track.id === clip.trackId)?.isVisible !== false);
  const [clip] = visible;
  const near = (a: number, b: number, tolerance = 0.001) => Math.abs(a - b) <= tolerance;
  if (visible.length !== 1 || clip.type !== ElementType.VIDEO || !clip.props.src || clip.startTime || clip.mediaOffset ||
      !near(duration, clip.duration) || !near(clip.x, 0) || !near(clip.y, 0) ||
      !near(clip.width, 100) || !near(clip.height, 100) || clip.rotation || clip.flipX || clip.flipY ||
      [clip.transitionIn, clip.transitionOut].some(transition => transition && transition.type !== 'none')) return false;
  const p = clip.props;
  if (p.isReversed || p.isFreezeFrame || (p.playbackRate ?? 1) !== 1 || (p.mediaZoom ?? 1) !== 1 ||
      (p.opacity ?? 1) !== 1 || p.cropLeft || p.cropRight || p.cropTop || p.cropBottom || p.borderRadius ||
      p.shadowColor || p.blendMode && p.blendMode !== 'normal' || visualFilter(p)) return false;
  const audible = elements.filter(item => audibleSource(item, tracks));
  if (audible.length > 1) return false;
  const audio = audible[0];
  if (audio) {
    const track = tracks.find(item => item.id === audio.trackId);
    const a = audio.props;
    if (a.src !== p.src || audio.startTime || audio.mediaOffset || !near(audio.duration, duration) ||
        a.isReversed || a.isFreezeFrame || (a.playbackRate ?? 1) !== 1 || a.fadeIn || a.fadeOut || a.ducking ||
        a.lowPassFrequency || a.highPassFrequency || (a.volume ?? 1) !== 1 || (track?.volume ?? 1) !== 1 || track?.pan) return false;
  }
  const input = new Input({ source: new UrlSource(p.src!), formats: ALL_FORMATS });
  const mp4 = mime === 'video/mp4';
  const videoCodec = mp4 ? 'avc' : mime.includes('vp8') ? 'vp8' : 'vp9';
  const audioCodec = mp4 ? 'aac' : 'opus';
  let target: Awaited<ReturnType<typeof createExportTarget>> | undefined;
  let conversion: Conversion | undefined;
  let finalized = false;
  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    const audioTrack = audio && await input.getPrimaryAudioTrack();
    if (!videoTrack || videoTrack.codec !== videoCodec || videoTrack.rotation ||
        videoTrack.displayWidth !== width || videoTrack.displayHeight !== height ||
        !near(await videoTrack.getFirstTimestamp(), 0) ||
        !near(await videoTrack.computeDuration(), duration, 1 / fps)) return false;
    if (audio && (!audioTrack || audioTrack.codec !== audioCodec || audioTrack.sampleRate !== 48000 ||
        audioTrack.numberOfChannels !== 2 || (await audioTrack.getFirstTimestamp()) < 0 ||
        !near(await audioTrack.computeDuration(), duration, 0.08))) return false;

    // Check a sample of the source cadence. Stream copy preserves its original timing.
    const stats = await videoTrack.computePacketStats(180);
    if (!near(stats.averagePacketRate, fps, 0.015)) return false;
    // An explicit copy preserves variable frame timing and source bitrate.
    const format = mp4 ? new Mp4OutputFormat({ fastStart: 'fragmented' }) : new WebMOutputFormat();
    target = await createExportTarget(filename, mp4 ? 'video/mp4' : 'video/webm');
    const output = new Output({ target: target.target, format });
    conversion = await Conversion.init({ input, output, tags: {}, showWarnings: false,
      video: track => track === videoTrack ? { codec: videoCodec } : { discard: true },
      audio: track => track === audioTrack ? { codec: audioCodec } : { discard: true } });
    if (!conversion.isValid || !conversion.utilizedTracks.includes(videoTrack) ||
        audioTrack && !conversion.utilizedTracks.includes(audioTrack)) return false;
    conversion.onProgress = progress => onProgress?.(Math.min(progress, 0.99) * duration);
    await exportStep(conversion.execute(), signal, Math.max(30_000, duration * 1500));
    signal?.throwIfAborted();
    await target.download();
    finalized = true;
    onProgress?.(duration);
    return true;
  } catch (error) {
    signal?.throwIfAborted();
    if (!target) throw error;
    return false;
  } finally {
    if (!finalized && target) {
      if (conversion) void conversion.cancel().catch(() => {});
      await target.abort();
    }
    input.dispose();
  }
}
