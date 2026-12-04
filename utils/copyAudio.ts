import { ALL_FORMATS, Conversion, Input, MP3, MP4, Output, UrlSource, WAVE, WEBM, type AudioCodec, type OutputFormat } from 'mediabunny';
import { canCopyAudio } from './audioExportPlan';
import { createExportTarget, downloadUrl } from './exportTarget';
import { exportStep } from './exportStep';

const inputContainers = { mp3: MP3, 'pcm-s16': WAVE, aac: MP4, opus: WEBM };

export async function copyUnchangedAudio(source: { src: string; knownDuration?: number }, duration: number,
  format: OutputFormat, codec: keyof typeof inputContainers & AudioCodec,
  config: { sampleRate: number; channels: number; bitrate?: number }, filename: string,
  signal?: AbortSignal, onProgress?: (progress: number) => void) {
  const input = new Input({ source: new UrlSource(source.src, { maxCacheSize: 4 * 1024 * 1024 }), formats: ALL_FORMATS });
  let file: Awaited<ReturnType<typeof createExportTarget>> | undefined;
  let conversion: Conversion | undefined;
  let completed = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const track = await exportStep(input.getPrimaryAudioTrack(), signal);
    if (!track || track.codec !== codec || track.sampleRate !== config.sampleRate || track.numberOfChannels !== config.channels) return false;
    if (codec !== 'pcm-s16' && config.bitrate !== undefined) {
      const { averageBitrate } = await exportStep(track.computePacketStats(200), signal);
      if (!canCopyAudio({ codec, bitrate: averageBitrate }, codec, config.bitrate)) return false;
    }
    const justAudio = (await exportStep(input.getTracks(), signal)).length === 1;
    if (source.src.startsWith('blob:') && justAudio && await exportStep(input.getFormat(), signal) === inputContainers[codec]) {
      const sourceDuration = source.knownDuration ?? await exportStep(input.computeDuration(), signal);
      if (Math.abs(sourceDuration - duration) <= (codec === 'pcm-s16' ? 1 / config.sampleRate : 0.035)) {
        signal?.throwIfAborted();
        downloadUrl(source.src, filename);
        onProgress?.(1);
        return true;
      }
    }
    if (Math.abs(await exportStep(track.getFirstTimestamp(), signal)) > 0.001 ||
        Math.abs(await exportStep(track.computeDuration(), signal) - duration) > (codec === 'pcm-s16' ? 1 / config.sampleRate : 0.035)) return false;
    file = await createExportTarget(filename, format.mimeType);
    conversion = await exportStep(Conversion.init({ input, output: new Output({ format, target: file.target }),
      video: { discard: true }, audio: candidate => candidate === track ? { codec } : { discard: true }, showWarnings: false, tags: {} }), signal);
    if (!conversion.isValid || !conversion.utilizedTracks.includes(track)) return false;
    // Limit idle time instead of total time. Longer files may legitimately take longer to read.
    const watchdog = new AbortController();
    const arm = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => watchdog.abort(new Error('Audio copying stopped responding. Try exporting to another format.')), 30_000);
    };
    const stop = signal ? AbortSignal.any([signal, watchdog.signal]) : watchdog.signal;
    let lastUpdate = -Infinity;
    conversion.onProgress = progress => {
      if (stop.aborted || performance.now() - lastUpdate < 120) return;
      lastUpdate = performance.now();
      arm();
      onProgress?.(Math.min(0.99, progress));
    };
    arm();
    await exportStep(conversion.execute(), stop, 2_147_000_000);
    stop.throwIfAborted();
    await file.download();
    completed = true;
    onProgress?.(1);
    return true;
  } catch (error) {
    signal?.throwIfAborted();
    if (file) throw error;
    return false;
  } finally {
    clearTimeout(idleTimer);
    if (!completed && file) {
      if (conversion) void conversion.cancel().catch(() => {});
      await file.abort();
    }
    input.dispose();
  }
}
